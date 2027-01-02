param([string]$VS = 'D:\VisualStudio2026', [string]$BuildDir)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot/../../..").Path
$source = Join-Path $repo '.cache/bench/rapfi/src'
if ((git -C $source rev-parse HEAD) -ne '1be1551ced57e38d53ed58f6d74bf6f8b4bdc230' -or (git -C $source status --porcelain -- Rapfi)) { throw 'Expected clean Rapfi 250615 source' }
if (!$BuildDir) { $BuildDir = Join-Path $repo ('.cache/bench/rapfi/micro-'+[guid]::NewGuid().ToString('N').Substring(0,8)) }
$null = New-Item -ItemType Directory -Path $BuildDir
Copy-Item -LiteralPath "$source/Rapfi" -Destination "$BuildDir/src" -Recurse
$cpp = Join-Path $BuildDir 'src/command/gomocup.cpp'
$text = [IO.File]::ReadAllText($cpp)
$hook = '// Static evaluation (black point of view)'
if ($text.Split($hook, [System.StringSplitOptions]::None).Count -ne 2) { throw 'traceSearch hook changed' }
$text = "#include <chrono>`n#include <algorithm>`n" + $text.Replace($hook, '#include "micro.inc"')
[IO.File]::WriteAllText($cpp, $text)
Copy-Item -LiteralPath "$PSScriptRoot/micro.inc" -Destination "$BuildDir/src/command/micro.inc"
$tools = "$VS/Common7/IDE/CommonExtensions/Microsoft/CMake"
$cmake = "$tools/CMake/bin/cmake.exe"

$env:CL = '/utf-8'
[Diagnostics.Process]::GetCurrentProcess().PriorityClass = 'BelowNormal'
Push-Location $BuildDir
try {
    Write-Host "Build $BuildDir"
    & $cmake -S src -B build -G 'Visual Studio 18 2026' -A x64 -DNO_COMMAND_MODULES=ON -DUSE_SSE=ON -DUSE_AVX2=ON -DUSE_BMI2=OFF -DUSE_AVX512=OFF -DUSE_VNNI=OFF -DUSE_NEON=OFF -DUSE_NEON_DOTPROD=OFF -DUSE_WASM_SIMD=OFF -DUSE_WASM_SIMD_RELAXED=OFF '-DCMAKE_POLICY_VERSION_MINIMUM=3.5' -DCMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded
    if ($LASTEXITCODE) { throw 'Configure failed' }
    & $cmake --build build --config Release --parallel 2 --target rapfi -- /p:CL_MPCount=2 /p:UseMultiToolTask=true /p:EnforceProcessCountAcrossBuilds=true
    if ($LASTEXITCODE) { throw 'Build failed' }
    Write-Host "$BuildDir/build/Release/pbrain-rapfi.exe"
} finally { Pop-Location }
