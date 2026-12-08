<#
.SYNOPSIS
  Levanta SyncUT completo en este equipo y lo comparte por la red local.

.DESCRIPTION
  1. Detecta la IP del equipo en la LAN (o usa -Ip).
  2. Crea supabase/.env la primera vez, con claves propias (las de Supabase
     local por defecto son publicas), y actualiza la URL de la app.
  3. Reinicia Supabase local (Docker) para que tome la configuracion.
  4. Escribe apps/web/.env.local con las claves locales.
  5. Guarda en Vault la URL y el token de la cola de correos.
  6. Compila la app si hace falta (-Build o si no hay compilacion) y la sirve
     en 0.0.0.0:3000.

  Guia completa: docs/CORRER_EN_LAN.md

.EXAMPLE
  pwsh scripts/lan/start-lan.ps1
  pwsh scripts/lan/start-lan.ps1 -Build
  pwsh scripts/lan/start-lan.ps1 -Ip 192.168.1.136 -SkipApp
#>
[CmdletBinding()]
param(
  [string]$Ip,
  [int]$Port = 3000,
  [switch]$Build,
  [switch]$SkipApp,
  [switch]$NoRestart,
  [switch]$NoBrowser,
  [switch]$SkipFirewall
)

$ErrorActionPreference = "Stop"
$repo = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$supabaseEnv = Join-Path $repo "supabase\.env"
$webEnv = Join-Path $repo "apps\web\.env.local"
$dbContainer = "supabase_db_SyncUT"

function Write-Step([string]$text) { Write-Host "`n==> $text" -ForegroundColor Cyan }

function New-Secret([int]$bytes) {
  $buffer = [byte[]]::new($bytes)
  [System.Security.Cryptography.RandomNumberGenerator]::Fill($buffer)
  return [Convert]::ToBase64String($buffer).Replace("+", "").Replace("/", "").Replace("=", "")
}

function Read-EnvFile([string]$path) {
  $values = [ordered]@{}
  if (Test-Path $path) {
    foreach ($line in Get-Content $path) {
      if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$') {
        $values[$Matches[1]] = $Matches[2].Trim().Trim('"')
      }
    }
  }
  return $values
}

function Write-EnvFile([string]$path, $values, [string]$header) {
  $lines = @($header)
  foreach ($key in $values.Keys) {
    $value = [string]$values[$key]
    if ($value -match '[\s<>#"]') { $value = '"' + $value.Replace('"', '\"') + '"' }
    $lines += "$key=$value"
  }
  Set-Content -Path $path -Value $lines -Encoding utf8NoBOM
}

# --- 1. IP de la LAN ---------------------------------------------------------
Write-Step "Detectando la IP de este equipo en la red"
if (-not $Ip) {
  $candidates = Get-NetIPConfiguration |
    Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq "Up" } |
    ForEach-Object { $_.IPv4Address.IPAddress }
  $Ip = @($candidates | Where-Object { $_ -match '^(192\.168|10\.|172\.(1[6-9]|2\d|3[01])\.)' })[0]
  if (-not $Ip) { throw "No se encontro una IP de red local. Conectate a la red o usa -Ip <direccion>." }
}
$appUrl = "http://${Ip}:$Port"
Write-Host "App en la red: $appUrl"

# --- 2. supabase/.env -------------------------------------------------------
Write-Step "Preparando supabase/.env"
$envValues = Read-EnvFile $supabaseEnv
$defaults = [ordered]@{
  SUPABASE_AUTH_JWT_SECRET    = { New-Secret 48 }
  SUPABASE_PUBLISHABLE_KEY    = { "sb_publishable_" + (New-Secret 24) }
  SUPABASE_SECRET_KEY         = { "sb_secret_" + (New-Secret 24) }
  EMAIL_QUEUE_TRIGGER_TOKEN   = { New-Secret 32 }
  RESEND_API_KEY              = { "" }
  EMAIL_FROM                  = { "" }
  SMTP_ADMIN_EMAIL            = { "" }
}
foreach ($key in $defaults.Keys) {
  if (-not $envValues.Contains($key)) { $envValues[$key] = & $defaults[$key] }
}
$envValues["SYNCUT_APP_URL"] = $appUrl
$envValues["SUPABASE_AUTH_EXTERNAL_URL"] = "$appUrl/sb/auth/v1"
Write-EnvFile $supabaseEnv $envValues "# Generado por scripts/lan/start-lan.ps1. No se versiona: contiene secretos."

