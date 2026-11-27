$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'run_platform.bat')
exit $LASTEXITCODE
