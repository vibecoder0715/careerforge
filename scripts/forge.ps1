# Runs the project-local Forge CLI 16.2.0 with a portable Node.js that satisfies its engine
# requirement (^24.22.1). System Node is left untouched.
# Usage (PowerShell 5.1):  .\scripts\forge.ps1 lint
#                          .\scripts\forge.ps1 deploy -e production
param([Parameter(ValueFromRemainingArguments = $true)] [string[]] $ForgeArgs)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$node = Get-ChildItem -Path (Join-Path $root '.tools') -Filter node.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $node) {
  $sys = (& node --version) -replace '^v', ''
  Write-Host "Portable Node not found in .tools; using system Node $sys"
  $nodeExe = 'node'
} else {
  $nodeExe = $node.FullName
}
$cli = Join-Path $root 'node_modules\@forge\cli\out\bin\cli.js'
if (-not (Test-Path $cli)) { throw 'Run npm install first (local @forge/cli 16.2.0 is missing).' }
$env:FORGE_DISABLE_ANALYTICS = '1'
& $nodeExe $cli @ForgeArgs
exit $LASTEXITCODE
