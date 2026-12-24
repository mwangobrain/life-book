# Cria o zip portátil do executável Tauri no Windows (PowerShell).
# Uso: .\scripts\build-portable.ps1            (compila e empacota)
#      $env:SKIP_BUILD='1'; .\scripts\build-portable.ps1  (só empacota)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")
$Version = "2.0.0"

if ($env:SKIP_BUILD -ne "1") {
  if (-not (Test-Path "node_modules")) { npm install --no-audit --no-fund }
  node scripts/prepare-app.mjs
  npx tauri build --no-bundle
}

$Bin = "src-tauri\target\release\livro-vivo.exe"
if (-not (Test-Path $Bin)) { throw "Binário não encontrado: $Bin. Compile primeiro (npx tauri build --no-bundle)." }

$Stage = "dist-portable\stage-windows"
$Out = "dist-portable\Livro-Vivo-$Version-windows-portable.zip"
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
if (Test-Path $Out) { Remove-Item -Force $Out }
New-Item -ItemType Directory -Path $Stage -Force | Out-Null
Copy-Item $Bin (Join-Path $Stage "livro-vivo.exe")
Copy-Item "scripts\README-PORTABLE.txt" (Join-Path $Stage "LEIA-ME.txt")
Compress-Archive -Path (Join-Path $Stage "*") -DestinationPath $Out
Remove-Item -Recurse -Force $Stage
Write-Host "[portable] criado $Out"
