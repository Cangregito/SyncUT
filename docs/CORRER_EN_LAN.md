# Correr SyncUT en un equipo y compartirlo por la red local

SyncUT ya no se despliega en Vercel ni usa Supabase en la nube. Todo corre en un
equipo anfitrión (Windows) y los demás entran desde la misma red con el navegador.

```
Otros equipos ──► http://<IP-del-anfitrión>:3000  (Next.js, único puerto abierto)
                        │
                        ├── páginas y Server Actions
                        └── /sb/{auth,rest,storage,realtime}/v1/*  ──► Supabase local (Docker, 127.0.0.1:44321)
```

Los únicos servicios externos son Groq (respuestas de Lumi) y Resend (correo).

## Requisitos

- Docker Desktop abierto.
- Node 22 y pnpm; dependencias instaladas (`pnpm install`).
- PowerShell 7 (`pwsh`).

## Primera vez

1. **Firewall** (una vez, pide permisos de administrador):

   ```powershell
   pwsh scripts/lan/firewall-lan.ps1
   ```

   Docker Desktop deja entrar conexiones de cualquier red a todos sus puertos.
   Sin este paso, otro equipo llega a Postgres (`postgres`/`postgres`), a Studio y
   a `/mcp`, que tienen acceso administrativo sin contraseña. El script bloquea
   44320-44329, 54320-54329 y 8083 desde la red y permite el 3000 solo desde la
   subred local. `-Remove` quita las reglas.

2. **Correo (Resend):** ejecuta una vez el paso 3 para que se cree
   `supabase/.env` y llena en él:

   ```
   RESEND_API_KEY=re_...
   EMAIL_FROM="SyncUT <notificaciones@tu-dominio-verificado>"
   SMTP_ADMIN_EMAIL=notificaciones@tu-dominio-verificado
   ```

   Sin esto la plataforma funciona, pero no salen correos: ni avisos, ni
   confirmación de cuentas nuevas, ni recuperación de contraseña.

3. **Arrancar:**

   ```powershell
   pwsh scripts/lan/start-lan.ps1
   ```

   Imprime la dirección para los demás (por ejemplo `http://192.168.1.136:3000`).

## Uso diario

**Acceso directo:** doble clic en `Iniciar SyncUT.bat` del Escritorio. Hace lo
mismo que `start-lan.ps1`, y además:

- abre Docker Desktop si está cerrado;
- crea las reglas del firewall si faltan (Windows pide permiso);
- detiene una instancia anterior de SyncUT que ocupe el puerto;
- recompila si cambió el código;
- abre el navegador cuando la app está lista.

Para detener la app, cierra esa ventana.

**Importante:** la app se sirve por `http://` (sin HTTPS). Los navegadores no
ofrecen `crypto.randomUUID`, `crypto.subtle` ni el portapapeles fuera de
`localhost`, así que el código de navegador no debe usarlos directamente. Una
prueba de `lib/audit-regressions.test.ts` lo vigila.


| Acción | Comando |
|---|---|
| Arrancar todo | `pwsh scripts/lan/start-lan.ps1` |
| Recompilar tras cambiar código | `pwsh scripts/lan/start-lan.ps1 -Build` |
| Forzar una IP | `pwsh scripts/lan/start-lan.ps1 -Ip 192.168.1.50` |
| Solo Supabase | `pwsh scripts/lan/start-lan.ps1 -SkipApp` |
| Detener la app | `Ctrl+C` |
| Apagar Supabase (conserva datos) | `pnpm exec supabase stop` |
| Explorar la base (solo en el anfitrión) | `http://127.0.0.1:44323` (Studio) |

Si la IP del anfitrión cambia, vuelve a ejecutar el script: no hace falta
recompilar. La app arma la dirección de Supabase con el origen que abre cada
usuario. Para que la IP no cambie, resérvala en el router (DHCP) o fija una IP
estática.

## Qué hace el script

1. Detecta la IP de la LAN.
2. La primera vez crea `supabase/.env` con un secreto JWT y claves propias. Las
   que trae Supabase local por defecto son públicas e iguales en cualquier
   instalación, y con ellas cualquiera en la red podría fabricar un token de
   servicio. Nunca borres ni compartas ese archivo: si se pierde, se generan
   claves nuevas y las sesiones abiertas se cierran.
3. Reinicia Supabase local con `supabase/config.toml`.
4. Escribe `apps/web/.env.local`:
   - `NEXT_PUBLIC_SUPABASE_URL=/sb`
   - `SUPABASE_INTERNAL_URL=http://127.0.0.1:44321`
   - las claves locales
   - conserva `GROQ_API_KEY` y `GROQ_MODEL`.
