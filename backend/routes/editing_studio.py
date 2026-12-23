"""剪辑台 API：导入素材、素材库、帧率读取与时间线导出。"""
import json
import hashlib
import logging
import os
import shutil
import subprocess
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from constants import PROJECT_FILE_PATH, resolve_cache_path
from services.auth_store import REQUEST_USER, resolve_owned_cache_path, user_cache_root
from services.native_export_manifest import build_native_export_manifest

logger = logging.getLogger(__name__)
router = APIRouter()
_EDITING_EXPORTS = {}
_TIMELINE_FLOAT_EPSILON = 1e-9
_WAVEFORM_JOBS = {}
_WAVEFORM_JOBS_LOCK = threading.Lock()
_WAVEFORM_EXECUTOR = ThreadPoolExecutor(max_workers=2, thread_name_prefix="editing-waveform")


def _atempo_chain(speed: float) -> str:
    """Build an FFmpeg atempo chain for the app's 0.25x–4x speed range."""
    speed = max(0.25, min(4.0, float(speed)))
    filters = []
    while speed > 2.0:
        filters.append("atempo=2.0")
        speed /= 2.0
    while speed < 0.5:
        filters.append("atempo=0.5")
        speed /= 0.5
    filters.append(f"atempo={speed:.6f}")
    return ",".join(filters)


def _source_available_duration(clip: dict, source_start: float) -> float:
    raw_duration = clip.get("sourceDuration")
    try:
        source_duration = float(raw_duration) if raw_duration is not None else float(clip.get("end", 0))
    except (TypeError, ValueError):
        source_duration = float(clip.get("end", 0))
    return max(0.0, source_duration - source_start)


def _append_retimed_audio(filters: list, input_index, source_start: float, duration: float,
                          source_available: float, speed: float, label: str) -> str:
    pieces = [(0.0, duration, 0.0, speed)]
    pieces = [(timeline_start, length, source_offset, rate)
              for timeline_start, length, source_offset, rate in pieces
              if length > _TIMELINE_FLOAT_EPSILON]
    prepared = []
    for timeline_start, length, source_offset, rate in pieces:
        requested = length * rate
        available = max(0.0, source_available - source_offset)
        read_duration = min(requested, available)
        prepared.append({
            "timeline_start": timeline_start,
            "length": length,
            "source_offset": source_offset,
            "rate": rate,
            "read_duration": read_duration,
            "label": f"{label}piece{len(prepared)}",
        })
    source_pieces = [piece for piece in prepared if piece["read_duration"] > _TIMELINE_FLOAT_EPSILON]
    if len(source_pieces) > 1:
        split_outputs = "".join(f"[{label}src{i}]" for i in range(len(source_pieces)))
        source = f"[{input_index}]" if isinstance(input_index, str) else f"[{input_index}:a]"
        filters.append(f"{source}asplit={len(source_pieces)}{split_outputs}")
    for index, piece in enumerate(prepared):
        piece_label = piece["label"]
        if piece["read_duration"] <= _TIMELINE_FLOAT_EPSILON:
            filters.append(f"anullsrc=r=48000:cl=stereo:d={piece['length']:.9f},asetpts=PTS-STARTPTS[{piece_label}]")
            continue
        source_label = f"[{label}src{source_pieces.index(piece)}]" if len(source_pieces) > 1 else (f"[{input_index}]" if isinstance(input_index, str) else f"[{input_index}:a]")
        source_time = source_start + piece["source_offset"]
        chain = (
            f"atrim=start={source_time:.9f}:duration={piece['read_duration']:.9f},"
            "asetpts=PTS-STARTPTS"
        )
        if abs(piece["rate"] - 1) > 0.0001:
            chain += f",{_atempo_chain(piece['rate'])}"
        chain += f",apad=pad_dur={piece['length']:.9f},atrim=duration={piece['length']:.9f},asetpts=PTS-STARTPTS"
        filters.append(f"{source_label}{chain}[{piece_label}]")
    if len(prepared) == 1:
        return prepared[0]["label"]
    joined = "".join(f"[{piece['label']}]" for piece in prepared)
    filters.append(f"{joined}concat=n={len(prepared)}:v=0:a=1[{label}]")
    return label


def _append_clip_gain(filters: list, label: str, clip: dict, output_label: str):
    """Apply the timeline's dB gain and keyframes to one decoded audio clip."""
    base_db = max(-60.0, min(12.0, float(clip.get("volumeDb", 0) or 0)))
    keyframes = sorted((item for item in clip.get("volumeKeyframes", []) if isinstance(item, dict)), key=lambda item: float(item.get("time", 0)))
    expression = f"pow(10,{base_db:.6f}/20)"
    if keyframes:
        points = [(max(0.0, float(item.get("time", 0))), max(-60.0, min(12.0, float(item.get("value", base_db))))) for item in keyframes]
        expression = f"pow(10,{points[-1][1]:.6f}/20)"
        for point_index in range(len(points) - 2, -1, -1):
            t0, db0 = points[point_index]
            t1, db1 = points[point_index + 1]
            if t1 <= t0:
                continue
            interpolated_db = f"({db0:.6f}+({db1-db0:.6f})*(t-{t0:.9f})/{t1-t0:.9f})"
            expression = f"if(lt(t,{t1:.9f}),pow(10,{interpolated_db}/20),{expression})"
        first_time, first_db = points[0]
        expression = f"if(lt(t,{first_time:.9f}),pow(10,{first_db:.6f}/20),{expression})" if first_time > 0 else expression
    filters.append(f"[{label}]volume='{expression}':eval=frame[{output_label}]")


