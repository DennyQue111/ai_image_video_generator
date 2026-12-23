"""Run the native video, audio and mux stages as one timeline export."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import tempfile


class NativeUnsupportedError(RuntimeError):
    """The task needs a feature that must be handled by the legacy renderer."""


def render(manifest_path: Path, output_path: Path) -> None:
    task = json.loads(manifest_path.read_text(encoding="utf-8"))
    mode = task.get("mode")
    extension = output_path.suffix.lower()
    if (mode == "video" and extension not in {".mp4", ".mov", ".webm"}) or (
        mode == "audio" and extension not in {".mp3", ".wav", ".aac", ".m4a"}
    ) or mode not in {"video", "audio"}:
        raise ValueError("Unsupported experimental export format")
    if not output_path.parent.is_dir():
        raise ValueError("Output directory does not exist")
    binaries = Path(__file__).resolve().parents[2] / "native" / "build"
    names = ["timeline_video_probe.exe", "timeline_audio_probe.exe", "mux_probe.exe"]
    for name in names:
        if not (binaries / name).is_file():
            raise RuntimeError(f"Missing native executable: {name}")
    env = os.environ.copy()
    toolchain = Path(env.get("MSYS2_UCRT64", r"C:\msys64\ucrt64"))
    env["PATH"] = str(toolchain / "bin") + os.pathsep + env.get("PATH", "")
    with tempfile.TemporaryDirectory(prefix="native-render-", dir=output_path.parent) as directory:
        work = Path(directory)
        if mode == "audio":
            muted = {track.get("id") for track in task.get("tracks", []) if track.get("type") == "audio" and track.get("muted")}
            if not any(clip.get("type") == "audio" and (clip.get("trackId") or "audio-1") not in muted for clip in task["clips"]):
                raise ValueError("No unmuted audio clips")
            result = work / ("result" + extension)
            process = subprocess.run([str(binaries / names[1]), str(manifest_path), str(result)], env=env, capture_output=True, text=True, errors="replace")
            if process.returncode:
                raise RuntimeError(f"{names[1]} failed: {process.stderr[-3000:]}")
            os.replace(result, output_path)
            return
        video_manifest = dict(task)
        video_manifest["clips"] = [clip for clip in task["clips"] if clip.get("type") != "audio"]
        video_json = work / "video.json"
        video_json.write_text(json.dumps(video_manifest, ensure_ascii=False), encoding="utf-8")
        video = work / ("video.webm" if extension == ".webm" else "video.mp4")
        audio = work / ("audio.opus" if extension == ".webm" else "audio.m4a")
        complete = work / ("result" + extension)
        for args in (
            [binaries / names[0], video_json, video],
            [binaries / names[1], manifest_path, audio],
            [binaries / names[2], video, audio, complete],
        ):
            process = subprocess.run([str(arg) for arg in args], env=env, capture_output=True, text=True, errors="replace")
            if process.returncode:
                if process.returncode == 3:
                    raise NativeUnsupportedError(process.stderr[-3000:])
                raise RuntimeError(f"{args[0].name} failed: {process.stderr[-3000:]}")
        os.replace(complete, output_path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(args.manifest.resolve(), args.output.resolve())
