# SyncUT

Plataforma universitaria modular construida con Next.js, Supabase y Turborepo.

## Estado

El núcleo de plataforma proporciona autenticación, perfiles, roles, protección de
rutas y contratos compartidos. La lógica funcional de cada módulo pertenece a
su squad responsable.

Consulta [docs/PLATFORM_CORE.md](docs/PLATFORM_CORE.md) para conocer ownership,
reglas de integración, seguridad y comandos de trabajo.

Documentacion funcional reciente:

- [Auditoria de roles y flujo real](docs/AUDITORIA_ROLES_FLUJO_REAL_2026-07-06.md): responsabilidades por rol, permisos refinados, cuentas demo y checklist de produccion.
- [Auditoria de validaciones de formularios](docs/AUDITORIA_VALIDACIONES_FORMULARIOS_2026-07-06.md): reglas de modalidad, evidencia, incidencias y checks de base de datos.
- [Auditoria de cambios de modulos en produccion](docs/AUDITORIA_CAMBIOS_MODULOS_PRODUCCION.md).
- [Auditoria funcional de tutorias](docs/AUDITORIA_FUNCIONAL_MODULOS_TUTORIAS.md).
- [Requerimientos de infraestructura para el despliegue en la UTCJ](docs/REQUERIMIENTOS_INFRAESTRUCTURA_DESPLIEGUE_UTCJ.md): arquitectura, puertos, DNS, firewall, hardware, software, Supabase, GitHub, LDAP, seguridad, respaldos, instalacion y checklist para el Departamento de Sistemas. El `.docx` se regenera en dos pasos: `python scripts/build_infra_requirements_docx.py` arma el documento y `pwsh scripts/finalize_infra_docx.ps1` resuelve el indice automatico con Word y exporta el PDF. Para revisar la maquetacion: `python scripts/audit_docx_pagination.py <pdf>`.

## Inicio rápido

SyncUT corre completo en un equipo anfitrión (Supabase local en Docker + Next.js)
y se comparte por la red local; ya no se despliega en Vercel ni usa Supabase en
la nube. Guía: [docs/CORRER_EN_LAN.md](docs/CORRER_EN_LAN.md).

```powershell
pnpm install
pwsh scripts/lan/firewall-lan.ps1   # una vez, como administrador
pwsh scripts/lan/start-lan.ps1      # o: pnpm lan
```

El script genera `apps/web/.env.local` y `supabase/.env`, levanta Supabase,
compila si hace falta y muestra la dirección para los demás equipos
(`http://<IP>:3000`).

## Calidad

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm db:test
pnpm db:test:security
```
```## Prueba de Front End

Se realizó una prueba de integración para el desarrollo del Front End.