def _segment_clip(clip: dict, segment_start: float, segment_end: float, frame_rate: float = 24) -> dict | None:
    clip_start = float(clip.get("timelineStart", 0))
    clip_duration = max(1 / frame_rate, float(clip.get("timelineDuration") or (float(clip.get("end", 0)) - float(clip.get("start", 0)))))
    start = max(clip_start, segment_start)
    end = min(clip_start + clip_duration, segment_end)
    if end <= start + _TIMELINE_FLOAT_EPSILON:
        return None
    elapsed = start - clip_start
    speed = max(0.25, min(4.0, float(clip.get("speed") or 1)))
    result = dict(clip)
    result["timelineStart"] = start - segment_start
    result["timelineDuration"] = end - start
    result["start"] = float(clip.get("start", 0)) + elapsed * speed
    keyframes = clip.get("volumeKeyframes")
    if keyframes:
        points = sorted(keyframes, key=lambda item: float(item.get("time", 0)))
        before = [point for point in points if float(point.get("time", 0)) <= elapsed]
        after = [point for point in points if float(point.get("time", 0)) > elapsed]
        if before and after:
            a, b = before[-1], after[0]
            ratio = (elapsed - float(a.get("time", 0))) / max(1e-9, float(b.get("time", 0)) - float(a.get("time", 0)))
            result["volumeDb"] = float(a.get("value", 0)) + (float(b.get("value", 0)) - float(a.get("value", 0))) * ratio
        elif before:
            result["volumeDb"] = float(before[-1].get("value", 0))
        shifted = [{**point, "time": float(point.get("time", 0)) - elapsed} for point in points if float(point.get("time", 0)) > elapsed]
        # Preserve the interpolated gain at the cut. Without this point the
        # first future keyframe is applied immediately after the segment split.
        if before:
            shifted.insert(0, {"time": 0.0, "value": result["volumeDb"]})
        result["volumeKeyframes"] = shifted
    return result


def _editing_export_dir():
    path = user_cache_root() / "editPanel" / "exports"
    path.mkdir(parents=True, exist_ok=True)
    return path


def _use_native_export() -> bool:
    """Use native rendering when it is installed, with an explicit rollback."""
    engine = os.environ.get("EDITING_EXPORT_ENGINE", "auto").strip().lower()
    if engine == "ffmpeg":
        return False
    if engine == "native":
        return True
    if engine != "auto":
        raise ValueError("EDITING_EXPORT_ENGINE 只能设置为 auto、native 或 ffmpeg")
    binary_dir = Path(__file__).resolve().parents[2] / "native" / "build"
    runtime_dir = Path(os.environ.get("MSYS2_UCRT64", r"C:\msys64\ucrt64")) / "bin"
    return os.name == "nt" and runtime_dir.is_dir() and all(
        (binary_dir / name).is_file() for name in ("timeline_video_probe.exe", "timeline_audio_probe.exe", "mux_probe.exe")
    )


class EditingExportRequest(BaseModel):
    clips: list = Field(default_factory=list)
    video_clips: list = Field(default_factory=list)
    audio_clips: list = Field(default_factory=list)
    tracks: list = Field(default_factory=list)
    audio: bool = True
    mode: str = "video"
    filename: str = "剪辑台导出"
    format: str = "mp4"
    resolution: str = "source"
    quality: str = "high"
    frame_rate: float = 24


class CleanupUnusedMediaRequest(BaseModel):
    protected_asset_ids: list[str] = Field(default_factory=list)


class WaveformRequest(BaseModel):
    asset_id: str


class ColorAnalyzeRequest(BaseModel):
    asset_id: str
    time: float = 0


class ColorMatchRequest(BaseModel):
    target_asset_id: str
    reference_asset_id: str
    target_time: float = 0
    reference_time: float = 0


def _sample_rgb_stats(media_path: Path, time_seconds: float):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise HTTPException(status_code=503, detail="未找到 FFmpeg")
    result = subprocess.run([ffmpeg, "-v", "error", "-ss", str(max(0, time_seconds)), "-i", str(media_path), "-frames:v", "1", "-vf", "scale=64:64:flags=area", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], capture_output=True, timeout=30)
    if result.returncode or not result.stdout:
        raise HTTPException(status_code=422, detail="无法读取该时间点的视频画面")
    pixels = result.stdout
    count = len(pixels) // 3
    means = [sum(pixels[channel::3]) / count for channel in range(3)]
    variances = [sum((pixels[i * 3 + channel] - means[channel]) ** 2 for i in range(count)) / count for channel in range(3)]
    lumas = sorted((pixels[i * 3] * .2126 + pixels[i * 3 + 1] * .7152 + pixels[i * 3 + 2] * .0722) for i in range(count))
    return {"mean_rgb": means, "std_rgb": [value ** .5 for value in variances], "luma_p10": lumas[int((count - 1) * .10)], "luma_p50": lumas[int((count - 1) * .50)], "luma_p90": lumas[int((count - 1) * .90)]}


@router.post("/api/editing-color/analyze")
async def analyze_editing_color(request: ColorAnalyzeRequest):
    media_path = resolve_owned_cache_path(request.asset_id)
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="视频素材不存在")
    return {"success": True, "time": request.time, "stats": _sample_rgb_stats(media_path, request.time)}


@router.post("/api/editing-color/match")
async def match_editing_color(request: ColorMatchRequest):
    target = resolve_owned_cache_path(request.target_asset_id)
    reference = resolve_owned_cache_path(request.reference_asset_id)
    if not target.is_file() or not reference.is_file():
        raise HTTPException(status_code=404, detail="目标或参考视频不存在")
    a = _sample_rgb_stats(target, request.target_time)
    b = _sample_rgb_stats(reference, request.reference_time)
    mean = lambda values: sum(values) / len(values)
    ratio = max(.65, min(1.5, mean(b["mean_rgb"]) / max(1, mean(a["mean_rgb"]))))
    warmth = max(-20, min(20, ((b["mean_rgb"][0] - b["mean_rgb"][2]) - (a["mean_rgb"][0] - a["mean_rgb"][2])) * .22))
    grade = {"brightness": round(100 * ratio, 2), "contrast": 100, "saturation": 100, "warmth": round(warmth, 2), "hue": 0, "match_method": "rgb_mean_sdr_v1"}
    return {"success": True, "grade": grade, "target_stats": a, "reference_stats": b}


