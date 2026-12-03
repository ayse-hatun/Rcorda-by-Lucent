# Recorda — start the Next.js app (landing page + dashboard on one port)
# Usage: .\start.ps1
# Landing page  → http://localhost:3000/
# Dashboard app → http://localhost:3000/app   (sign in first)

$root = $PSScriptRoot

Write-Host ""
Write-Host "  ██████╗ ███████╗ ██████╗ ██████╗ ██████╗ ██████╗  █████╗ " -ForegroundColor Cyan
Write-Host "  ██╔══██╗██╔═══╝██╔═══╝██╔══██╗██╔══██╗██╔══██╗██╔══██╗" -ForegroundColor Cyan
Write-Host "  ██████╔╝█████╗  ██║     ██║   ██║██████╔╝██║  ██║███████║" -ForegroundColor Cyan
Write-Host "  ██╔══██╗██╔══╝  ██║     ██║   ██║██╔══██╗██║  ██║██╔══██║" -ForegroundColor Cyan
Write-Host "  ╚═╝  ╚═╝╚══════╝ ╚═════╝ ╚═════╝ ╚═╝  ╚═╝╚═════╝ ╚═╝  ╚═╝" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Procurement ledger · starting the app..." -ForegroundColor DarkGray
Write-Host ""

# ── Dashboard app (Next.js on :3000 — serves the landing page at /) ─────────
$webDir = Join-Path $root "frontend\web"

if (-not (Test-Path (Join-Path $webDir "node_modules"))) {
    Write-Host "  [!] node_modules missing — running npm install in frontend/web..." -ForegroundColor Yellow
    Push-Location $webDir
    npm install --workspaces=false --silent
    Pop-Location
}

Write-Host "  [1/1] Recorda app  →  http://localhost:3000" -ForegroundColor Green
$nextProc = Start-Process -FilePath "npm" `
    -ArgumentList "run", "dev" `
    -WorkingDirectory $webDir `
    -PassThru -WindowStyle Minimized

Write-Host ""
Write-Host "  ┌─────────────────────────────────────────────────────┐" -ForegroundColor DarkGray
Write-Host "  │  Open in your browser:                              │" -ForegroundColor DarkGray
Write-Host "  │                                                     │" -ForegroundColor DarkGray
Write-Host "  │    Landing page  →  http://localhost:3000/          │" -ForegroundColor White
Write-Host "  │    Dashboard     →  http://localhost:3000/app       │" -ForegroundColor White
Write-Host "  │                                                     │" -ForegroundColor DarkGray
Write-Host "  │  Press  Ctrl+C  to stop the server.                 │" -ForegroundColor DarkGray
Write-Host "  └─────────────────────────────────────────────────────┘" -ForegroundColor DarkGray
Write-Host ""

# Keep script alive; kill the server on Ctrl+C
try {
    while ($true) {
        Start-Sleep -Seconds 2
        if ($nextProc.HasExited) { Write-Host "  [!] App process exited." -ForegroundColor Yellow }
    }
} finally {
    Write-Host "`n  Stopping server..." -ForegroundColor DarkGray
    if (-not $nextProc.HasExited) { Stop-Process -Id $nextProc.Id -Force -ErrorAction SilentlyContinue }
    Write-Host "  Done." -ForegroundColor DarkGray
}