5. Guarda en Vault la URL y el token que usa `pg_cron` para procesar la cola de
   correos cada minuto (migración `20261206000001`).
6. Compila si hace falta y sirve la app en `0.0.0.0:3000`.

## Decisiones técnicas

- **Puertos 443xx.** Windows (Hyper-V/WinNAT) reserva al azar bloques del rango
  49152-65535 en cada arranque y a veces toma los 543xx que usa Supabase por
  defecto. Por eso `config.toml` usa 44320-44329. Para ver las reservas:
  `netsh interface ipv4 show excludedportrange protocol=tcp`.
- **Túnel `/sb`.** Los rewrites de `apps/web/next.config.ts` solo reenvían
  `auth`, `rest`, `storage` y `realtime`. `/mcp`, `/pg`, `/functions` y
  `/analytics` responden 404 desde la red. El proxy de Next no intercepta `/sb`.
- **Cookie de sesión fija** (`sb-syncut-auth-token`). El navegador usa la IP y el
  servidor usa 127.0.0.1; sin un nombre común el servidor no vería la sesión.
- **URLs firmadas de evidencias.** Se generan en el servidor con la dirección
  interna y se reescriben a `/sb/...` con `toPublicSupabaseUrl`.
- **Enlaces de correos de Auth.** `site_url` y `external_url` salen de la IP
  actual; los enlaces solo abren desde un equipo conectado a la misma red.

## Migración desde la nube (6 dic 2026)

Se copió el proyecto `vvbzhrxfshillhkyunje`:

| Elemento | Cantidad |
|---|---|
| Usuarios | 23 |
| Justificaciones | 67 |
| Incidencias | 273 |
| Citas | 23 |
| Notificaciones | 730 |
| Archivos de evidencia | 19 de 21 |

Los 2 archivos restantes devolvieron 429/544 desde Storage de la nube (base sin
conexiones libres) y quedan pendientes.

El respaldo completo está **fuera del repositorio**, en
`C:\Users\jassi\Desktop\SyncUT-respaldo-nube-20261206\`. Contiene datos
personales: no lo subas a git ni lo compartas.

| Archivo o carpeta | Contenido |
|---|---|
| `roles.sql`, `schema.sql`, `data.sql` | Volcado de la nube |
| `storage/` | Archivos de evidencia |
| `local-antes/` | Datos locales previos a la migración |

Para repetir la importación sobre una base local nueva:

```bash
export MSYS_NO_PATHCONV=1                 # Git Bash
B="C:/Users/jassi/Desktop/SyncUT-respaldo-nube-20261206"
pnpm exec supabase db reset --local
docker exec supabase_db_SyncUT psql -U postgres -d postgres -At -F $'\t' \
  -c "select table_schema, table_name, column_name from information_schema.columns
      where table_schema in ('auth','public','storage') and is_generated='NEVER'
      order by 1,2,ordinal_position" > "$B/local-columns.tsv"
python scripts/lan/build_cloud_import.py "$B/data.sql" "$B/local-columns.tsv" "$B/import-local.sql"
docker cp "$B/import-local.sql" supabase_db_SyncUT:/tmp/import-local.sql
docker exec -e PGPASSWORD=postgres supabase_db_SyncUT \
  psql -h 127.0.0.1 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q -f /tmp/import-local.sql
node scripts/lan/upload-storage-backup.mjs "$B/storage"
pwsh scripts/lan/start-lan.ps1 -SkipApp -NoRestart   # vuelve a cargar Vault
```

Al importar:

- Las tablas destino se vacían y los triggers no se disparan, así que no se
  generan avisos ni correos.
- Los correos que estaban pendientes en la nube quedan como `cancelled`.
- Las reglas CHECK que en la nube eran `NOT VALID` lo siguen siendo; hoy solo
  `justifications_max_three_calendar_days`, por una justificación antigua de 5
  días.

## Vercel

`apps/web/vercel.json` tiene `git.deploymentEnabled: false`: a partir del primer
push con ese archivo, un push a `main` ya no publica. `syncut.click` sigue en
línea con la última versión desplegada hasta que se apague desde el panel de
Vercel.

**Cuidado:** el proyecto de Supabase en la nube pertenece a una organización
creada por la integración de Vercel. Quitar esa integración puede borrar la base
en la nube. Hazlo solo cuando ya no necesites la copia remota.