def _run_editing_export(export_id: str, request_data: dict):
    state = _EDITING_EXPORTS[export_id]
    export_root = Path(request_data["_export_root"])
    work_dir = export_root / export_id
    ffmpeg = shutil.which("ffmpeg")
    output = None
    try:
        work_dir.mkdir(parents=True, exist_ok=True)
        mode = request_data.get("mode")
        if _use_native_export() and not request_data.get("_skip_length_split"):
            # Paths must be resolved under the requesting user's cache before they
            # are passed to a native process.
            from services.native_export_runner import NativeUnsupportedError, render as render_native
            native_request = dict(request_data)
            if mode == "audio":
                native_request["clips"] = request_data.get("audio_clips") or request_data.get("clips", [])
            manifest = build_native_export_manifest(native_request, lambda asset_id: resolve_owned_cache_path(
                asset_id, request_data.get("_owner_id"), is_admin=request_data.get("_owner_role") == "admin"))
            manifest_path = work_dir / "native-manifest.json"
            manifest_path.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
            extension = str(request_data.get("format", "mp4")).lower().lstrip(".")
            allowed = {"mp3", "wav", "aac", "m4a"} if mode == "audio" else {"mp4", "mov", "webm"}
            if extension not in allowed:
                raise ValueError("不支持的导出格式")
            export_dir = export_root / ("audio" if mode == "audio" else "video")
            export_dir.mkdir(parents=True, exist_ok=True)
            output = export_dir / f"{export_id}.{extension}"
            state.update(status="processing", progress=5)
            try:
                render_native(manifest_path, output)
            except NativeUnsupportedError as exc:
                logger.info("Native export feature unsupported; using FFmpeg fallback: %s", exc)
                output = None
            else:
                state.update(status="completed", progress=100, filename=output.name, path=str(output))
                return
        if not ffmpeg:
            raise RuntimeError("未找到 FFmpeg，无法导出视频")
        all_clips = request_data.get("clips", [])
        if mode == "video":
            video_clips = [clip for clip in all_clips if clip.get("type") in {"video", "image"}]
            audio_clips = [clip for clip in all_clips if clip.get("type") == "audio"]
            range_clips = video_clips + (audio_clips if request_data.get("audio", True) else [])
            tracks = request_data.get("tracks", [])
            muted_track_ids = {track.get("id") for track in tracks if track.get("type") == "audio" and track.get("muted")}
            audio_clips = [clip for clip in audio_clips if (clip.get("trackId") or "audio-1") not in muted_track_ids]
            clips = sorted(video_clips + (audio_clips if request_data.get("audio", True) else []), key=lambda item: float(item.get("timelineStart", 0)))
            # Timeline playback uses the synthesized/linked audio clip as the source
            # for an unsplit video's sound. Avoid mixing that with the same source's
            # embedded audio a second time during export.
        else:
            raw_clips = request_data.get("audio_clips") if mode == "audio" else all_clips
            range_clips = [clip for clip in raw_clips if clip.get("type") == "audio"]
            tracks = request_data.get("tracks", [])
            muted_track_ids = {track.get("id") for track in tracks if track.get("type") == "audio" and track.get("muted")}
            clips = sorted([clip for clip in raw_clips if clip.get("type") == "audio" and (clip.get("trackId") or "audio-1") not in muted_track_ids], key=lambda item: float(item.get("timelineStart", 0)))
        if not clips:
            raise ValueError("时间线上没有可导出的片段")
        fps = max(1, min(120, float(request_data.get("frame_rate") or 24)))
        inputs, filters, video_segments, audio_segments = [], [], [], []
        timeline_start = min(float(clip.get("timelineStart", 0)) for clip in range_clips)
        timeline_end = max(float(clip.get("timelineStart", 0)) + max(1 / fps, float(clip.get("timelineDuration") or (float(clip.get("end", 0)) - float(clip.get("start", 0))))) for clip in range_clips)
        forced_duration = request_data.get("_forced_timeline_duration")
        if forced_duration is not None:
            timeline_start = 0.0
            timeline_end = float(forced_duration)
        timeline_duration = max(1 / fps, timeline_end - timeline_start)
        cursor = timeline_start
        video_track_order = {track.get("id"): index for index, track in enumerate([track for track in tracks if track.get("type") == "video"])}
        width, height = 1920, 1080
        resolution = request_data.get("resolution", "source")
        if resolution in {"1080p", "720p", "480p"}:
            height = int(resolution[:-1])
            width = round((height * 16 / 9) / 2) * 2
        quality = request_data.get("quality", "high")
        crf = {"high": 18, "medium": 23, "low": 28}.get(quality, 18)
        video_mode = request_data.get("mode") == "video"
        include_audio = video_mode and request_data.get("audio", True)
        fixed_resolution = request_data.get("_fixed_resolution")
        if fixed_resolution:
            width, height = fixed_resolution
        elif resolution == "source" and mode == "video":
            for clip in clips:
                if clip.get("type") not in {"video", "image"}: continue
                candidate = resolve_owned_cache_path(str(clip.get("assetId") or ""), request_data.get("_owner_id"), is_admin=request_data.get("_owner_role") == "admin")
                probe = shutil.which("ffprobe")
                if not probe or not candidate.is_file(): continue
                probe_result = subprocess.run([probe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "json", str(candidate)], capture_output=True, text=True, timeout=15)
                streams = json.loads(probe_result.stdout).get("streams", []) if probe_result.returncode == 0 else []
                if streams:
                    width = min(1920, max(2, int(streams[0].get("width", width))))
                    height = min(1080, max(2, int(streams[0].get("height", height))))
                    width -= width % 2; height -= height % 2
                    break
        # The filter graph is passed through a file below. Only use the legacy
        # segmented fallback when the input arguments themselves approach the
        # Windows command line limit.
        resolved_sources = []
        estimated_inputs = []
        seen_sources = set()
        for index, clip in enumerate(clips):
            asset_id = str(clip.get("assetId") or "")
            source = resolve_owned_cache_path(asset_id, request_data.get("_owner_id"), is_admin=request_data.get("_owner_role") == "admin")
            if not source.is_file():
                raise ValueError(f"找不到素材：{clip.get('name', asset_id)}")
            key = (str(source), index if clip.get("type") == "image" else None)
            resolved_sources.append((source, key))
            if key not in seen_sources:
                seen_sources.add(key)
                if clip.get("type") == "image":
                    estimated_inputs.extend(["-loop", "1", "-t", str(clip.get("timelineDuration") or 0.04)])
                estimated_inputs.extend(["-i", str(source)])
        estimated_input_size = len(subprocess.list2cmdline([ffmpeg, *estimated_inputs])) + 4096
        if estimated_input_size > 26000 and not request_data.get("_skip_length_split"):
            output_ext = request_data.get("format", "mp4")
            export_dir = export_root / ("audio" if mode == "audio" else "video")
            export_dir.mkdir(parents=True, exist_ok=True)
            output = export_dir / f"{export_id}.{output_ext}"
            segment_ext = "wav" if mode == "audio" else "mkv"
            segment_dir = work_dir / ("audio" if mode == "audio" else "video")
            segment_dir.mkdir(parents=True, exist_ok=True)
            concat_file = work_dir / "segments.ffconcat"
            entries = []
            # Segment boundaries must fall on output frames, including for
            # fractional rates such as 30000/1001.
            chunk_frames = max(1, round(4.0 * fps))
            chunk_start = timeline_start
            segment_index = 0
            while chunk_start < timeline_end - _TIMELINE_FLOAT_EPSILON:
                chunk_end = min(timeline_end, timeline_start + (segment_index + 1) * chunk_frames / fps)
                segment_clips = [piece for clip in clips if (piece := _segment_clip(clip, chunk_start, chunk_end, fps)) is not None]
                segment_id = f"{export_id}_part{segment_index:04d}"
                segment_path = segment_dir / f"{segment_id}.{segment_ext}"
                if segment_clips:
                    segment_request = dict(request_data)
                    segment_request.update({"_export_root": str(work_dir), "_skip_length_split": True,
                        "_forced_timeline_duration": chunk_end - chunk_start, "_fixed_resolution": (width, height), "_lossless_segment": True, "clips": segment_clips,
                        "audio_clips": [item for item in segment_clips if item.get("type") == "audio"], "format": segment_ext})
                    _EDITING_EXPORTS[segment_id] = {"status": "queued", "progress": 0}
                    try:
                        _run_editing_export(segment_id, segment_request)
                        if _EDITING_EXPORTS[segment_id].get("status") != "completed":
                            raise RuntimeError(_EDITING_EXPORTS[segment_id].get("error") or "分段导出失败")
                    finally:
                        _EDITING_EXPORTS.pop(segment_id, None)
                elif mode == "audio":
                    blank = [ffmpeg, "-y", "-f", "lavfi", "-t", f"{chunk_end-chunk_start:.9f}", "-i", "anullsrc=r=48000:cl=stereo", "-c:a", "pcm_s16le", str(segment_path)]
                    result = subprocess.run(blank, capture_output=True, text=True)
                    if result.returncode: raise RuntimeError(result.stderr[-1800:] or "静音段生成失败")
                else:
                    blank = [ffmpeg, "-y", "-f", "lavfi", "-t", f"{chunk_end-chunk_start:.9f}", "-i", f"color=c=black:s={width}x{height}:r={fps}"]
                    if include_audio: blank.extend(["-f", "lavfi", "-t", f"{chunk_end-chunk_start:.9f}", "-i", "anullsrc=r=48000:cl=stereo"])
                    blank.extend(["-c:v", "ffv1", "-pix_fmt", "yuv420p", "-r", str(fps)])
                    if include_audio: blank.extend(["-c:a", "pcm_s16le"])
                    blank.append(str(segment_path))
                    result = subprocess.run(blank, capture_output=True, text=True)
                    if result.returncode: raise RuntimeError(result.stderr[-1800:] or "黑帧段生成失败")
                escaped_path = segment_path.as_posix().replace("'", "'\\''")
                entries.append(f"file '{escaped_path}'")
                segment_index += 1
                chunk_start = chunk_end
            concat_file.write_text("\n".join(entries) + "\n", encoding="utf-8")
            merge = [ffmpeg, "-y", "-f", "concat", "-safe", "0", "-i", str(concat_file)]
            if mode == "audio":
                audio_codecs = {"mp3": ["-c:a", "libmp3lame", "-q:a", "2"], "wav": ["-c:a", "pcm_s16le"], "aac": ["-c:a", "aac", "-b:a", "192k"], "m4a": ["-c:a", "aac", "-b:a", "192k"]}
                merge.extend(audio_codecs.get(output_ext, audio_codecs["mp3"]))
            else:
                if output_ext in {"mp4", "mov"}:
                    merge.extend(["-c:v", "libx264", "-crf", str(crf), "-preset", "medium", "-r", str(fps)])
                    if include_audio: merge.extend(["-c:a", "aac", "-b:a", "192k"])
                    if output_ext == "mov": merge.extend(["-movflags", "+faststart"])
                else:
                    merge.extend(["-c:v", "libvpx-vp9", "-crf", str(crf), "-b:v", "0"])
                    if include_audio: merge.extend(["-c:a", "libopus"])
            merge.append(str(output))
            merged = subprocess.run(merge, capture_output=True, text=True)
            if merged.returncode: raise RuntimeError(merged.stderr[-1800:] or "分段合并失败")
            state.update(status="completed", progress=100, filename=output.name, path=str(output))
            return
        # Open each media file once; a video and its linked audio can share an
        # input. Split a stream explicitly when several clips use it.
        sources = {}
        stream_uses = {}
        for index, clip in enumerate(clips):
            source, key = resolved_sources[index]
            if key not in sources:
                input_index = len(sources)
                sources[key] = input_index
                if clip.get("type") == "image":
                    duration = max(1 / fps, float(clip.get("timelineDuration") or (float(clip.get("end", 0)) - float(clip.get("start", 0)))))
                    inputs.extend(["-loop", "1", "-t", str(duration), "-i", str(source)])
                else:
                    inputs.extend(["-i", str(source)])
            stream = "a" if clip.get("type") == "audio" else "v"
            stream_uses.setdefault((sources[key], stream), []).append(index)
        stream_labels = {}
        for (input_index, stream), indices in stream_uses.items():
            if len(indices) > 1:
                labels = [f"source{stream}{index}" for index in indices]
                filters.append(f"[{input_index}:{stream}]{'asplit' if stream == 'a' else 'split'}={len(indices)}{''.join(f'[{label}]' for label in labels)}")
                stream_labels.update(zip(indices, labels))
            else:
                stream_labels[indices[0]] = f"{input_index}:{stream}"
        for index, clip in enumerate(clips):
            duration = max(1 / fps, float(clip.get("timelineDuration") or (float(clip.get("end", 0)) - float(clip.get("start", 0)))))
            speed = max(0.25, min(4.0, float(clip.get("speed") or 1)))
            motion = clip.get("motion") or {}
            motion_rotation = max(-180.0, min(180.0, float(motion.get("rotation", 0) or 0)))
            motion_scale = max(10.0, min(300.0, float(motion.get("scale", 100) or 100))) / 100
            motion_filters = f",scale={width * motion_scale:.4f}:{height * motion_scale:.4f}:flags=lanczos,rotate={motion_rotation * 3.141592653589793 / 180:.8f}:ow={width}:oh={height}:c=black@0,format=rgba"
            start = float(clip.get("timelineStart", cursor))
            offset = start - timeline_start
            asset_id = str(clip.get("assetId") or "")
            input_label = stream_labels[index]
            grade = clip.get("grade") or {}
            brightness = max(0, min(2, float(grade.get("brightness", 100)) / 100))
            contrast = max(0, min(2, float(grade.get("contrast", 100)) / 100))
            saturation = max(0, min(2, float(grade.get("saturation", 100)) / 100))
            warmth = max(-.2, min(.2, float(grade.get("warmth", 0)) / 100))
            hue = max(-30, min(30, float(grade.get("hue", 0))))
            color_filters = f",lutrgb=r='val*{brightness:.5f}':g='val*{brightness:.5f}':b='val*{brightness:.5f}',eq=contrast={contrast:.5f}:saturation={saturation:.5f},hue=h={hue:.3f}"
            if warmth:
                color_filters += f",colorchannelmixer=rr={1+warmth:.4f}:bb={1-warmth:.4f}"
            if video_mode and clip.get("type") == "image":
                filters.append(f"[{input_label}]trim=duration={duration:.9f}{color_filters},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=rgba,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1,fps={fps}{motion_filters},setpts=PTS-STARTPTS+{offset:.9f}/TB[v{index}]")
                video_segments.append(f"[v{index}]")
            elif video_mode and clip.get("type") == "video":
                source_start = float(clip.get("start", 0))
                source_available = _source_available_duration(clip, source_start)
                source_read_duration = min(duration * speed, source_available)
                if source_read_duration <= 0:
                    raise ValueError(f"片段没有可播放的源视频内容：{clip.get('name', asset_id)}")
                filters.append(f"[{input_label}]trim=start={source_start}:duration={source_read_duration},setpts=(PTS-STARTPTS)/{speed:.6f}{color_filters},scale={width}:{height}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=rgba,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1,fps={fps}{motion_filters},tpad=stop_mode=clone:stop_duration={duration:.9f},trim=duration={duration:.9f},setpts=PTS-STARTPTS+{offset:.9f}/TB[v{index}]")
                video_segments.append(f"[v{index}]")
            if clip.get("type") == "audio" and (mode == "audio" or (video_mode and include_audio)):
                source_start = float(clip.get("start", 0))
                source_available = _source_available_duration(clip, source_start)
                audio_label = _append_retimed_audio(filters, input_label, source_start, duration, source_available, speed, f"a{index}")
                gained_label = f"ag{index}"
                _append_clip_gain(filters, audio_label, clip, gained_label)
                audio_segments.append((gained_label, start - timeline_start))
            cursor = max(cursor, start + duration)
        ext = request_data.get("format", "mp4")
        export_dir = export_root / ("audio" if mode == "audio" else "video")
        export_dir.mkdir(parents=True, exist_ok=True)
        output = export_dir / f"{export_id}.{ext}"
        if mode == "audio":
            if not audio_segments:
                raise ValueError("没有未静音的音频片段可导出")
            delayed_labels = []
            for index, (label, offset) in enumerate(audio_segments):
                delayed = f"delayed{index}"
                filters.append(f"[{label}]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay={max(0, round(offset * 1000))}|{max(0, round(offset * 1000))},apad=whole_dur={timeline_duration:.9f},atrim=duration={timeline_duration:.9f}[{delayed}]")
                delayed_labels.append(f"[{delayed}]")
            filters.append(f"{''.join(delayed_labels)}amix=inputs={len(delayed_labels)}:duration=longest:normalize=0,atrim=duration={timeline_duration:.9f}[outa]")
            maps = ["-map", "[outa]"]
        else:
            base_index = sum(1 for token in inputs if token == "-i")
            inputs.extend(["-f", "lavfi", "-t", f"{timeline_duration:.9f}", "-i", f"color=c=black:s={width}x{height}:r={fps}"])
            filters.append(f"[{base_index}:v]format=yuv420p,setpts=PTS-STARTPTS[basev]")
            current_label = "basev"
            video_clips_for_layers = [clip for clip in clips if clip.get("type") in {"video", "image"}]
            # The first video track is drawn above later tracks in the UI.
            video_clips_for_layers.sort(key=lambda item: video_track_order.get(item.get("trackId"), 9999), reverse=True)
            for layer_index, clip in enumerate(video_clips_for_layers):
                clip_index = clips.index(clip)
                next_label = f"composite{layer_index}"
                offset = float(clip.get("timelineStart", timeline_start)) - timeline_start
                end = offset + max(1 / fps, float(clip.get("timelineDuration") or (float(clip.get("end", 0)) - float(clip.get("start", 0)))))
                motion = clip.get("motion") or {}
                motion_x_px = round(max(-100.0, min(100.0, float(motion.get("x", 0) or 0))) * width / 100)
                motion_y_px = round(max(-100.0, min(100.0, float(motion.get("y", 0) or 0))) * height / 100)
                # Preview displays only the top active clip on a black stage.
                # Clear the lower layer while that clip is active, including
                # the areas uncovered by position, rotation, or scale changes.
                layer_base = f"layerbase{layer_index}"
                enabled = f"gte(t,{offset:.9f})*lt(t,{end:.9f})"
                filters.append(f"[{current_label}]drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='{enabled}'[{layer_base}]")
                filters.append(f"[{layer_base}][v{clip_index}]overlay=x={motion_x_px}:y={motion_y_px}:eof_action=pass:shortest=0:enable='{enabled}'[{next_label}]")
                current_label = next_label
            filters.append(f"[{current_label}]trim=duration={timeline_duration:.9f},setpts=PTS-STARTPTS[outv]")
            maps = ["-map", "[outv]"]
            if request_data.get("audio", True):
                if audio_segments:
                    delayed_labels = []
                    for index, (label, offset) in enumerate(audio_segments):
                        delayed = f"delayed{index}"
                        filters.append(f"[{label}]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,adelay={max(0, round(offset * 1000))}|{max(0, round(offset * 1000))},apad=whole_dur={timeline_duration:.9f},atrim=duration={timeline_duration:.9f}[{delayed}]")
                        delayed_labels.append(f"[{delayed}]")
                    filters.append(f"{''.join(delayed_labels)}amix=inputs={len(delayed_labels)}:duration=longest:normalize=0,atrim=duration={timeline_duration:.9f}[outa]")
                    maps.extend(["-map", "[outa]"])
                elif request_data.get("_forced_timeline_duration") is not None:
                    # All segments in a concatenated video must have matching
                    # streams. Keep silence where no audio clip is active so a
                    # later segment's audio is not discarded by the demuxer.
                    filters.append(f"anullsrc=r=48000:cl=stereo:d={timeline_duration:.9f}[outa]")
                    maps.extend(["-map", "[outa]"])
        filter_script = work_dir / "filters.txt"
        filter_script.write_text(";".join(filters), encoding="utf-8")
        command = [ffmpeg, "-y", *inputs, "-/filter_complex", str(filter_script), *maps]
        if mode == "audio":
            codecs = {"mp3": ["-c:a", "libmp3lame", "-q:a", "2"], "wav": ["-c:a", "pcm_s16le"], "aac": ["-c:a", "aac", "-b:a", "192k"], "m4a": ["-c:a", "aac", "-b:a", "192k"]}
            command.extend(codecs.get(ext, codecs["mp3"]))
        else:
            if request_data.get("_lossless_segment"):
                command.extend(["-c:v", "ffv1", "-pix_fmt", "yuv420p", "-r", str(fps)])
                if request_data.get("audio", True): command.extend(["-c:a", "pcm_s16le"])
            else:
                command.extend(["-c:v", "libx264", "-crf", str(crf), "-preset", "medium", "-r", str(fps)])
                if request_data.get("audio", True): command.extend(["-c:a", "aac", "-b:a", "192k"])
            if ext == "webm": command.extend(["-c:v", "libvpx-vp9", "-crf", str(crf), "-b:v", "0", "-c:a", "libopus"])
            if ext == "mov": command.extend(["-movflags", "+faststart"])
        command.append(str(output))
        state.update(status="processing", progress=5)
        process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        _, stderr = process.communicate()
        if process.returncode != 0:
            raise RuntimeError(stderr[-1800:] or "FFmpeg 导出失败")
        state.update(status="completed", progress=100, filename=output.name, path=str(output))
    except Exception as exc:
        logger.exception("Editing export failed")
        state.update(status="error", error=str(exc))
        if output is not None:
            try:
                output.unlink(missing_ok=True)
            except OSError:
                logger.warning("Failed to remove incomplete export: %s", output, exc_info=True)
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)


