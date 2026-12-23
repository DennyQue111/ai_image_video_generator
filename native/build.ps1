$ErrorActionPreference = 'Stop'
$toolchain = if ($env:MSYS2_UCRT64) { $env:MSYS2_UCRT64 } else { 'C:\msys64\ucrt64' }
$compiler = Join-Path $toolchain 'bin\g++.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw "C++ compiler not found: $compiler" }
$env:PATH = (Join-Path $toolchain 'bin') + ';' + $env:PATH
$output = Join-Path $PSScriptRoot 'build'
New-Item -ItemType Directory -Path $output -Force | Out-Null
& $compiler (Join-Path $PSScriptRoot 'tools/probe.cpp') -o (Join-Path $output 'probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavfilter -lavcodec -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/graph_check.cpp') -o (Join-Path $output 'graph_check.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native graph checker compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/frame_probe.cpp') -o (Join-Path $output 'frame_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native frame probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/encode_probe.cpp') -o (Join-Path $output 'encode_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native encoder probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/decode_probe.cpp') -o (Join-Path $output 'decode_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native decoder probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/transcode_probe.cpp') -o (Join-Path $output 'transcode_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lswscale -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native transcode probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/audio_mix_probe.cpp') -o (Join-Path $output 'audio_mix_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native audio mix probe compilation failed' }
& $compiler (Join-Path $PSScriptRoot 'tools/audio_filter_probe.cpp') -o (Join-Path $output 'audio_filter_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native audio filter probe compilation failed' }
& $compiler -std=c++17 -municode (Join-Path $PSScriptRoot 'export/mux_probe.cpp') -o (Join-Path $output 'mux_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native mux probe compilation failed' }
& $compiler -std=c++17 -municode (Join-Path $PSScriptRoot 'tools/manifest_check.cpp') -o (Join-Path $output 'manifest_check.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native manifest checker compilation failed' }
& $compiler -std=c++17 -municode (Join-Path $PSScriptRoot 'tools/timeline_frame_probe.cpp') -o (Join-Path $output 'timeline_frame_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native timeline frame probe compilation failed' }
& $compiler -std=c++17 -municode (Join-Path $PSScriptRoot 'export/timeline_video_probe.cpp') -o (Join-Path $output 'timeline_video_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavfilter -lswscale -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native timeline video probe compilation failed' }
& $compiler -std=c++17 -municode (Join-Path $PSScriptRoot 'export/timeline_audio_probe.cpp') -o (Join-Path $output 'timeline_audio_probe.exe') "-I$PSScriptRoot\common" "-I$toolchain\include" "-L$toolchain\lib" -lavformat -lavcodec -lavfilter -lavutil
if ($LASTEXITCODE -ne 0) { throw 'Native timeline audio probe compilation failed' }
& (Join-Path $output 'probe.exe')
if ($LASTEXITCODE -ne 0) { throw 'Native probe failed' }
& (Join-Path $output 'frame_probe.exe')
if ($LASTEXITCODE -ne 0) { throw 'Native frame probe failed' }
& (Join-Path $output 'audio_mix_probe.exe')
if ($LASTEXITCODE -ne 0) { throw 'Native audio mix probe failed' }