if (-not $envValues["RESEND_API_KEY"] -or -not $envValues["EMAIL_FROM"] -or -not $envValues["SMTP_ADMIN_EMAIL"]) {
  Write-Warning "Faltan RESEND_API_KEY, EMAIL_FROM o SMTP_ADMIN_EMAIL en supabase/.env: no se enviaran correos hasta llenarlos y volver a ejecutar este script."
}

# --- 3. Supabase local ------------------------------------------------------
if (-not $SkipFirewall -and -not (Get-NetFirewallRule -DisplayName "SyncUT - Bloquear Supabase desde la red" -ErrorAction SilentlyContinue)) {
  Write-Step "Creando las reglas del firewall (Windows pedira permiso de administrador)"
  & (Join-Path $PSScriptRoot "firewall-lan.ps1")
  if (-not (Get-NetFirewallRule -DisplayName "SyncUT - Bloquear Supabase desde la red" -ErrorAction SilentlyContinue)) {
    Write-Warning "No se crearon las reglas del firewall: Supabase queda alcanzable desde la red. Ejecuta scripts/lan/firewall-lan.ps1."
  }
}

Write-Step "Iniciando Supabase local"
docker info --format "{{.ServerVersion}}" *> $null
if ($LASTEXITCODE -ne 0) {
  $dockerExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  if (-not (Test-Path $dockerExe)) { throw "Docker Desktop no esta instalado." }
  Write-Host "Abriendo Docker Desktop..."
  Start-Process $dockerExe
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 2
    docker info --format "{{.ServerVersion}}" *> $null
    if ($LASTEXITCODE -eq 0) { break }
  }
  if ($LASTEXITCODE -ne 0) { throw "Docker no respondio en 3 minutos. Revisa Docker Desktop y vuelve a intentar." }
}

Push-Location $repo
try {
  if (-not $NoRestart) { pnpm exec supabase stop | Out-Host }
  pnpm exec supabase start | Out-Host
  if ($LASTEXITCODE -ne 0) { throw "supabase start fallo." }
  $status = (pnpm exec supabase status -o json 2>$null | Out-String) | ConvertFrom-Json
} finally {
  Pop-Location
}

# --- 4. apps/web/.env.local -------------------------------------------------
Write-Step "Escribiendo apps/web/.env.local"
$previousWeb = Read-EnvFile $webEnv
$webValues = [ordered]@{
  NEXT_PUBLIC_SUPABASE_URL      = "/sb"
  NEXT_PUBLIC_SUPABASE_ANON_KEY = $status.ANON_KEY
  SUPABASE_INTERNAL_URL         = $status.API_URL
  SUPABASE_SERVICE_ROLE_KEY     = $status.SERVICE_ROLE_KEY
  SUPABASE_SECRET_KEY           = $status.SERVICE_ROLE_KEY
  SYNCUT_APP_URL                = $appUrl
  GROQ_API_KEY                  = $previousWeb["GROQ_API_KEY"]
  GROQ_MODEL                    = $(if ($previousWeb["GROQ_MODEL"]) { $previousWeb["GROQ_MODEL"] } else { "openai/gpt-oss-20b" })
}
$anonChanged = $previousWeb["NEXT_PUBLIC_SUPABASE_ANON_KEY"] -ne $webValues["NEXT_PUBLIC_SUPABASE_ANON_KEY"] -or
  $previousWeb["NEXT_PUBLIC_SUPABASE_URL"] -ne $webValues["NEXT_PUBLIC_SUPABASE_URL"]
Write-EnvFile $webEnv $webValues "# Generado por scripts/lan/start-lan.ps1 (modo LAN). No se versiona."