@router.post("/api/editing-media/upload")
async def upload_editing_media(file: UploadFile = File(...)):
    """Store a user-imported image or video for persistent editing projects."""
    ext = Path(file.filename or "").suffix.lower()
    video_extensions = {".mp4", ".webm", ".mov", ".mkv"}
    image_extensions = {".png", ".jpg", ".jpeg", ".webp"}
    audio_extensions = {".wav", ".mp3", ".flac", ".m4a", ".ogg"}
    if ext not in video_extensions | image_extensions | audio_extensions:
        raise HTTPException(status_code=400, detail="仅支持常见图片、视频或音频文件")
    media_kind = (
        "video" if ext in video_extensions else
        "audio" if ext in audio_extensions else
        "image"
    )
    upload_dir = user_cache_root() / "editPanel" / "uploads" / media_kind
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = f"editing_{uuid.uuid4().hex[:12]}{ext}"
    save_path = upload_dir / filename
    try:
        with save_path.open("wb") as target:
            shutil.copyfileobj(file.file, target)
        relative_path = save_path.relative_to(PROJECT_FILE_PATH)
        return {"success": True, "filename": file.filename or filename,
                "url": f"/static/projects/{relative_path.as_posix()}",
                "asset_id": relative_path.as_posix(),
                "type": media_kind}
    except Exception as exc:
        save_path.unlink(missing_ok=True)
        logger.exception("[API] Editing media upload failed")
        raise HTTPException(status_code=500, detail=f"素材上传失败: {exc}") from exc


