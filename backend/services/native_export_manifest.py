"""Prepare a versioned render manifest for the native export workers.

Paths are supplied only after ownership validation by the Python backend.
The native worker must not resolve user-provided asset IDs itself.
"""
from pathlib import Path
from typing import Callable
import math


def _finite_number(value, label: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{label}必须是有效数字") from None
    if not math.isfinite(number):
        raise ValueError(f"{label}必须是有限数字")
    return number


def build_native_export_manifest(request: dict, resolve_source: Callable[[str], Path]) -> dict:
    mode = request.get("mode", "video")
    if mode not in {"video", "audio"}:
        raise ValueError("不支持的导出类型")
    tracks = request.get("tracks") or []
    muted = {item.get("id") for item in tracks if item.get("type") == "audio" and item.get("muted")}
    candidates = request.get("clips") or []
    selected = []
    range_clips = []
    for clip in candidates:
        kind = clip.get("type")
        if kind not in {"video", "image", "audio"} or clip.get("temporary"):
            continue
        if mode == "audio" and kind != "audio":
            continue
        if mode == "video" and kind == "audio" and not request.get("audio", True):
            continue
        for field in ("start", "end", "timelineStart", "timelineDuration", "sourceDuration", "speed", "volumeDb"):
            if field in clip and clip[field] is not None:
                _finite_number(clip[field], field)
        # A muted clip contributes no sound, but still occupies timeline time.
        range_clips.append(clip)
        if kind == "audio" and (clip.get("trackId") or "audio-1") in muted:
            continue
        for keyframe in clip.get("volumeKeyframes") or []:
            if not isinstance(keyframe, dict):
                raise ValueError("音量关键帧格式无效")
            _finite_number(keyframe.get("time"), "关键帧时间")
            _finite_number(keyframe.get("value"), "关键帧音量")
        source = resolve_source(str(clip.get("assetId") or ""))
        if not source.is_file():
            raise ValueError(f"找不到素材：{clip.get('name') or clip.get('assetId') or ''}")
        # Retain the time, speed, grade, motion and keyframe fields used by the
        # existing timeline while replacing untrusted paths with the resolved path.
        selected.append({key: clip[key] for key in (
            "id", "type", "trackId", "start", "end", "timelineStart", "timelineDuration",
            "sourceDuration", "speed", "grade", "motion", "volumeDb", "volumeKeyframes",
        ) if key in clip} | {"source": str(source)})
    if not range_clips or (mode == "audio" and not selected):
        raise ValueError("时间线上没有可导出的片段")
    fps = max(1.0, min(120.0, _finite_number(request.get("frame_rate") or 24, "帧率")))
    start = min(float(clip.get("timelineStart") or 0) for clip in range_clips)
    end = max(float(clip.get("timelineStart") or 0) + max(1 / fps, float(clip.get("timelineDuration") or (float(clip.get("end") or 0) - float(clip.get("start") or 0)))) for clip in range_clips)
    return {
        "version": 1, "mode": mode, "format": request.get("format", "mp4"),
        "resolution": request.get("resolution", "source"), "quality": request.get("quality", "high"),
        "frame_rate": fps, "timeline_start": start, "timeline_end": end,
        "tracks": [{key: track[key] for key in ("id", "type", "muted") if key in track} for track in tracks],
        "clips": selected,
    }
