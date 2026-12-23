# Native timeline export

`common/` contains shared timeline and media code; `export/` contains the
rendering and muxing executables; `tools/` contains development probes; and
`tests/` contains integration tests. Future effects and transitions can be
added as separate components under `native/`. Python orchestration lives in
`backend/services/native_export_runner.py`.

The editing API selects the native renderer automatically on Windows when the
three compiled workers and the MSYS2 UCRT64 runtime are present. Otherwise it
uses the existing FFmpeg command-line renderer. Set `EDITING_EXPORT_ENGINE` to
`ffmpeg` to force the previous renderer, or to `native` to require the native
workers. Restart the backend after changing the setting or rebuilding workers.

Build in PowerShell with `./native/build.ps1`. The default
toolchain is `C:\msys64\ucrt64`; set `MSYS2_UCRT64` to override it. Build output
is local and is not checked into Git. Workers use the FFmpeg libraries installed
with that toolchain; they do not replace or reimplement FFmpeg's codecs.

The Python backend checks asset ownership before creating a manifest containing
resolved paths. The renderer uses temporary video and audio files and atomically
moves the result into place only after muxing succeeds. Supported editing UI
formats are MP4, MOV, WebM, MP3, WAV, AAC and M4A. The native stages cover
timeline video track priority, gaps, common 90-degree rotation metadata, basic
motion and grading, audio mixing, muted tracks, speed and volume keyframes.
Unusual display matrices (including mirrored video) and non-square pixels are
delegated to the existing renderer. Other native failures are reported as errors rather than
silently publishing a partial file.

After building, run the integration checks from the project root:

```powershell
python native/tests/test_native_timeline.py
backend/venv/Scripts/python.exe native/tests/test_export_route.py
```

These checks need FFmpeg and FFprobe on PATH. They generate their own temporary
media and do not modify a user's projects or assets. For long-term maintenance,
also compare representative real projects, fractional frame rates, uncommon
codecs, orientation metadata, and the target machine's output formats before
changing the default or removing the fallback.