@router.delete("/api/editing-media")
async def delete_editing_media(asset_id: str):
    """Delete an owned edit-panel upload unless a saved timeline still references it."""
    upload_root = (user_cache_root() / "editPanel" / "uploads").resolve()
    media_path = resolve_owned_cache_path(asset_id, REQUEST_USER.get().get("id") if REQUEST_USER.get() else None,
                                          is_admin=bool(REQUEST_USER.get() and REQUEST_USER.get().get("role") == "admin"))
    try:
        media_path.relative_to(upload_root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="素材路径无效") from exc
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="素材不存在")
    # Refuse deletion while any saved editing project points at this upload.
    user_root = user_cache_root()
    projects_root = user_root / "editPanel" / "jsons"
    if projects_root.exists():
        for project_file in projects_root.glob("*.json"):
            try:
                project = json.loads(project_file.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            if any(str(clip.get("assetId") or clip.get("asset_id") or "") == asset_id
                   for clip in project.get("clips", []) if isinstance(clip, dict)):
                raise HTTPException(status_code=409, detail="此素材已被时间线项目引用，请先从项目中移除或使用清理素材功能")
    media_path.unlink()
    return {"success": True, "asset_id": asset_id}


@router.get("/api/editing-media/frame-rate")
async def get_editing_media_frame_rate(asset_id: str):
    """Read a video asset's source frame rate with ffprobe when available."""
    output_root = (user_cache_root() / "editPanel" / "uploads").resolve()
    media_path = resolve_cache_path(asset_id)
    try:
        media_path.relative_to(output_root)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="素材路径无效") from exc
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="视频素材不存在")
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        return {"success": True, "fps": None}
    try:
        result = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate", "-of", "json", str(media_path)],
            capture_output=True, text=True, timeout=15, check=False,
        )
        streams = json.loads(result.stdout).get("streams", []) if result.returncode == 0 else []
        if not streams:
            return {"success": True, "fps": None}
        raw_rate = streams[0].get("avg_frame_rate") or streams[0].get("r_frame_rate")
        rate = float(Fraction(raw_rate)) if raw_rate and raw_rate != "0/0" else None
        return {"success": True, "fps": rate if rate and rate > 0 else None}
    except Exception as exc:
        logger.warning("Unable to read editing media frame rate for %s: %s", asset_id, exc)
        return {"success": True, "fps": None}