# --- 5. Vault: cola de correos ----------------------------------------------
Write-Step "Configurando la cola de correos en Vault"
$functionUrl = "http://supabase_kong_SyncUT:8000/functions/v1/process-email-queue"
$token = $envValues["EMAIL_QUEUE_TRIGGER_TOKEN"]
$sql = @"
DELETE FROM vault.secrets WHERE name IN ('email_queue_function_url', 'email_queue_trigger_token');
SELECT vault.create_secret('$functionUrl', 'email_queue_function_url');
SELECT vault.create_secret('$token', 'email_queue_trigger_token');
"@
$sql | docker exec -i $dbContainer psql -v ON_ERROR_STOP=1 -q -U postgres -d postgres | Out-Null
if ($LASTEXITCODE -ne 0) { throw "No se pudieron guardar los secretos en Vault." }

if ($SkipApp) {
  Write-Host "`nSupabase listo. App omitida (-SkipApp)." -ForegroundColor Green
  return
}

# --- 6. App -----------------------------------------------------------------
$web = Join-Path $repo "apps\web"

# Puerto ocupado: si es una instancia anterior de SyncUT se detiene; si es otro
# programa, se aborta sin tocarlo.
$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($listener) {
  $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
  if ($owner.CommandLine -match [regex]::Escape("SyncUT") -and $owner.CommandLine -match "next") {
    Write-Step "Deteniendo la instancia anterior de SyncUT en el puerto $Port (PID $($owner.ProcessId))"
    Stop-Process -Id $owner.ProcessId -Force
    Start-Sleep -Seconds 1
  } else {
    throw "El puerto $Port lo usa otro programa ($($owner.Name), PID $($owner.ProcessId)). Cierralo o usa -Port <otro>."
  }
}

# Recompila si no hay compilacion, si cambiaron las claves o si hay codigo mas
# nuevo que la ultima compilacion (asi el acceso directo nunca sirve algo viejo).
$buildId = Join-Path $web ".next\BUILD_ID"
$stale = $false
if (Test-Path $buildId) {
  $builtAt = (Get-Item $buildId).LastWriteTime
  $sources = @("app", "components", "lib", "public") | ForEach-Object { Join-Path $web $_ }
  $sources += Get-ChildItem (Join-Path $repo "packages") -Directory | ForEach-Object { Join-Path $_.FullName "src" }
  $newer = Get-ChildItem $sources -Recurse -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -gt $builtAt } | Select-Object -First 1
  $configNewer = Get-Item (Join-Path $web "next.config.ts"), (Join-Path $web "proxy.ts") |
    Where-Object { $_.LastWriteTime -gt $builtAt } | Select-Object -First 1
  $stale = [bool]($newer -or $configNewer)
}
if ($Build -or -not (Test-Path $buildId) -or $anonChanged -or $stale) {
  Write-Step "Compilando la app"
  Push-Location $web
  try {
    pnpm exec next build
    if ($LASTEXITCODE -ne 0) { throw "next build fallo." }
  } finally { Pop-Location }
}

Write-Step "Sirviendo SyncUT en la red"
Write-Host "Desde este equipo:     http://localhost:$Port" -ForegroundColor Green
Write-Host "Desde otros equipos:   $appUrl" -ForegroundColor Green
Write-Host "Studio (solo aqui):    http://127.0.0.1:44323"
Write-Host "Detener: Ctrl+C (Supabase sigue en Docker; 'pnpm exec supabase stop' para apagarlo)."
if (-not $NoBrowser) {
  # Abre el navegador cuando la app ya responde, sin bloquear el servidor.
  Start-Job -ArgumentList $Port -ScriptBlock {
    param($p)
    for ($i = 0; $i -lt 60; $i++) {
      try { Invoke-WebRequest "http://localhost:$p/login" -UseBasicParsing -TimeoutSec 2 | Out-Null; Start-Process "http://localhost:$p"; return } catch { Start-Sleep -Seconds 1 }
    }
  } | Out-Null
}
Push-Location $web
try {
  $env:SYNCUT_APP_URL = $appUrl
  pnpm exec next start -H 0.0.0.0 -p $Port
} finally { Pop-Location }
