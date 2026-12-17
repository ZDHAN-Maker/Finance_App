param(
  [switch]$Tunnel,
  [string]$TunnelToken = ""
)

$ErrorActionPreference = "Stop"

function Test-LocalPort([int]$Port) {
  $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  return [bool]$conn
}

Write-Host "=== Finance App: Hermes Agent Layer 1 Launcher ===" -ForegroundColor Cyan

# 1. Pastikan Ollama berjalan di port 11434
if (Test-LocalPort 11434) {
  Write-Host "[OK] Ollama sudah aktif di 127.0.0.1:11434" -ForegroundColor Green
} else {
  $ollamaApp = "$env:LOCALAPPDATA\Programs\Ollama\ollama app.exe"
  $ollamaExe = "$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"
  if (Test-Path $ollamaApp) {
    Write-Host "[..] Menjalankan aplikasi Ollama (tray)..." -ForegroundColor Yellow
    Start-Process -FilePath $ollamaApp
    Start-Sleep -Seconds 4
    if (Test-LocalPort 11434) {
      Write-Host "[OK] Ollama aktif di 127.0.0.1:11434" -ForegroundColor Green
    } else {
      Write-Host "[WARN] Ollama sedang memuat, tunggu beberapa detik jika request pertama lambat." -ForegroundColor Yellow
    }
  } else {
    if (-not (Test-Path $ollamaExe)) {
      $cmd = Get-Command ollama -ErrorAction SilentlyContinue
      if ($cmd) { $ollamaExe = $cmd.Source }
    }

    if ($ollamaExe -and (Test-Path $ollamaExe)) {
      Write-Host "[..] Menjalankan Ollama server..." -ForegroundColor Yellow
      Start-Process -FilePath $ollamaExe -ArgumentList "serve" -WindowStyle Hidden
      Start-Sleep -Seconds 3
      if (Test-LocalPort 11434) {
        Write-Host "[OK] Ollama aktif di 127.0.0.1:11434" -ForegroundColor Green
      } else {
        Write-Host "[WARN] Ollama sedang memuat, tunggu beberapa detik jika request pertama lambat." -ForegroundColor Yellow
      }
    } else {
      Write-Host "[WARN] Ollama tidak ditemukan. Pastikan LLM provider pada profile 'finance' aktif." -ForegroundColor Yellow
    }
  }
}

# 2. Cek Tailscale Funnel (HTTPS permanen) atau opsional Cloudflare Tunnel
$tsExe = "C:\Program Files\Tailscale\tailscale.exe"
if (-not $Tunnel -and (Test-Path $tsExe)) {
  $funnelStatus = & $tsExe funnel status 2>$null
  if ($funnelStatus -match "Funnel on") {
    Write-Host "[OK] Tailscale Funnel aktif (HTTPS permanen -> 127.0.0.1:8642)" -ForegroundColor Green
  } else {
    Write-Host "[INFO] Tailscale terpasang tapi Funnel belum aktif. Jalankan: tailscale funnel --bg 8642" -ForegroundColor Yellow
  }
}

if ($Tunnel) {
  $cfExe = "$env:LOCALAPPDATA\hermes\bin\cloudflared.exe"
  if (-not (Test-Path $cfExe)) {
    $cf = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cf) { $cfExe = $cf.Source } else { $cfExe = $null }
  }
  if (-not $cfExe) {
    Write-Host "[ERR] cloudflared belum terinstall. Install dulu: winget install --id Cloudflare.cloudflared -e" -ForegroundColor Red
    exit 1
  }

  if ($TunnelToken) {
    Write-Host "[..] Menjalankan Cloudflare Named Tunnel..." -ForegroundColor Yellow
    Start-Process -FilePath $cfExe -ArgumentList @("tunnel", "run", "--token", $TunnelToken)
  } else {
    Write-Host "[..] Menjalankan Cloudflare Quick Tunnel ke http://127.0.0.1:8642 (URL sementara)..." -ForegroundColor Yellow
    Start-Process -FilePath $cfExe -ArgumentList @("tunnel", "--url", "http://127.0.0.1:8642")
  }
}

# 3. Cek/jalankan Hermes Gateway di http://127.0.0.1:8642
if (Test-LocalPort 8642) {
  Write-Host "[OK] Hermes Gateway sudah aktif di http://127.0.0.1:8642 (profile finance: /p/finance)" -ForegroundColor Green
} else {
  Write-Host "[..] Menjalankan Hermes Gateway di http://127.0.0.1:8642 ..." -ForegroundColor Cyan
  Write-Host "     Tekan Ctrl+C untuk menghentikan gateway." -ForegroundColor DarkGray
  hermes gateway run --accept-hooks
}