def _set_waveform_job(job_key: str, **patch):
    with _WAVEFORM_JOBS_LOCK:
        state = _WAVEFORM_JOBS.get(job_key)
        if state:
            state.update(patch)


def _generate_waveform_job(job_key: str, asset_id: str, media_path: Path, waveform_path: Path):
    """Decode and render a waveform on a small dedicated worker pool."""
    try:
        ffmpeg = shutil.which("ffmpeg")
        if not ffmpeg:
            _set_waveform_job(job_key, status="failed", error="未找到 FFmpeg")
            return
        ffprobe = shutil.which("ffprobe")
        if ffprobe:
            probe = subprocess.run(
                [ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=index", "-of", "csv=p=0", str(media_path)],
                capture_output=True, text=True, timeout=30, check=False,
            )
            if probe.returncode == 0 and not probe.stdout.strip():
                _set_waveform_job(job_key, status="no_audio")
                return
        result = subprocess.run(
            [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", str(media_path),
             "-filter_complex", "[0:a:0]aformat=channel_layouts=mono,showwavespic=s=2400x56:colors=0x86efac:scale=sqrt:draw=full:filter=peak[wave]",
             "-map", "[wave]", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "pipe:1"],
            capture_output=True, timeout=300, check=False,
        )
        if result.returncode != 0 or not result.stdout:
            detail = result.stderr.decode("utf-8", errors="replace")[-600:]
            if "matches no streams" in detail or "does not contain any stream" in detail:
                _set_waveform_job(job_key, status="no_audio")
                return
            logger.warning("Unable to generate waveform for %s: %s", asset_id, detail)
            _set_waveform_job(job_key, status="failed", error="无法读取此素材的音轨")
            return
        waveform_path.write_bytes(result.stdout)
        _set_waveform_job(job_key, status="ready", error=None)
    except subprocess.TimeoutExpired:
        logger.warning("Waveform generation timed out for %s", asset_id)
        _set_waveform_job(job_key, status="failed", error="音频波形生成超时")
    except OSError:
        logger.exception("Unable to generate waveform for %s", asset_id)
        _set_waveform_job(job_key, status="failed", error="音频波形生成失败")


@router.post("/api/editing-media/waveform-jobs")
async def start_editing_media_waveform(request: WaveformRequest):
    """Queue waveform creation and return immediately so media decode never blocks API work."""
    upload_root = (user_cache_root() / "editPanel" / "uploads").resolve()
    media_path = resolve_cache_path(request.asset_id).resolve()
    try:
        media_path.relative_to(upload_root)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="素材不存在") from exc
    if not media_path.is_file():
        raise HTTPException(status_code=404, detail="素材不存在")

    stat = media_path.stat()
    cache_key = hashlib.sha256(
        f"{media_path.relative_to(upload_root).as_posix()}:{stat.st_size}:{stat.st_mtime_ns}".encode("utf-8")
    ).hexdigest()
    owner_id = user_cache_root().name
    cache_root = user_cache_root() / "editPanel" / "waveforms"
    cache_root.mkdir(parents=True, exist_ok=True)
    waveform_path = cache_root / f"{cache_key}.png"
    waveform_url = f"/api/editing-media/waveforms/{cache_key}.png"
    if waveform_path.is_file():
        return {"status": "ready", "waveform_url": waveform_url}

    job_key = f"{owner_id}:{cache_key}"
    with _WAVEFORM_JOBS_LOCK:
        current = _WAVEFORM_JOBS.get(job_key)
        if not current or current.get("status") in {"failed", "no_audio"}:
            _WAVEFORM_JOBS[job_key] = {"status": "processing", "user_id": owner_id, "error": None}
            _WAVEFORM_EXECUTOR.submit(_generate_waveform_job, job_key, request.asset_id, media_path, waveform_path)
    return {"status": "processing", "job_id": cache_key}


