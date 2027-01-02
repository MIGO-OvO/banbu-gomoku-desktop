param([string]$VS='D:\VisualStudio2026', [string]$OutputDir="$PSScriptRoot/../local/rapfi")
$ErrorActionPreference='Stop'
$dest = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDir)
$null = New-Item -ItemType Directory -Force -Path $dest
Import-Module "$VS/Common7/Tools/Microsoft.VisualStudio.DevShell.dll"
Enter-VsDevShell -VsInstallPath $VS -SkipAutomaticLocation -DevCmdArguments '-arch=x64 -host_arch=x64' | Out-Null
Push-Location $dest
try {
    & cl.exe /nologo /O2 /EHsc /std:c++17 "$PSScriptRoot/locality.cpp" /Fe:locality.exe
    if ($LASTEXITCODE) {throw 'locality compile failed'}
    & .\locality.exe | Set-Content -Encoding ascii locality.csv
    if ($LASTEXITCODE) {throw 'locality run failed'}
} finally {Pop-Location}
