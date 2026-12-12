$ErrorActionPreference = "Stop"

Write-Host "==> Verificando entorno para CubitoForge OLAP en Windows..." -ForegroundColor Cyan

$required = @("node", "npm", "rustc", "cargo")
foreach ($cmd in $required) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        Write-Host "ERROR: '$cmd' no esta instalado o no esta en PATH." -ForegroundColor Red
        Write-Host "  - Node.js (>= 20): https://nodejs.org/"
        Write-Host "  - Rustup + MSVC: https://rustup.rs/"
        Write-Host "  - Visual Studio Build Tools (Desktop development with C++): https://visualstudio.microsoft.com/visual-cpp-build-tools/"
        exit 1
    }
}

Write-Host "    node:  $(node --version)"
Write-Host "    npm:   $(npm --version)"
Write-Host "    rustc: $(rustc --version)"
Write-Host "    cargo: $(cargo --version)"

$webviewKey = "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
$webviewUserKey = "HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
if (-not (Test-Path $webviewKey) -and -not (Test-Path $webviewUserKey)) {
    Write-Host "AVISO: No se detecto Microsoft Edge WebView2 Runtime (necesario para Tauri en Windows)." -ForegroundColor Yellow
    Write-Host "       Descargalo en: https://developer.microsoft.com/microsoft-edge/webview2/"
}

Write-Host "==> Instalando dependencias npm..." -ForegroundColor Cyan
npm install

Write-Host ""
Write-Host "Listo. Comandos disponibles:" -ForegroundColor Green
Write-Host "  npm run tauri dev     # Ejecutar aplicacion en desarrollo"
Write-Host "  npm run tauri build   # Generar instaladores (.exe NSIS y .msi)"