@router.get("/api/editing-media/waveform-jobs/{waveform_id}")
async def get_editing_media_waveform_job(waveform_id: str):
    if len(waveform_id) != 64 or any(char not in "0123456789abcdef" for char in waveform_id):
        raise HTTPException(status_code=404, detail="波形任务不存在")
    owner_id = user_cache_root().name
    job_key = f"{owner_id}:{waveform_id}"
    with _WAVEFORM_JOBS_LOCK:
        state = _WAVEFORM_JOBS.get(job_key)
        if not state or state.get("user_id") != owner_id:
            raise HTTPException(status_code=404, detail="波形任务不存在")
        result = dict(state)
    if result["status"] == "ready":
        result["waveform_url"] = f"/api/editing-media/waveforms/{waveform_id}.png"
    result.pop("user_id", None)
    return result


@router.get("/api/editing-media/waveforms/{waveform_id}.png")
async def get_editing_media_waveform_image(waveform_id: str):
    if len(waveform_id) != 64 or any(char not in "0123456789abcdef" for char in waveform_id):
        raise HTTPException(status_code=404, detail="波形图片不存在")
    waveform_path = user_cache_root() / "editPanel" / "waveforms" / f"{waveform_id}.png"
    if not waveform_path.is_file():
        raise HTTPException(status_code=404, detail="波形图片不存在")
    return FileResponse(waveform_path, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.post("/api/editing-exports")
async def create_editing_export(request: EditingExportRequest, background_tasks: BackgroundTasks):
    mode = request.mode.lower()
    video_formats = {"mp4", "mov", "webm"}
    audio_formats = {"mp3", "wav", "aac", "m4a"}
    allowed = audio_formats if mode == "audio" else video_formats
    extension = request.format.lower().lstrip(".")
    if mode not in {"video", "audio"} or extension not in allowed:
        raise HTTPException(status_code=400, detail="导出类型或格式不支持")
    if not request.clips:
        raise HTTPException(status_code=400, detail="时间线上没有可导出的片段")
    export_id = uuid.uuid4().hex
    export_root = _editing_export_dir()
    user_id = user_cache_root().name
    _EDITING_EXPORTS[export_id] = {"status": "queued", "progress": 0, "error": None, "user_id": user_id}
    request_data = request.model_dump() if hasattr(request, "model_dump") else request.dict()
    request_data["_export_root"] = str(export_root)
    request_data["_owner_id"] = user_id
    request_data["_owner_role"] = (REQUEST_USER.get() or {}).get("role", "user")
    background_tasks.add_task(_run_editing_export, export_id, request_data)
    return {"success": True, "export_id": export_id}


@router.get("/api/editing-exports/{export_id}")
async def get_editing_export(export_id: str):
    state = _EDITING_EXPORTS.get(export_id)
    if not state or state.get("user_id") != user_cache_root().name:
        raise HTTPException(status_code=404, detail="导出任务不存在")
    return {key: value for key, value in state.items() if key != "path"}


@router.get("/api/editing-exports/{export_id}/download")
async def download_editing_export(export_id: str):
    state = _EDITING_EXPORTS.get(export_id)
    if not state or state.get("user_id") != user_cache_root().name or state.get("status") != "completed":
        raise HTTPException(status_code=404, detail="导出文件尚未完成")
    path = Path(state.get("path", "")).resolve()
    try:
        path.relative_to(_editing_export_dir().resolve())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="导出文件路径无效") from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail="导出文件不存在")
    return FileResponse(path, filename=path.name)
    try:
        result = subprocess.run(
            [ffprobe, "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,r_frame_rate", "-of", "json", str(media_path)],
            capture_output=True, text=True, check=True, timeout=20,
        )
        streams = json.loads(result.stdout).get("streams", [])
        if not streams:
            return {"success": True, "fps": None}
        stream = streams[0]
        for key in ("avg_frame_rate", "r_frame_rate"):
            rate = stream.get(key)
            if rate and rate != "0/0":
                fps = float(Fraction(rate))
                if fps > 0:
                    return {"success": True, "fps": fps}
        return {"success": True, "fps": None}
    except (subprocess.SubprocessError, OSError, ValueError, ZeroDivisionError, json.JSONDecodeError) as exc:
        logger.warning("[API] Could not read frame rate for %s: %s", media_path, exc)
        return {"success": True, "fps": None}


