<#
.SYNOPSIS
  Reglas de Firewall de Windows para compartir SyncUT en la LAN sin exponer
  Supabase. Requiere administrador (se eleva solo si hace falta).

.DESCRIPTION
  Docker Desktop instala una regla que acepta cualquier conexion entrante a
  sus puertos publicados, incluso en redes "Publicas". Sin estas reglas, otro
  equipo de la red llega a:
    44321 API de Supabase (incluye /mcp y /pg, acceso administrativo)
    44322 Postgres (usuario postgres / contrasena postgres)
    44323 Studio (sin contrasena)
    44324 Mailpit, 44327 Analytics, 44329 Pooler, 8083 inspector de funciones

  Este script:
    - BLOQUEA esos puertos desde otros equipos (una regla de bloqueo gana a
      cualquier regla de permiso; el acceso desde este mismo equipo sigue
      funcionando porque el trafico local no pasa por el firewall).
    - PERMITE el puerto de la app (3000) solo desde la subred local.

  -Remove quita ambas reglas.
#>
[CmdletBinding()]
param(
  [int]$AppPort = 3000,
  [switch]$Remove
)

$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
  $argsList = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"", "-AppPort", $AppPort)
  if ($Remove) { $argsList += "-Remove" }
  $shell = if (Get-Command pwsh -ErrorAction SilentlyContinue) { "pwsh" } else { "powershell" }
  Start-Process $shell -Verb RunAs -ArgumentList $argsList -Wait
  return
}

$blockName = "SyncUT - Bloquear Supabase desde la red"
$allowName = "SyncUT - App en la red local"

Get-NetFirewallRule -DisplayName $blockName, $allowName -ErrorAction SilentlyContinue | Remove-NetFirewallRule

if ($Remove) {
  Write-Host "Reglas de SyncUT eliminadas."
  return
}

New-NetFirewallRule -DisplayName $blockName `
  -Description "Supabase local solo debe usarse desde este equipo. La red entra por la app (tunel /sb)." `
  -Direction Inbound -Action Block -Protocol TCP `
  -LocalPort "44320-44329", "54320-54329", "8083" -Profile Any | Out-Null

New-NetFirewallRule -DisplayName $allowName `
  -Description "SyncUT (Next.js) para los equipos de la misma red." `
  -Direction Inbound -Action Allow -Protocol TCP `
  -LocalPort $AppPort -RemoteAddress LocalSubnet -Profile Any | Out-Null

Write-Host "Listo:" -ForegroundColor Green
Write-Host "  - Bloqueados desde la red: 44320-44329, 54320-54329 y 8083"
Write-Host "  - Permitido desde la subred local: $AppPort"
Start-Sleep -Seconds 4
