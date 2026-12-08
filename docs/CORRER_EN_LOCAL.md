# Correr SyncUT en local

Esta guía se reemplazó por [CORRER_EN_LAN.md](CORRER_EN_LAN.md): SyncUT corre
completo en un equipo anfitrión (Supabase local en Docker + Next.js) y se comparte
por la red local. Para usarlo solo en el mismo equipo, sigue esa guía y abre
`http://localhost:3000`.

Resumen:

```powershell
pwsh scripts/lan/firewall-lan.ps1   # una vez, como administrador
pwsh scripts/lan/start-lan.ps1
```

## Nota sobre privilegios

Las imágenes recientes de Postgres de Supabase no conceden por defecto acceso a
las tablas de `public` a los roles de la API. La migración
`20260912000001_grant_api_roles_on_public_tables.sql` lo deja explícito; sin ella,
un entorno nuevo falla al entrar con `permission denied for table ...`.