@router.get("/api/media-library")
async def list_generated_media():
    """List generated image/video assets for the editing studio media bin."""
    supported = {".mp4", ".webm", ".mov", ".mkv", ".png", ".jpg", ".jpeg", ".webp"}
    media_roots = [user_cache_root() / "editPanel" / "uploads"]
    assets = []
    for media_root in media_roots:
        if not media_root.exists():
            continue
        for path in media_root.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in supported:
                continue
            try:
                stat = path.stat()
                relative = path.relative_to(PROJECT_FILE_PATH).as_posix()
                assets.append({
                    "id": relative,
                    "filename": path.name,
                    "type": "video" if path.suffix.lower() in {".mp4", ".webm", ".mov", ".mkv"} else "image",
                    "url": f"/static/projects/{relative}",
                    "size": stat.st_size,
                    "modified_at": stat.st_mtime,
                })
            except OSError:
                logger.warning("[API] Could not read media asset: %s", path)

    assets.sort(key=lambda asset: asset["modified_at"], reverse=True)
    return {"success": True, "assets": assets[:500]}


@router.post("/api/editing-media/cleanup-unused")
async def cleanup_unused_editing_media(request: CleanupUnusedMediaRequest):
    """Delete account uploads not referenced by any saved editing project."""
    user = REQUEST_USER.get() or {}
    account_root = user_cache_root().resolve()
    upload_root = (account_root / "editPanel" / "uploads").resolve()
    project_roots = [(account_root / "editPanel" / "jsons").resolve()]
    if user.get("role") == "admin":
        # Admins can still load legacy project JSON files from this shared folder.
        project_roots.append((Path(PROJECT_FILE_PATH) / "editPanel" / "jsons").resolve())

    def is_within(path: Path, root: Path) -> bool:
        try:
            path.relative_to(root)
            return True
        except ValueError:
            return False

    def resolve_upload_reference(value) -> Path | None:
        if not isinstance(value, str) or not value.strip():
            return None
        raw = urlsplit(value.strip()).path
        if raw.startswith("/static/projects/"):
            raw = raw[len("/static/projects/"):]
        candidate = resolve_cache_path(raw).resolve()
        return candidate if is_within(candidate, upload_root) else None

    referenced: set[Path] = set()
    project_count = 0
    app_root = Path(PROJECT_FILE_PATH).resolve()
    for project_root in project_roots:
        if not is_within(project_root, app_root) or not project_root.exists():
            continue
        for project_file in project_root.glob("*.json"):
            try:
                project_data = json.loads(project_file.read_text(encoding="utf-8"))
            except (OSError, UnicodeError, json.JSONDecodeError) as exc:
                # Fail closed so a damaged project can never cause its media to be removed.
                raise HTTPException(status_code=409, detail=f"无法读取项目文件 {project_file.name}，已取消清理") from exc
            project_count += 1

            def collect_references(value):
                if isinstance(value, dict):
                    for key, child in value.items():
                        if key in {"assetId", "asset_id", "src", "url"}:
                            resolved = resolve_upload_reference(child)
                            if resolved:
                                referenced.add(resolved)
                        collect_references(child)
                elif isinstance(value, list):
                    for child in value:
                        collect_references(child)

            collect_references(project_data)

    # Protect assets on the active unsaved timeline as well.
    for asset_id in request.protected_asset_ids[:5000]:
        resolved = resolve_upload_reference(asset_id)
        if resolved:
            referenced.add(resolved)

    supported = {".mp4", ".webm", ".mov", ".mkv", ".png", ".jpg", ".jpeg", ".webp", ".wav", ".mp3", ".flac", ".m4a", ".ogg"}
    if not upload_root.exists():
        return {"success": True, "deleted_count": 0, "deleted_bytes": 0, "kept_count": 0, "project_count": project_count}

    deleted_count = 0
    deleted_bytes = 0
    kept_count = 0
    for media_path in upload_root.rglob("*"):
        if media_path.is_symlink() or not media_path.is_file() or media_path.suffix.lower() not in supported:
            continue
        resolved = media_path.resolve()
        if not is_within(resolved, upload_root):
            continue
        if resolved in referenced:
            kept_count += 1
            continue
        try:
            deleted_bytes += media_path.stat().st_size
            media_path.unlink()
            deleted_count += 1
        except OSError as exc:
            logger.warning("[API] Could not remove unused editing media %s: %s", media_path, exc)

    for directory in sorted((path for path in upload_root.rglob("*") if path.is_dir() and not path.is_symlink()), key=lambda path: len(path.parts), reverse=True):
        try:
            directory.rmdir()
        except OSError:
            pass

    return {"success": True, "deleted_count": deleted_count, "deleted_bytes": deleted_bytes,
            "kept_count": kept_count, "project_count": project_count}
