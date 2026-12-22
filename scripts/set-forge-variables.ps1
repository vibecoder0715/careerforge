# Copies KEY_1 and KEY_2 from keypool.env into encrypted Forge environment variables without ever
# echoing them. Forge CLI 16.x refuses an encrypted value on the command line, so each value is
# piped to stdin with --read-secret-value. Values never appear in the command line, the PowerShell
# history or the console output, and they are cleared from memory afterwards.
#
# Usage (from careerforge\, after "forge login" and "forge register"):
#   .\scripts\set-forge-variables.ps1                      # production
#   .\scripts\set-forge-variables.ps1 -Environment development
#   .\scripts\set-forge-variables.ps1 -DryRun              # checks the file, prints names and lengths only
#
# KEY_NPC_FAST resolves to KEY_1 and KEY_EVALUATOR resolves to KEY_2 at runtime, so only the two
# canonical names are stored.
param(
  [string] $Environment = 'production',
  [string] $KeypoolPath = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'keypool.env'),
  [string[]] $Names = @('KEY_1', 'KEY_2'),
  [switch] $DryRun
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path -LiteralPath $KeypoolPath)) { throw "keypool.env not found at $KeypoolPath" }

$node = Get-ChildItem -Path (Join-Path $root '.tools') -Filter node.exe -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
$nodeExe = if ($node) { $node.FullName } else { 'node' }
$cli = Join-Path $root 'node_modules\@forge\cli\out\bin\cli.js'
if (-not (Test-Path -LiteralPath $cli)) { throw 'Local @forge/cli is missing. Run "npm install" in careerforge first.' }

# Parse NAME=value lines (same rules as src/vault/secretVault.ts). Nothing is printed here.
$values = @{}
foreach ($line in [System.IO.File]::ReadAllLines($KeypoolPath)) {
  $m = [regex]::Match($line, '^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$')
  if (-not $m.Success) { continue }
  $v = $m.Groups[2].Value.Trim().Trim('"').Trim("'")
  if ($v.Length -ge 8) { $values[$m.Groups[1].Value] = $v }
}
$line = $null; $m = $null; $v = $null

$missing = @($Names | Where-Object { -not $values.ContainsKey($_) })
if ($missing.Count -gt 0) {
  $values.Clear()
  throw "keypool.env has no usable value for: $($missing -join ', ')"
}

$env:FORGE_DISABLE_ANALYTICS = '1'
$previousEncoding = $OutputEncoding
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
Push-Location $root
$failed = @()
try {
  foreach ($name in $Names) {
    if ($DryRun) {
      Write-Host ("[dry run] {0}: {1} characters found; would run: forge variables set --encrypt --read-secret-value {0} -e {2}" -f $name, $values[$name].Length, $Environment)
      continue
    }
    Write-Host "Setting encrypted Forge variable $name in $Environment (value read from keypool.env, not shown)..."
    $values[$name] | & $nodeExe $cli variables set --encrypt --read-secret-value $name -e $Environment
    if ($LASTEXITCODE -ne 0) { $failed += $name }
  }
  if (-not $DryRun -and $failed.Count -eq 0) {
    & $nodeExe $cli variables list -e $Environment
  }
} finally {
  Pop-Location
  $OutputEncoding = $previousEncoding
  foreach ($k in @($values.Keys)) { $values[$k] = $null }
  $values.Clear()
  Remove-Variable -Name values -ErrorAction SilentlyContinue
  [System.GC]::Collect()
}

if ($failed.Count -gt 0) {
  Write-Error "Forge rejected: $($failed -join ', '). Run 'forge login' and 'forge register' first, then retry."
  exit 1
}
if (-not $DryRun) { Write-Host "Done. Run 'forge deploy -e $Environment' so the functions pick up the new variables." }
