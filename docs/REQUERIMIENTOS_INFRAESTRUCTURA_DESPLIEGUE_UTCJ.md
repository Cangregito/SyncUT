# Especificación de Requerimientos de Infraestructura para el Despliegue de SyncUT en Servidores de la UTCJ

**Documento:** SYNCUT-INF-001
**Versión:** 1.0
**Fecha de emisión:** 21 de septiembre de 2026
**Emite:** Equipo Staff / PMO del proyecto SyncUT, con los líderes técnicos de los seis squads
**Tutor académico:** Miguel Ángel Solórzano, origen de la idea del proyecto
**Dirigido a:** Departamento de Sistemas, Universidad Tecnológica de Ciudad Juárez
**Con copia a:** Dirección de Carrera
**Clasificación:** Uso interno institucional
**Sistema:** SyncUT — Plataforma Universitaria Integral de Tutorías

---

## 0. Equipo responsable

Este documento es el producto acordado por los responsables técnicos de cada squad. Consolida, en un solo entregable, todo lo que el Departamento de Sistemas necesita aprovisionar, autorizar y verificar para publicar SyncUT en infraestructura de la UTCJ.

| Rol | Responsable | Ámbito técnico | Responsabilidad en el despliegue |
|---|---|---|---|
| Tutor académico | Miguel Ángel Solórzano | Origen de la idea del proyecto | Acompañamiento académico y validación de la propuesta ante la institución |
| Project Lead / Admin Master | | Staff / PMO | Interlocutor único con el Departamento de Sistemas y seguimiento de la solicitud |
| Tech Lead Squad 2 | | Autenticación y auditoría | Integración con directorio institucional, RLS, custodia de secretos |
| Tech Lead Squad 1 | | Justificaciones | Almacenamiento de evidencias y límites de carga de archivos |
| Tech Lead Squad 3 | | Citas con tutor | Zona horaria, calendarios y disponibilidad |
| Tech Lead Squad 4 | | Notificaciones | Correo saliente, cola de envíos y tarea programada |
| Tech Lead Squad 5 | | Reportes de incidencias | API de incidencias y medición de SLA |
| Tech Lead Squad 6 | | Chatbot Lumi | Salida controlada al proveedor de inferencia |
| QA | | Aseguramiento de calidad | Pruebas de aceptación posteriores al despliegue |

---

## 1. Propósito y alcance

### 1.1 Propósito

Especificar de forma completa y verificable los requerimientos de infraestructura, red, seguridad, respaldo y operación necesarios para desplegar SyncUT en servidores administrados por la UTCJ, de modo que el Departamento de Sistemas pueda dimensionar, autorizar y ejecutar el aprovisionamiento sin requerir información adicional.

### 1.2 Alcance

Cubre arquitectura de la solución, hardware, software base, DNS, puertos, reglas de firewall, servicios gestionados (Supabase), repositorio e integración continua (GitHub), integración con el directorio institucional (LDAP/SSO), controles de seguridad, respaldos y recuperación, procedimiento de instalación, pruebas de aceptación y lista de verificación de entrega.

### 1.3 Fuera de alcance

Capacitación funcional a usuarios finales, migración de datos históricos desde otros sistemas académicos, integración con el sistema escolar institucional y desarrollo de funcionalidad nueva. Cada uno de esos puntos requiere una solicitud independiente.

### 1.4 Base técnica de esta especificación

Los valores declarados provienen de la revisión directa del repositorio del proyecto en su estado del 21 de septiembre de 2026: 58 migraciones SQL versionadas, configuración de Supabase, manifiestos de dependencias, flujo de integración continua, middleware de autorización y documentación técnica de la base de datos. No son estimaciones genéricas.

---

## 2. Resumen ejecutivo: qué se solicita

El Departamento de Sistemas recibe una solicitud con nueve elementos. El resto del documento los detalla y justifica.

| # | Solicitud | Detalle mínimo | Sección |
|---|---|---|---|
| 1 | Máquina virtual de producción | Ubuntu Server 24.04 LTS, 4 vCPU, 8 GB RAM, 100 GB SSD | 5 |
| 2 | Máquina virtual de pruebas (staging) | Ubuntu Server 24.04 LTS, 2 vCPU, 4 GB RAM, 40 GB SSD | 5 |
| 3 | Registros DNS institucionales | `syncut.utcj.edu.mx` y `syncut-staging.utcj.edu.mx` | 7 |
| 4 | Certificado TLS con renovación automática | Comodín institucional o emisión ACME autorizada | 7.4 |
| 5 | Reglas de firewall de entrada y de salida | 443 y 80 públicos, SSH restringido, salida HTTPS a lista blanca | 8 y 9 |
| 6 | Autorización de servicios externos | Supabase, Resend, Groq, GitHub y repositorios de paquetes | 9.3 |
| 7 | Datos de integración con el directorio institucional | LDAPS o proveedor SAML 2.0/OIDC y cuenta de servicio de solo lectura | 12 |
| 8 | Política de respaldo y custodia | Base de datos, evidencias, secretos y snapshots de la VM | 15 |
| 9 | Cuentas de operación y ventana de mantenimiento | Usuario administrador, acceso VPN y horario de publicación | 18 |

Decisión que se solicita explícitamente al Departamento de Sistemas: elegir entre los escenarios de despliegue descritos en la sección 4. El equipo recomienda el **Escenario B (aplicación en servidor UTCJ y base de datos Supabase gestionada)** para la primera publicación, con ruta documentada hacia el Escenario A (todo dentro de la red institucional) cuando la política de residencia de datos lo exija.

---

## 3. Descripción técnica del sistema

### 3.1 Qué hace SyncUT

SyncUT es la plataforma de seguimiento tutorial. Integra seis módulos sobre un núcleo común de identidad y permisos:

| Módulo | Función | Squad responsable |
|---|---|---|
| Justificaciones | Solicitud, evidencia, dictamen y entrega de justificantes de inasistencia | Squad 1 |
| Autenticación y auditoría | Identidad, roles, sesiones y bitácora inmutable | Squad 2 |
| Citas con tutor | Disponibilidad, reserva, asistencia y notas de sesión | Squad 3 |
| Notificaciones | Avisos en plataforma y correo transaccional | Squad 4 |
| Reportes de incidencias | Buzón, prioridad, asignación y SLA | Squad 5 |
| Chatbot Lumi | Atención de preguntas frecuentes y escalamiento a tutor | Squad 6 |
| Panel de gobernanza | Administración de cuentas, auditoría y observatorio del proyecto | Staff |

Roles funcionales del sistema: `student` (estudiante), `teacher` (docente), `tutor` y `admin`.

### 3.2 Componentes y versiones

| Capa | Tecnología | Versión comprometida | Observación |
|---|---|---|---|
| Interfaz y servidor de aplicación | Next.js con App Router | 16.2.6 | Renderizado de servidor y Server Actions |
| Biblioteca de interfaz | React | 19.2.4 | |
| Entorno de ejecución | Node.js | 22.x LTS | Declarado en `engines` y en `.nvmrc` |
| Gestor de paquetes | pnpm | 9.15.9 | Versión fijada, obligatoria para reproducibilidad |
| Orquestador de monorepo | Turborepo | 1.10.x | |
| Lenguaje | TypeScript | 5.x | |
| Estilos | Tailwind CSS | 4.x | |
| Base de datos | PostgreSQL gestionado por Supabase | 15 o 17 | 58 migraciones versionadas, aproximadamente 35 tablas de aplicación |
| Identidad | Supabase Auth | — | Sesión en cookies, MFA TOTP habilitado |
| Archivos | Supabase Storage | — | Bucket privado de evidencias |
| Tarea programada | pg_cron, pg_net y Vault | — | Dispara el procesador de correo cada minuto |
| Función serverless | Supabase Edge Function sobre Deno | — | `process-email-queue` |
| Correo transaccional | Resend por API HTTPS | — | Sustituible por relevo SMTP institucional, ver 13.4 |
| Inferencia del chatbot | Groq API, modelo `openai/gpt-oss-20b` | — | Invocada exclusivamente desde el servidor |

### 3.3 Estructura del repositorio

```
SyncUT/
|-- apps/web/            Aplicacion Next.js (unica aplicacion desplegable)
|-- packages/
|   |-- sdk/             Clientes de Supabase y Resend, contratos de modulo
|   |-- types/           Tipos generados desde PostgreSQL
|   |-- ui/              Componentes compartidos
|   |-- shared/          Validadores y utilidades
|   +-- config/          Configuracion compartida
|-- supabase/
|   |-- migrations/      58 migraciones SQL en orden cronologico
|   +-- functions/       Edge Function process-email-queue
|-- scripts/             Utilidades de verificacion y documentacion
+-- docs/                Documentacion tecnica y auditorias
```

El artefacto que se publica es una sola aplicación: `apps/web`. Los paquetes internos se compilan dentro del mismo proceso de construcción.

### 3.4 Arquitectura lógica objetivo (Escenario B)

```
        Internet / Red institucional UTCJ
                      |
                      | 443/TCP (HTTPS, TLS 1.2+)
                      v
     +-------------------------------------------+
     |   VM UTCJ   syncut.utcj.edu.mx            |
     |                                           |
     |   NGINX (443 y 80)                        |
     |     - Termina TLS                         |
     |     - Redirige 80 -> 443                  |
     |     - Cabeceras de seguridad              |
     |     - client_max_body_size 12m            |
     |             |                             |
     |             | proxy_pass 127.0.0.1:3000   |
     |             v                             |
     |   Node.js 22 / Next.js 16 (systemd)       |
     |     - Middleware de autorizacion          |
     |     - Server Actions y rutas de API       |
     +-------------------------------------------+
                      |
                      | 443/TCP salida autorizada
        +-------------+--------------+-------------------+
        v                            v                   v
  Supabase (PostgreSQL,        api.resend.com      api.groq.com
  Auth, Storage, Edge)         correo saliente     chatbot Lumi
        |
        | pg_cron cada minuto
        v
  Edge Function process-email-queue --> Resend
```

Principios de arquitectura ya implementados en el código:

- La identidad canónica vive en `auth.users`; el perfil funcional en `public.profiles` con el mismo UUID.
- Todo acceso de cliente está sujeto a Row Level Security; la clave privilegiada `service_role` se usa únicamente en procesos de servidor.
- Las operaciones sensibles están encapsuladas en funciones `SECURITY DEFINER` que validan identidad, rol, pertenencia y estado de cuenta.
- Los archivos viven fuera de PostgreSQL; la base conserva metadatos y rutas.
- El middleware de la aplicación, en `apps/web/proxy.ts`, bloquea rutas protegidas, cierra la sesión de cuentas que no estén activas y redirige a cada rol al módulo que le corresponde.

### 3.5 Situación actual y destino

| Aspecto | Situación actual | Destino solicitado |
|---|---|---|
| Alojamiento de la aplicación | Vercel, proyecto `sync-ut`, Root Directory `apps/web` | Servidor institucional UTCJ |
| Dominio | `syncut.click`, dominio de desarrollo del equipo | `syncut.utcj.edu.mx` |
| Base de datos | Proyecto Supabase gestionado en la nube | Se mantiene en Escenario B o migra a la red UTCJ en Escenario A |
| Repositorio | GitHub personal `Cangregito/SyncUT` | Organización institucional o espejo controlado |
| Identidad | Correo y contraseña con confirmación por correo | Directorio institucional en fase 2 |

---

## 4. Escenarios de despliegue

### 4.1 Comparación

| Criterio | Escenario A: todo en la UTCJ | Escenario B: aplicación en la UTCJ, datos gestionados (recomendado) | Escenario C: permanecer en la nube actual |
|---|---|---|---|
| Aplicación Next.js | VM institucional | VM institucional | Vercel |
| PostgreSQL, Auth y Storage | Supabase autohospedado en la UTCJ | Supabase gestionado | Supabase gestionado |
| Residencia de los datos | Totalmente institucional | Datos en el proveedor | Datos en el proveedor |
| Esfuerzo de Sistemas | Alto: 3 a 4 servicios adicionales que operar | Medio: una VM y reglas de red | Bajo: solo DNS |
| Tiempo estimado de puesta en marcha | 3 a 5 semanas | 3 a 5 días hábiles | 1 día |
| Costo recurrente externo | Solo correo e inferencia | Plan de Supabase, correo e inferencia | Igual que B más el plan de Vercel |
| Riesgo operativo | Concentrado en la UTCJ, requiere DBA | Compartido | Dependencia total de terceros |
| Cumple "desplegar en servidores de la UTCJ" | Sí, completamente | Sí, en la capa de aplicación | No |

### 4.2 Recomendación y justificación

Se recomienda el **Escenario B** para la primera publicación institucional.

Motivos:

1. Cumple el objetivo de que la plataforma se sirva desde infraestructura de la UTCJ y bajo dominio institucional, que es el requerimiento explícito.
2. Evita que el Departamento de Sistemas asuma, en el mismo corte, la operación de PostgreSQL, un servicio de autenticación, un servicio de almacenamiento de objetos, un motor de funciones y una pasarela API, todos con requisitos propios de respaldo y actualización.
3. Las 58 migraciones están escritas y probadas contra la plataforma Supabase, incluidas extensiones `pg_cron`, `pg_net` y Vault, y políticas de Storage que dependen del esquema `storage`. Migrar a un PostgreSQL desnudo exige reescribir esa capa, no solo mover datos.
4. El Escenario A queda disponible como fase posterior sin cambiar el código de la aplicación: solo cambian las variables `NEXT_PUBLIC_SUPABASE_URL` y las claves. La sección 10.6 detalla lo que ese paso requeriría.

Si la normativa de protección de datos de la institución exige que las evidencias médicas residan en infraestructura propia, el Escenario A es obligatorio y debe planearse con el tiempo y los recursos indicados en 10.6.

---

## 5. Requerimientos de hardware

### 5.1 Servidores solicitados

| Parámetro | Producción | Staging (pruebas) | Autohospedaje de datos (solo Escenario A) |
|---|---|---|---|
| Tipo | Máquina virtual | Máquina virtual | Máquina virtual |
| vCPU | 4 | 2 | 8 |
| Memoria RAM | 8 GB | 4 GB | 16 GB |
| Disco de sistema | 100 GB SSD | 40 GB SSD | 100 GB SSD |
| Disco de datos | No aplica | No aplica | 250 GB SSD, ampliable |
| Interfaz de red | 1 Gbps | 1 Gbps | 1 Gbps |
| Dirección IP | Fija, con salida a Internet por HTTPS | Fija, acceso interno o VPN | Fija, solo red interna |
| Disponibilidad esperada | Lunes a domingo, 6:00 a 23:00 horas | Horario hábil | Igual que producción |
| Snapshot de virtualización | Semanal, retención de 4 semanas | Opcional | Diario |

### 5.2 Justificación del dimensionamiento

| Consumo | Medición o estimación | Origen |
|---|---|---|
| Salida de compilación de Next.js | 39 MB en el directorio `.next` | Medido en el repositorio |
| Memoria pico durante la compilación | 2.5 a 4 GB | Compilación de Next.js 16 con TypeScript sobre monorepo |
| Memoria en operación del proceso Node | 350 a 600 MB en estado estable | Proceso único de Next.js en modo producción |
| Repositorio con dependencias instaladas | Aproximadamente 500 MB | Medido en el repositorio |
| Usuarios concurrentes objetivo | 150 a 300 sesiones activas en hora pico | Estimación de matrícula atendida por tutorías |
| Peticiones por segundo objetivo | 40 a 60 en hora pico | Derivado del punto anterior |

Con 4 vCPU y 8 GB de RAM la VM de producción puede compilar en el propio servidor y atender la carga estimada con margen. Si el Departamento de Sistemas prefiere que la compilación ocurra en el flujo de integración continua y que al servidor solo llegue el artefacto ya construido, el requerimiento de producción puede reducirse a **2 vCPU y 4 GB de RAM**; en ese caso hay que habilitar el mecanismo descrito en 11.5.

### 5.3 Crecimiento del almacenamiento de evidencias

El bucket de evidencias vive en Supabase Storage, no en el disco de la VM. Se declara aquí para el dimensionamiento del respaldo institucional.

| Supuesto | Valor |
|---|---|
| Tamaño máximo por archivo | 10 MiB, límite aplicado en el bucket |
| Tamaño promedio observado por evidencia | 0.8 a 1.5 MB, predominan PDF escaneados y fotografías |
| Justificaciones estimadas por periodo | 1.5 por estudiante atendido |
| Crecimiento estimado con 2 500 estudiantes | 4 a 6 GB por cuatrimestre |
| Proyección a tres años | 40 a 55 GB, sin contar depuración por política de retención |

---

## 6. Requerimientos de software base

### 6.1 Sistema operativo y paquetes

| Componente | Versión mínima | Propósito | Origen de instalación |
|---|---|---|---|
| Ubuntu Server LTS | 24.04 | Sistema operativo base | Repositorio institucional o del proveedor |
| Node.js | 22.x LTS | Ejecución de la aplicación | NodeSource o binario oficial verificado |
| pnpm | 9.15.9 exacta | Gestión de dependencias | Corepack incluido en Node 22 |
| NGINX | 1.24 | Proxy inverso y terminación TLS | Repositorio de la distribución |
| systemd | Incluido | Supervisión y reinicio automático del servicio | Sistema operativo |
| Git | 2.43 | Obtención del código | Repositorio de la distribución |
| Certbot o cliente ACME | 2.x | Emisión y renovación de certificados | Solo si no hay certificado comodín institucional |
| OpenSSL | 3.x | Criptografía del sistema | Sistema operativo |
| chrony | 4.x | Sincronización horaria, crítica para citas y SLA | Sistema operativo |
| logrotate | 3.21 | Rotación de bitácoras | Sistema operativo |
| fail2ban | 1.0 | Mitigación de fuerza bruta contra SSH | Repositorio de la distribución |
| unattended-upgrades | Incluido | Parches de seguridad automáticos | Sistema operativo |
| ufw o nftables | Incluido | Cortafuegos local complementario al perimetral | Sistema operativo |
| Cliente de PostgreSQL | 17 | Diagnóstico y respaldos lógicos | Repositorio de PostgreSQL |
| Supabase CLI | 2.x | Aplicación de migraciones | Descarga bajo demanda mediante pnpm |

Componentes opcionales según la decisión de Sistemas:

| Componente | Cuándo se requiere |
|---|---|
| Docker Engine 27 y Compose v2 | Si se prefiere empaquetar la aplicación en contenedor o si se adopta el Escenario A |
| PM2 5.x | Alternativa a systemd si el área ya estandariza PM2 |
| Deno 2.x | Solo si las Edge Functions se ejecutan dentro de la red institucional |
| Agente de monitoreo institucional (Zabbix, Nagios, Prometheus node_exporter) | Si existe plataforma de monitoreo, ver sección 16 |

### 6.2 Configuración del sistema operativo

| Parámetro | Valor solicitado |
|---|---|
| Zona horaria | `America/Ciudad_Juarez` |
| Configuración regional | `es_MX.UTF-8`, con `en_US.UTF-8` disponible |
| Usuario de servicio | `syncut`, sin shell interactivo, sin privilegios de sudo |
| Directorio de la aplicación | `/opt/syncut` |
| Directorio de bitácoras | `/var/log/syncut` |
| Límite de descriptores de archivo | `nofile` 65535 para el usuario de servicio |
| Swap | 2 GB, para absorber picos de compilación |
| Actualizaciones automáticas | Solo parches de seguridad, con reinicio programado en ventana |

---

## 7. DNS y nombres de dominio

### 7.1 Registros solicitados

| Nombre | Tipo | Valor | Entorno | TTL | Prioridad |
|---|---|---|---|---|---|
| `syncut.utcj.edu.mx` | A | Dirección IP pública de la VM de producción | Producción | 300 durante el corte, 3600 después | Indispensable |
| `syncut-staging.utcj.edu.mx` | A | Dirección IP de la VM de staging | Pruebas | 3600 | Indispensable |
| `www.syncut.utcj.edu.mx` | CNAME | `syncut.utcj.edu.mx` | Producción | 3600 | Deseable |
| `syncut.utcj.edu.mx` | CAA | Autoridad certificadora autorizada por la institución | Producción | 3600 | Deseable |
| `syncut.utcj.edu.mx` | AAAA | Dirección IPv6, si la institución la publica | Producción | 3600 | Opcional |

### 7.2 Registros adicionales para correo saliente

Se requieren únicamente si el Departamento de Sistemas autoriza que las notificaciones se envíen desde un remitente `@utcj.edu.mx`. Sin ellos, los correos se entregan con baja reputación o se rechazan.

| Nombre | Tipo | Propósito |
|---|---|---|
| Dominio remitente acordado | TXT (SPF) | Incluir el proveedor de envío autorizado en la política SPF vigente |
| Selector DKIM proporcionado por el proveedor | CNAME o TXT | Firma criptográfica de los mensajes |
| `_dmarc` del dominio remitente | TXT | Política DMARC, se sugiere iniciar en `p=none` y endurecer |

Alternativa preferida por varias instituciones: usar un relevo SMTP interno en lugar de un proveedor externo. Ver la sección 13.4.

### 7.3 Nombres internos

Solo aplican en el Escenario A:

| Nombre | Tipo | Uso |
|---|---|---|
| `db-syncut.interno.utcj.edu.mx` | A | PostgreSQL, resolución exclusivamente interna |
| `api-syncut.interno.utcj.edu.mx` | A | Pasarela de la plataforma de datos autohospedada |

### 7.4 Certificado TLS

| Requerimiento | Especificación |
|---|---|
| Alcance | `syncut.utcj.edu.mx` y `syncut-staging.utcj.edu.mx`, o comodín `*.utcj.edu.mx` |
| Tipo de clave | RSA 2048 o ECDSA P-256 |
| Protocolos habilitados | TLS 1.2 y TLS 1.3 exclusivamente |
| Renovación | Automática; si es certificado institucional, con aviso 30 días antes del vencimiento |
| Mecanismo si se usa ACME | Desafío HTTP-01 por el puerto 80, o DNS-01 si el puerto 80 no puede exponerse |
| Cadena completa | Certificado de servidor más intermedios, en un solo archivo para NGINX |
| Grapado OCSP | Habilitado |

El equipo solicita que se indique cuál de los dos mecanismos se usará, porque de ello depende si el puerto 80 debe quedar abierto al exterior (sección 8).

---

## 8. Puertos requeridos

### 8.1 Tráfico entrante al servidor de aplicación

| Puerto | Protocolo | Origen autorizado | Servicio | Justificación |
|---|---|---|---|---|
| 443 | TCP | Internet y red institucional | HTTPS, NGINX | Acceso de estudiantes, docentes, tutores y administradores |
| 80 | TCP | Internet | HTTP, NGINX | Redirección permanente a 443 y desafío ACME HTTP-01. Puede cerrarse si se usa certificado institucional o DNS-01 |
| 22 | TCP | Solo red de administración de Sistemas o VPN | SSH | Administración y despliegue. No debe exponerse a Internet |

### 8.2 Tráfico interno del servidor

| Puerto | Protocolo | Enlace | Servicio | Nota |
|---|---|---|---|---|
| 3000 | TCP | `127.0.0.1` exclusivamente | Next.js en modo producción | No debe ser accesible desde la red; NGINX es el único cliente |
| 9100 | TCP | Red de monitoreo institucional | Exportador de métricas, opcional | Solo si Sistemas integra la VM a su plataforma de monitoreo |

### 8.3 Tráfico saliente del servidor

| Puerto | Protocolo | Destino | Servicio | Frecuencia |
|---|---|---|---|---|
| 443 | TCP | Supabase | Base de datos, autenticación, almacenamiento | Continua, en cada petición de usuario |
| 443 | TCP | `api.groq.com` | Inferencia del chatbot Lumi | Bajo demanda del usuario |
| 443 | TCP | `api.resend.com` | Correo transaccional, si no se usa relevo institucional | Bajo demanda |
| 443 | TCP | `github.com` y `codeload.github.com` | Obtención de código en el despliegue | Solo durante despliegues |
| 443 | TCP | `registry.npmjs.org` y espejos | Instalación de dependencias | Solo durante despliegues |
| 443 | TCP | `fonts.googleapis.com` | Tipografía obtenida durante la compilación | Solo durante la compilación |
| 80 y 443 | TCP | Repositorios de Ubuntu | Parches del sistema operativo | Diaria |
| 443 | TCP | Autoridad certificadora ACME | Renovación de certificado | Cada 60 días, si aplica |
| 53 | UDP y TCP | Resolutores DNS institucionales | Resolución de nombres | Continua |
| 123 | UDP | Servidor NTP institucional | Sincronización horaria | Continua |
| 587 o 25 | TCP | Relevo SMTP institucional | Correo saliente, solo si se adopta la alternativa de 13.4 | Bajo demanda |

### 8.4 Puertos que NO deben abrirse

| Puerto | Motivo |
|---|---|
| 5432, 6543 | PostgreSQL solo se alcanza por HTTPS a través de Supabase en el Escenario B; en el Escenario A queda restringido a la red interna |
| 54321, 54322, 54323, 54324 | Corresponden a la pila local de desarrollo (API, base de datos, Studio y buzón de pruebas). Nunca deben existir en producción |
| 3000 expuesto | La aplicación no debe atenderse sin el proxy inverso que aplica TLS y cabeceras de seguridad |

### 8.5 Puertos requeridos en el equipo del usuario final

El navegador del usuario necesita salida por 443 hacia el dominio institucional, hacia el proyecto Supabase (autenticación y descarga de evidencias mediante URL firmada) y hacia `fonts.googleapis.com` con `fonts.gstatic.com`, de donde se obtiene la tipografía de iconos de la interfaz. Si la red de laboratorios bloquea estos dos últimos dominios, la interfaz se muestra sin iconos; conviene autorizarlos en el proxy de navegación institucional.

---

## 9. Reglas de firewall

### 9.1 Reglas de entrada

| # | Origen | Destino | Puerto | Acción | Comentario |
|---|---|---|---|---|---|
| E1 | `0.0.0.0/0` | IP de producción | 443/TCP | Permitir | Servicio público |
| E2 | `0.0.0.0/0` | IP de producción | 80/TCP | Permitir | Solo redirección y ACME; eliminar si se usa DNS-01 |
| E3 | Segmento de administración de Sistemas o VPN | IP de producción y staging | 22/TCP | Permitir | Administración |
| E4 | Red institucional | IP de staging | 443/TCP | Permitir | Pruebas internas; no publicar a Internet |
| E5 | Cualquiera | Cualquier otro puerto | Todos | Denegar | Política de denegación por omisión |

### 9.2 Reglas de salida

| # | Origen | Destino | Puerto | Acción |
|---|---|---|---|---|
| S1 | VM de la aplicación | Lista blanca de la sección 9.3 | 443/TCP | Permitir |
| S2 | VM de la aplicación | Repositorios del sistema operativo | 80 y 443/TCP | Permitir |
| S3 | VM de la aplicación | DNS institucional | 53/UDP y TCP | Permitir |
| S4 | VM de la aplicación | NTP institucional | 123/UDP | Permitir |
| S5 | VM de la aplicación | Relevo SMTP institucional, si aplica | 587/TCP | Permitir |
| S6 | VM de la aplicación | Cualquier otro destino | Todos | Denegar y registrar |

### 9.3 Lista blanca de dominios de salida

| Dominio | Puerto | Servicio | Indispensable |
|---|---|---|---|
| `*.supabase.co` | 443 | Base de datos, autenticación, almacenamiento y funciones | Sí, en operación |
| `*.supabase.com` | 443 | Panel de administración y CLI | Sí, en despliegues |
| `api.groq.com` | 443 | Inferencia del chatbot | Sí, si el módulo permanece activo |
| `api.resend.com` | 443 | Correo transaccional | Sí, salvo que se use SMTP institucional |
| `github.com`, `codeload.github.com`, `objects.githubusercontent.com` | 443 | Código fuente | Sí, en despliegues |
| `registry.npmjs.org` | 443 | Dependencias | Sí, en despliegues |
| `fonts.googleapis.com`, `fonts.gstatic.com` | 443 | Tipografías | Sí, en la compilación; recomendable también para navegadores |
| `archive.ubuntu.com`, `security.ubuntu.com` o espejo institucional | 80 y 443 | Parches | Sí |
| `acme-v02.api.letsencrypt.org` | 443 | Renovación de certificado | Solo si se usa ACME |

::: aviso Inspección TLS en el perímetro
Si la política institucional exige inspección TLS, debe instalarse la autoridad certificadora interna en el almacén de confianza del sistema operativo **y en el de Node.js**. De lo contrario fallan todas las llamadas a Supabase, Groq y Resend con error de verificación de certificado, y la plataforma no arranca. Este punto debe confirmarse antes de iniciar la instalación.
:::

### 9.4 Protección perimetral adicional solicitada

| Control | Solicitud |
|---|---|
| WAF o protección ante denegación de servicio | Aplicar el perfil estándar de la institución para aplicaciones web públicas |
| Límite de tasa | 100 peticiones por minuto por dirección IP hacia `/login` y `/signup`, para contener credenciales por fuerza bruta |
| Geobloqueo | Opcional. Si la institución lo aplica, permitir al menos México y evaluar el impacto en estudiantes en estadía o intercambio |
| Registro de conexiones denegadas | Habilitado, con retención acorde a la política institucional |

---

## 10. Requerimientos de Supabase

### 10.1 Proyecto y plan

| Concepto | Requerimiento |
|---|---|
| Titularidad del proyecto | Debe migrarse a una organización institucional con al menos dos administradores de la UTCJ. Hoy el proyecto pertenece a una cuenta del equipo de desarrollo |
| Plan mínimo | Pro. La justificación está en 10.5: el plan gratuito no ofrece respaldos diarios, ni recuperación a un punto en el tiempo, ni SSO |
| Región | La más cercana disponible, con confirmación escrita de la región de residencia de los datos |
| Autenticación multifactor de la consola | Obligatoria para todas las cuentas administradoras |
| Registro de auditoría de la organización | Habilitado |

### 10.2 Configuración funcional requerida

| Parámetro | Valor para producción institucional | Estado actual en el repositorio |
|---|---|---|
| `site_url` | `https://syncut.utcj.edu.mx` | `https://syncut.click` |
| URLs de redirección adicionales | `https://syncut.utcj.edu.mx/auth/callback` y sus variantes con `?next=/dashboard` y `?next=/reset-password` | Apuntan al dominio actual |
| Registro de cuentas | Habilitado, restringido al dominio institucional; ver 12.4 | Habilitado |
| Confirmación por correo | Habilitada | Habilitada |
| Longitud mínima de contraseña | 8 caracteres, se recomienda elevar a 12 y activar verificación contra contraseñas filtradas | 8 |
| MFA TOTP | Habilitado, hasta 10 factores | Habilitado |
| Longitud del código de un solo uso | 8 | 8 |
| Frecuencia máxima de envío de correos | 1 por minuto | 1 minuto |
| Storage | Habilitado | Habilitado |

### 10.3 Extensiones y objetos de base de datos

| Objeto | Propósito | Requerimiento |
|---|---|---|
| `pg_cron` | Ejecuta el procesador de la cola de correo cada minuto | Debe quedar habilitada |
| `pg_net` | Realiza la llamada HTTP desde la base de datos a la función | Debe quedar habilitada |
| Vault | Custodia el token `email_queue_trigger_token` que autentica esa llamada | Debe quedar configurado con el mismo valor que la variable de la función |
| Bucket `evidencias_justificaciones` | Evidencias de justificantes | Privado, límite de 10 MiB por archivo, tipos permitidos PDF, JPEG y PNG |
| Edge Function `process-email-queue` | Toma lotes de la cola y envía por Resend | Debe desplegarse con sus variables de entorno |

::: critico Reprogramación obligatoria de la tarea de correo
La URL de destino de la tarea programada está escrita dentro de la migración `20260706000005_schedule_email_queue_processor.sql` y apunta al proyecto actual. **Al cambiar de proyecto Supabase debe reprogramarse la tarea con la nueva URL.** De lo contrario el correo deja de enviarse de forma silenciosa: no hay error visible, la cola simplemente se acumula. Verificación en el punto 22 de la lista de la sección 22.3.
:::

### 10.4 Migraciones

| Concepto | Valor |
|---|---|
| Total de migraciones versionadas | 58 |
| Orden de aplicación | Estrictamente por nombre cronológico de archivo |
| Comando | `pnpm dlx supabase@latest db push` tras revisar `supabase migration list` |
| Regla | No se editan migraciones ya aplicadas; toda corrección es una migración nueva |
| Migraciones de datos de demostración | `20260706000001_seed_role_workflow_demo.sql` y `20260706000002_seed_utcj_chatbot_faq.sql` deben revisarse antes de producción: la primera crea cuentas de demostración que no deben existir en el entorno institucional |

### 10.5 Respaldo del lado de Supabase

| Control | Plan gratuito | Plan Pro | Requerimiento institucional |
|---|---|---|---|
| Respaldo diario automático | No | Sí, retención de 7 días | Indispensable |
| Recuperación a un punto en el tiempo | No | Complemento contratable | Recomendado para datos académicos |
| Registro de auditoría de la organización | Limitado | Sí | Indispensable |
| Inicio de sesión único en la consola | No | Sí en planes superiores | Deseable |

Independientemente del plan, la sección 15 solicita una exportación cifrada periódica hacia el respaldo institucional, para que la UTCJ no dependa de un solo proveedor.

### 10.6 Qué implicaría el Escenario A

Para autohospedar la plataforma de datos dentro de la red institucional se requiere, además de la VM descrita en 5.1:

| Servicio | Componente | Puerto interno |
|---|---|---|
| Base de datos | PostgreSQL 15 o 17 con `pgcrypto`, `pgjwt`, `pg_cron` y `pg_net` | 5432 |
| Pasarela API | Kong y PostgREST | 8000 |
| Autenticación | GoTrue | 9999 |
| Almacenamiento | Storage API más almacenamiento de objetos compatible con S3 | 5000 |
| Tiempo real | Realtime | 4000 |
| Funciones | Runtime de Deno | 9000 |
| Consola | Supabase Studio, restringida a la red de administración | 3001 |

Trabajo adicional necesario: definir el respaldo y la replicación de PostgreSQL, operar el almacenamiento de objetos, gestionar la rotación de llaves JWT, mantener las imágenes actualizadas y contar con un responsable de base de datos. Estimación del equipo: 3 a 5 semanas de trabajo conjunto. No se recomienda para la primera publicación.

---

## 11. Requerimientos de GitHub e integración continua

### 11.1 Repositorio

| Concepto | Situación actual | Requerimiento |
|---|---|---|
| Ubicación | `https://github.com/Cangregito/SyncUT` | Transferir a una organización institucional de la UTCJ, o mantener un espejo institucional con sincronización automática |
| Visibilidad | Privado | Privado |
| Administradores | Cuenta personal del Project Lead | Al menos dos cuentas institucionales con rol de administrador |
| Ramas existentes | `main`, `develop` y seis ramas `feature/squad-*` | Se conservan; `main` es la rama de producción |

### 11.2 Protección de ramas solicitada

| Regla | `main` | `develop` |
|---|---|---|
| Revisión aprobatoria obligatoria | 1 aprobación como mínimo | 1 aprobación como mínimo |
| Verificaciones de estado obligatorias | `quality-gate` | `quality-gate` |
| Prohibir escritura forzada | Sí | Sí |
| Prohibir eliminación de la rama | Sí | Sí |
| Historial lineal | Sí | Sí |
| Firma de commits | Deseable | Opcional |

### 11.3 Flujo de integración continua existente

El archivo `.github/workflows/ci.yml` ejecuta, en cada solicitud de incorporación hacia `develop` o `main`, la puerta de calidad `quality-gate` sobre Ubuntu con Node 22 y pnpm 9.15.9:

1. Obtención del código.
2. Instalación con `pnpm install --frozen-lockfile`.
3. Validación de estilo con ESLint.
4. Validación de tipos con TypeScript.
5. Pruebas unitarias con Vitest.
6. Compilación completa del proyecto.

No existe todavía un flujo de despliegue automático hacia el servidor institucional. La sección 11.5 propone las tres formas de resolverlo, para que Sistemas elija.

### 11.4 Secretos del repositorio

Ningún secreto se versiona en el repositorio. Los que el flujo de despliegue necesitará, una vez definido, son:

| Secreto | Propósito | Quién lo genera |
|---|---|---|
| `DEPLOY_SSH_KEY` | Clave privada del despliegue hacia la VM | Departamento de Sistemas |
| `DEPLOY_HOST` y `DEPLOY_USER` | Destino del despliegue | Departamento de Sistemas |
| `SUPABASE_ACCESS_TOKEN` | Aplicación de migraciones desde el flujo | Administrador institucional de Supabase |
| `SUPABASE_DB_PASSWORD` | Conexión para migraciones | Administrador institucional de Supabase |

### 11.5 Opciones de despliegue, a decidir por Sistemas

| Opción | Cómo funciona | Requisito de red | Recomendación |
|---|---|---|---|
| 1. Extracción desde el servidor | Un operador ejecuta `git pull`, instala, compila y reinicia el servicio | Salida HTTPS a GitHub y al registro de paquetes | Adecuada si la salida está permitida. Es la más simple |
| 2. Ejecutor autohospedado | Un ejecutor de GitHub Actions dentro de la red institucional recibe el trabajo y despliega localmente | Solo salida HTTPS a GitHub, sin entrada | Recomendada si Sistemas quiere automatización sin abrir puertos de entrada |
| 3. Artefacto firmado | La compilación ocurre en el flujo de integración y el paquete se transfiere por el canal que autorice Sistemas | Mínima. La VM puede quedar sin salida a Internet salvo hacia Supabase | Recomendada si la política prohíbe que los servidores accedan a Internet |

---

## 12. Integración con el directorio institucional (LDAP / SSO)

### 12.1 Estado actual, declarado con transparencia

::: nota Estado real de la integración
**SyncUT no está integrado hoy con el directorio institucional.** La autenticación se realiza con correo y contraseña gestionados por Supabase Auth, con confirmación por correo y segundo factor TOTP disponible. El código valida el formato del correo institucional de estudiante mediante la expresión `al` seguida de ocho dígitos y `@utcj.edu.mx`, pero esa validación es de formato, no una verificación contra el directorio.
:::

Esta sección especifica lo que el equipo necesita recibir del Departamento de Sistemas para realizar la integración, y lo que se propone como plan por fases.

### 12.2 Consideración técnica determinante

Supabase Auth **no ofrece conexión directa a LDAP**. Las rutas técnicamente viables, en orden de preferencia, son:

| Ruta | Mecanismo | Viabilidad | Esfuerzo estimado |
|---|---|---|---|
| A. SAML 2.0 | La UTCJ actúa como proveedor de identidad; Supabase Auth lo consume de forma nativa. Requiere plan de pago | Alta, es la vía estándar | 1 a 2 semanas |
| B. OIDC / OAuth 2.0 | Si la institución usa Microsoft Entra ID o Google Workspace, se configura como proveedor | Alta, la más simple si existe el tenant | 3 a 5 días |
| C. Puente LDAP | Servicio intermedio que valida credenciales contra LDAPS y emite la sesión | Media. Implica que las contraseñas institucionales atraviesen un componente adicional; requiere revisión de seguridad | 3 a 4 semanas |
| D. Aprovisionamiento por lotes | Sin inicio de sesión único: sincronización periódica de altas, bajas y roles desde el directorio, conservando la contraseña de la plataforma | Alta | 1 semana |

El equipo recomienda la ruta B si existe Entra ID o Google Workspace institucional, la ruta A si el proveedor de identidad es ADFS o similar, y la ruta D como medida puente inmediata.

### 12.3 Información que se solicita al Departamento de Sistemas

Sin estos datos la integración no puede planearse. Se solicita responder cada campo:

| # | Dato requerido | Respuesta de Sistemas |
|---|---|---|
| 1 | Tipo de directorio: Active Directory, OpenLDAP u otro, y versión | |
| 2 | ¿Existe un proveedor de identidad SAML 2.0 u OIDC? ¿Cuál? | |
| 3 | Nombres de host de los controladores de dominio o servidores LDAP | |
| 4 | Puerto y cifrado: 636 LDAPS o 389 con STARTTLS | |
| 5 | Certificado de la autoridad certificadora interna, para confiar en la conexión | |
| 6 | DN base de búsqueda para estudiantes | |
| 7 | DN base de búsqueda para personal docente y administrativo | |
| 8 | Filtro de búsqueda aprobado, por ejemplo por `sAMAccountName` o `userPrincipalName` | |
| 9 | Atributos disponibles: correo, nombre, apellidos, matrícula, número de empleado, grupos | |
| 10 | Grupos del directorio que corresponden a cada rol de SyncUT | |
| 11 | Cuenta de servicio de solo lectura, con su DN, y canal seguro para entregar la contraseña | |
| 12 | Política de contraseñas y de bloqueo de cuentas vigente | |
| 13 | Procedimiento y periodicidad de bajas, para desactivar cuentas en SyncUT | |
| 14 | Dos o tres cuentas de prueba en el directorio, con perfiles distintos | |
| 15 | ¿Existe VPN o segmento específico desde el cual se permite consultar el directorio? | |

### 12.4 Mapeo de roles propuesto

| Grupo o atributo del directorio | Rol en SyncUT | Alcance |
|---|---|---|
| Grupo de estudiantes activos, o correo con formato `alXXXXXXXX@utcj.edu.mx` | `student` | Solicita citas, justificaciones e incidencias |
| Grupo de personal docente | `teacher` | Recibe justificantes entregados y notificaciones |
| Grupo de tutores designados | `tutor` | Gestiona tutorías, resuelve justificaciones y asigna incidencias |
| Grupo de administración de la plataforma | `admin` | Gobierno de cuentas, auditoría y salud de la plataforma |

Regla de seguridad que se mantendrá en cualquier ruta: el rol nunca se toma de los metadatos que envía el cliente. La asignación ocurre exclusivamente mediante la función `public.set_user_role`, con registro en la bitácora de auditoría.

### 12.5 Plan por fases propuesto

| Fase | Alcance | Prerrequisito |
|---|---|---|
| 1. Publicación inicial | Correo y contraseña, restringido al dominio `@utcj.edu.mx`, con confirmación y MFA disponible | Ninguno, ya implementado |
| 2. Aprovisionamiento | Alta, baja y asignación de roles sincronizadas desde el directorio | Respuestas 1, 6 a 11 y 13 de la tabla 12.3 |
| 3. Inicio de sesión único | El usuario entra con su cuenta institucional | Respuestas 2 a 5, cuentas de prueba y plan de Supabase compatible |

---

## 13. Requerimientos de seguridad

### 13.1 Seguridad de la capa de transporte y del proxy

| Control | Especificación solicitada |
|---|---|
| Protocolos | TLS 1.2 y 1.3 exclusivamente; SSL 3.0, TLS 1.0 y 1.1 deshabilitados |
| Suites de cifrado | Perfil moderno o intermedio de Mozilla, sin cifrados con RC4, 3DES o exportación |
| Redirección | 80 a 443 con respuesta 301 |
| HSTS | `max-age=31536000; includeSubDomains`, activar `preload` solo con autorización del área |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` o `frame-ancestors` | `DENY`, la aplicación no se embebe en marcos |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| Política de seguridad de contenido | Debe permitir `connect-src` hacia el proyecto Supabase y `font-src` y `style-src` hacia Google Fonts. Se entrega la cadena exacta al momento de la instalación |
| `client_max_body_size` | 12 MB. Valor inferior rompe la carga de evidencias, que admite hasta 10 MB |
| Ocultar versión del servidor | `server_tokens off` |
| Tiempos de espera | `proxy_read_timeout` 60 segundos, suficiente para la respuesta del chatbot |

::: aviso Dos valores que no son negociables
La aplicación no define hoy cabeceras de seguridad por sí misma: **se solicita que NGINX las aplique**; el equipo entrega el fragmento de configuración probado en la sección 17.8. Y `client_max_body_size` debe quedar en **12 MB**: con un valor menor se rompe la carga de evidencias, porque el formulario acepta archivos de hasta 10 MB.
:::

### 13.2 Seguridad del sistema operativo

| Control | Requerimiento |
|---|---|
| Acceso SSH | Solo con llave pública. Autenticación por contraseña e inicio de sesión de `root` deshabilitados |
| Origen del acceso SSH | Restringido por firewall a la red de administración o a la VPN |
| Usuario de la aplicación | `syncut`, sin shell, sin sudo, propietario exclusivo de `/opt/syncut` |
| Archivo de variables de entorno | Permisos `0600`, propiedad del usuario de servicio, fuera del árbol de Git |
| Parches | `unattended-upgrades` activo para actualizaciones de seguridad |
| Detección de fuerza bruta | `fail2ban` sobre SSH y, si es posible, sobre el registro de NGINX |
| Antivirus o EDR | Según la política institucional para servidores Linux |
| Inventario y cumplimiento | La VM debe quedar registrada en el inventario del Departamento de Sistemas |

### 13.3 Seguridad de la aplicación y de los datos

Controles ya implementados y verificables en el código:

| Control | Implementación |
|---|---|
| Autorización por fila | Row Level Security habilitado en las tablas expuestas, con políticas por rol |
| Bitácora inmutable | La tabla `audit_logs` rechaza actualización y borrado mediante disparador, además de revocar privilegios |
| Protección contra escalamiento de privilegios | El rol no puede tomarse de los metadatos del usuario; solo `set_user_role` lo modifica |
| Protección del último administrador | No es posible degradar ni suspender a la última cuenta administradora activa |
| Estado de cuenta | Las cuentas suspendidas o dadas de baja se rechazan en el middleware y en los ayudantes de base de datos |
| Evidencias privadas | Bucket no público; el primer segmento de la ruta debe ser el UUID del estudiante; el acceso se entrega con URL firmada de vigencia corta |
| Registro de eventos de autenticación | Migración `20260712000027_log_authentication_events.sql` |
| Separación de secretos | Las claves privilegiadas nunca llevan el prefijo público y no se usan en el navegador |

Condiciones que el equipo de desarrollo se compromete a cerrar antes de la publicación institucional, declaradas aquí porque afectan la aceptación:

| # | Condición | Responsable | Estado |
|---|---|---|---|
| 1 | Retirar o deshabilitar el acceso de demostración y rotar las credenciales de las cuentas de prueba | Squad 2 | Pendiente |
| 2 | Aplicar y verificar las tres migraciones pendientes de septiembre relativas a emisión de notificaciones, alcance de las funciones de citas y respuesta del estudiante | Squad 2, 3 y 4 | Pendiente |
| 3 | Regenerar los tipos de base de datos y eliminar las conversiones forzadas | Staff | Pendiente |
| 4 | Revisar que las migraciones de datos de demostración no se apliquen en producción | Staff | Pendiente |
| 5 | Ejecutar la batería de pruebas de autorización por rol contra el entorno institucional | QA | Pendiente |

### 13.4 Correo saliente: decisión solicitada

| Opción | Descripción | Ventaja | Requerimiento |
|---|---|---|---|
| 1. Proveedor externo (situación actual) | La función de la base de datos envía por la API de Resend | Ya implementado y en operación | Salida a `api.resend.com`, dominio remitente verificado, registros SPF, DKIM y DMARC |
| 2. Relevo SMTP institucional | Se configura el SMTP de la UTCJ como proveedor de correo | Los mensajes salen con el dominio institucional y sin proveedor externo | Servidor, puerto 587 con STARTTLS, cuenta de envío, límite de mensajes por hora y autorización del remitente |

Si Sistemas elige la opción 2, el equipo adaptará el envío. Se solicita conocer el límite de mensajes por hora del relevo: la cola procesa lotes cada minuto y en horas pico puede generar decenas de avisos.

### 13.5 Protección de datos personales

| Aspecto | Consideración |
|---|---|
| Naturaleza de los datos | La plataforma almacena datos personales de estudiantes y, en las evidencias de justificación médica, **datos personales sensibles** |
| Marco aplicable | Legislación mexicana en materia de protección de datos personales en posesión de sujetos obligados y el aviso de privacidad institucional |
| Aviso de privacidad | Debe publicarse dentro de la plataforma y enlazarse desde el registro. Se solicita a Dirección de Carrera el texto institucional vigente |
| Cifrado en tránsito | TLS 1.2 o superior en todo el trayecto |
| Cifrado en reposo | Provisto por la plataforma de datos; debe confirmarse por escrito con el proveedor |
| Acceso mínimo necesario | Aplicado por Row Level Security y por rol |
| Retención | Se solicita al área normativa definir el plazo de conservación de evidencias médicas, conversaciones del chatbot, incidencias y bitácoras |
| Derechos de los titulares | Debe definirse el procedimiento de atención y quién lo opera |

---

## 14. Ambientes y variables de configuración

### 14.1 Ambientes

| Ambiente | URL | Rama | Base de datos | Acceso | Datos |
|---|---|---|---|---|---|
| Desarrollo | `http://localhost:3000` | `feature/*` | Supabase local en contenedores | Equipo de desarrollo | Ficticios |
| Pruebas (staging) | `https://syncut-staging.utcj.edu.mx` | `develop` | Proyecto Supabase de pruebas, separado | Red institucional o VPN | Ficticios o anonimizados |
| Producción | `https://syncut.utcj.edu.mx` | `main` | Proyecto Supabase de producción | Público | Reales |

Regla: los tres ambientes usan proyectos de base de datos distintos. Nunca se apunta staging a la base de producción.

### 14.2 Variables de entorno

No se incluye ningún valor en este documento. Los secretos se entregan por el canal que indique el Departamento de Sistemas y se cargan en un archivo con permisos `0600` en el servidor.

| Variable | Ámbito | ¿Secreta? | Quién la provee | Propósito |
|---|---|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Cliente y servidor | No | Administrador de Supabase | Dirección del proyecto de datos |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Cliente y servidor | No, es pública por diseño | Administrador de Supabase | Clave anónima sujeta a RLS |
| `SUPABASE_SERVICE_ROLE_KEY` | Solo servidor | Sí, crítica | Administrador de Supabase | Operaciones administrativas del servidor |
| `NEXT_PUBLIC_APP_URL` | Cliente y servidor | No | Sistemas | Debe ser `https://syncut.utcj.edu.mx` |
| `RESEND_API_KEY` | Solo servidor y función | Sí | Squad 4 o Sistemas | Envío de correo, si se usa el proveedor externo |
| `EMAIL_FROM` | Solo servidor y función | No | Sistemas | Remitente institucional autorizado |
| `EMAIL_QUEUE_TRIGGER_TOKEN` | Función y Vault | Sí | Squad 4 | Autentica la llamada de la tarea programada |
| `EMAIL_BATCH_SIZE` | Función | No | Squad 4 | Tamaño del lote de correos, 10 por omisión |
| `GROQ_API_KEY` | Solo servidor | Sí | Squad 6 | Inferencia del chatbot |
| `GROQ_MODEL` | Solo servidor | No | Squad 6 | Modelo utilizado |
| `NODE_ENV` | Servidor | No | Sistemas | Debe ser `production` |
| `PORT` | Servidor | No | Sistemas | 3000, enlazado a la interfaz local |

::: critico Manejo de secretos
Ninguna variable con prefijo público puede contener un secreto. Los secretos no se registran en bitácoras ni se versionan en el repositorio, y se rotan ante cambio de personal o sospecha de incidente. Las tres claves críticas son `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY` y `EMAIL_QUEUE_TRIGGER_TOKEN`.
:::

---

## 15. Respaldos y recuperación

### 15.1 Objetivos acordados

| Objetivo | Valor propuesto | Nota |
|---|---|---|
| RPO, pérdida máxima de datos tolerable | 24 horas, deseable 1 hora con recuperación a un punto en el tiempo | A validar con la Dirección de Carrera |
| RTO, tiempo máximo de restablecimiento | 4 horas | En horario hábil |
| Prueba de restauración | Semestral, con evidencia documentada | Responsabilidad conjunta |

### 15.2 Matriz de respaldo

| Activo | Método | Frecuencia | Retención | Responsable | Destino |
|---|---|---|---|---|---|
| Base de datos PostgreSQL | Respaldo automático del proveedor | Diaria | 7 días en el plan Pro | Proveedor y administrador de Supabase | Nube del proveedor |
| Base de datos PostgreSQL | Exportación lógica cifrada con `pg_dump` | Semanal, y antes de cada despliegue mayor | 6 meses | Sistemas | Respaldo institucional |
| Evidencias de justificaciones | Exportación del bucket | Semanal | 12 meses o lo que fije la política de retención | Sistemas | Respaldo institucional cifrado |
| Código fuente | Repositorio Git con etiquetas de versión | En cada publicación | Permanente | Staff | GitHub y espejo institucional |
| Configuración del servidor | Copia de NGINX, unidades de systemd y archivo de entorno sin secretos en claro | En cada cambio | 12 meses | Sistemas | Gestor de configuración institucional |
| Secretos | Custodia cifrada en el gestor institucional | En cada rotación | Vigente más una versión anterior | Sistemas | Bóveda institucional |
| Máquina virtual completa | Snapshot de la plataforma de virtualización | Semanal, y antes de cada cambio mayor | 4 semanas | Sistemas | Plataforma de virtualización |

### 15.3 Procedimiento de recuperación

1. Declarar el incidente y registrar la hora de inicio, con aviso a Dirección de Carrera.
2. Restaurar la base de datos en un proyecto o instancia **aislada**, nunca directamente sobre producción.
3. Cargar los secretos correspondientes al entorno restaurado.
4. Validar el conteo de registros de las tablas críticas, la integridad referencial y que Row Level Security siga habilitada.
5. Probar el acceso con una cuenta de cada rol y verificar que cada una vea únicamente lo que le corresponde.
6. Restaurar las evidencias del bucket y comprobar que las rutas coincidan con los metadatos de la base.
7. Reprogramar la tarea de correo si cambió la URL del proyecto.
8. Redirigir el tráfico solo tras la aprobación explícita del responsable del proceso académico.
9. Documentar causa, impacto, línea de tiempo y acciones preventivas.

### 15.4 Consulta de verificación tras restaurar

```sql
-- Tablas publicas con RLS activo
select c.relname as tabla, c.relrowsecurity as rls_habilitado
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r'
order by c.relname;

-- Migraciones aplicadas: deben ser 58
select count(*) from supabase_migrations.schema_migrations;

-- Salud de la cola de correo
select status, count(*) as total, min(created_at) as mas_antiguo
from public.email_queue group by status order by status;

-- Evidencias sin metadato asociado
select o.name
from storage.objects o
left join public.justification_files f on f.file_path = o.name
where o.bucket_id = 'evidencias_justificaciones' and f.id is null;
```

---

## 16. Monitoreo, bitácoras y alertas

### 16.1 Bitácoras a conservar

| Origen | Ubicación | Retención propuesta |
|---|---|---|
| Acceso de NGINX | `/var/log/nginx/syncut-access.log` | 90 días |
| Errores de NGINX | `/var/log/nginx/syncut-error.log` | 90 días |
| Servicio de la aplicación | `journalctl -u syncut` | 30 días |
| Autenticación del sistema operativo | `/var/log/auth.log` | 180 días |
| Eventos de autenticación de la plataforma | Tabla de auditoría en PostgreSQL | Según política institucional |
| Bitácora administrativa | `public.audit_logs`, inmutable | Permanente, salvo política contraria |

Se solicita rotación con `logrotate` y, si existe plataforma de recolección centralizada, el envío de estas bitácoras a ella.

### 16.2 Alertas solicitadas

| Condición | Umbral | Destinatario |
|---|---|---|
| Servicio de la aplicación caído | Falla la comprobación durante 2 minutos | Sistemas y Staff |
| Uso de disco | Superior al 80 por ciento | Sistemas |
| Uso de memoria sostenido | Superior al 85 por ciento durante 10 minutos | Sistemas |
| Tasa de respuestas 5xx | Más del 2 por ciento en 5 minutos | Sistemas y Staff |
| Vencimiento del certificado TLS | 15 días antes | Sistemas |
| Correos en estado fallido en la cola | Más de 10 acumulados | Squad 4 |
| Antigüedad del correo pendiente más viejo | Superior a 30 minutos | Squad 4 |
| Errores de autenticación | Más de 50 fallos desde una misma IP en 10 minutos | Sistemas |

### 16.3 Comprobación de salud

Se solicita registrar en el monitoreo institucional una comprobación HTTPS contra `https://syncut.utcj.edu.mx/login`, que debe responder 200. El equipo puede habilitar un punto de comprobación específico si Sistemas lo prefiere, con la ruta y el formato que indique.

---

<!-- salto de pagina -->

## 17. Procedimiento de instalación

Tiempo estimado: 3 a 4 horas para producción, sin contar la propagación de DNS ni la emisión del certificado. Se ejecuta con el Project Lead presente.

### 17.1 Prerrequisitos verificados antes de iniciar

- VM aprovisionada, con acceso SSH funcional para el operador de Sistemas.
- Registro DNS creado y propagado.
- Certificado disponible o mecanismo ACME autorizado.
- Reglas de firewall de entrada y salida aplicadas.
- Proyecto Supabase institucional creado y sus claves entregadas por canal seguro.

### 17.2 Paso 1. Preparación del sistema operativo

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y nginx git curl ca-certificates ufw fail2ban chrony unattended-upgrades
sudo timedatectl set-timezone America/Ciudad_Juarez
sudo useradd --system --create-home --home-dir /opt/syncut --shell /usr/sbin/nologin syncut
sudo mkdir -p /var/log/syncut && sudo chown syncut:syncut /var/log/syncut
```

### 17.3 Paso 2. Entorno de ejecución

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
sudo corepack enable
sudo corepack prepare pnpm@9.15.9 --activate
node --version    # debe reportar v22.x
pnpm --version    # debe reportar 9.15.9
```

### 17.4 Paso 3. Obtención del código

```bash
sudo -u syncut git clone https://github.com/<organizacion-utcj>/SyncUT.git /opt/syncut/app
cd /opt/syncut/app
sudo -u syncut git checkout main
```

Si se adopta la opción 3 de la sección 11.5, este paso se sustituye por la transferencia y descompresión del artefacto compilado.

### 17.5 Paso 4. Variables de entorno

```bash
sudo -u syncut touch /opt/syncut/app/apps/web/.env.production.local
sudo chmod 600 /opt/syncut/app/apps/web/.env.production.local
# Cargar las variables de la seccion 14.2 con el editor, sin dejar copias temporales
```

Verificación obligatoria: el archivo no debe quedar registrado por Git y sus permisos deben ser `600`.

### 17.6 Paso 5. Instalación y compilación

```bash
cd /opt/syncut/app
sudo -u syncut pnpm install --frozen-lockfile
sudo -u syncut pnpm exec turbo run build --filter=web
```

La compilación debe terminar sin errores. Duración esperada: 3 a 8 minutos.

### 17.7 Paso 6. Servicio administrado por systemd

Archivo `/etc/systemd/system/syncut.service`:

```
[Unit]
Description=SyncUT - Plataforma Universitaria de Tutorias
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=syncut
Group=syncut
WorkingDirectory=/opt/syncut/app/apps/web
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOSTNAME=127.0.0.1
EnvironmentFile=/opt/syncut/app/apps/web/.env.production.local
ExecStart=/usr/bin/node /opt/syncut/app/apps/web/node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/opt/syncut /var/log/syncut
LimitNOFILE=65535
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now syncut
sudo systemctl status syncut
curl -I http://127.0.0.1:3000/login    # debe responder 200
```

### 17.8 Paso 7. Proxy inverso

Archivo `/etc/nginx/sites-available/syncut`:

```
server {
    listen 80;
    server_name syncut.utcj.edu.mx;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name syncut.utcj.edu.mx;

    ssl_certificate     /etc/ssl/certs/syncut-utcj-fullchain.pem;
    ssl_certificate_key /etc/ssl/private/syncut-utcj.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers off;
    ssl_session_cache shared:SSL:10m;
    ssl_stapling on;

    server_tokens off;
    client_max_body_size 12m;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;

    access_log /var/log/nginx/syncut-access.log;
    error_log  /var/log/nginx/syncut-error.log;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
        proxy_buffering off;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/syncut /etc/nginx/sites-enabled/syncut
sudo nginx -t && sudo systemctl reload nginx
```

### 17.9 Paso 8. Cortafuegos local

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow from <segmento-administracion> to any port 22 proto tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status numbered
```

### 17.10 Paso 9. Base de datos

```bash
cd /opt/syncut/app
pnpm dlx supabase@latest login
pnpm dlx supabase@latest link --project-ref <referencia-del-proyecto-institucional>
pnpm dlx supabase@latest migration list        # comparar local contra remoto
pnpm dlx supabase@latest db push               # aplicar solo tras revisar el resultado anterior
```

Después de aplicar las migraciones, en la consola de Supabase:

1. Ajustar `site_url` y las URLs de redirección al dominio institucional.
2. Confirmar que el bucket `evidencias_justificaciones` existe, es privado y conserva su límite de 10 MiB.
3. Cargar el token de la cola de correo en Vault y en las variables de la función.
4. Desplegar la Edge Function `process-email-queue`.
5. **Reprogramar la tarea de `pg_cron` con la URL del nuevo proyecto**, según la advertencia de la sección 10.3.
6. Verificar que las migraciones de datos de demostración no hayan creado cuentas de prueba.

### 17.11 Paso 10. Verificación funcional

Ver la sección 19.

### 17.12 Procedimiento de reversión

```bash
cd /opt/syncut/app
sudo -u syncut git checkout <etiqueta-de-la-version-anterior>
sudo -u syncut pnpm install --frozen-lockfile
sudo -u syncut pnpm exec turbo run build --filter=web
sudo systemctl restart syncut
```

::: critico La base de datos no se revierte igual que la aplicación
Si el problema proviene de la base de datos, **no se revierte con una restauración sobre producción**. Se escribe una migración correctiva nueva. La única excepción es una pérdida de datos confirmada, y en ese caso se aplica el procedimiento de la sección 15.3, que restaura siempre sobre un entorno aislado.
:::

---

## 18. Cuentas, accesos y ventana de operación

| Recurso | Solicitud | Justificación |
|---|---|---|
| Cuenta de administración en la VM | Una por cada operador de Sistemas, con llave pública | Operación y diagnóstico |
| Acceso del Project Lead | Cuenta con sudo o acompañamiento de Sistemas durante despliegues | Diagnóstico de la aplicación |
| Acceso VPN | Para dos integrantes del equipo técnico | Soporte fuera de sitio |
| Ventana de mantenimiento | Preferente martes o jueves, 19:00 a 22:00 horas | Menor actividad de estudiantes |
| Contacto de guardia de Sistemas | Nombre, correo y teléfono | Escalamiento durante la publicación |
| Contacto técnico del proyecto | Project Lead de SyncUT, con correo y teléfono directos | Punto único de contacto |

---

## 19. Pruebas de aceptación posteriores al despliegue

Se ejecutan con QA y un representante de Sistemas. Ninguna prueba se da por aprobada sin evidencia.

| # | Prueba | Resultado esperado | OK |
|---|---|---|---|
| 1 | `https://syncut.utcj.edu.mx` responde por HTTPS | Certificado válido, sin advertencias del navegador | [   ] |
| 2 | `http://syncut.utcj.edu.mx` redirige | Respuesta 301 hacia HTTPS | [   ] |
| 3 | Cabeceras de seguridad presentes | HSTS, `nosniff`, `X-Frame-Options` y `Referrer-Policy` | [   ] |
| 4 | Acceso sin sesión a una ruta protegida | Redirección a `/login` | [   ] |
| 5 | Inicio de sesión con cuenta de estudiante | Entra a su panel y ve solo sus módulos | [   ] |
| 6 | Inicio de sesión con cuenta de tutor | Ve equipo tutorial, citas y justificaciones por resolver | [   ] |
| 7 | Inicio de sesión con cuenta docente | Ve la bandeja docente y notificaciones | [   ] |
| 8 | Inicio de sesión con cuenta administradora | Ve gobernanza, auditoría y observatorio | [   ] |
| 9 | Cuenta suspendida | Se rechaza el acceso y se registra el motivo | [   ] |
| 10 | Aislamiento entre estudiantes | Un estudiante no accede a datos de otro | [   ] |
| 11 | Carga de evidencia de 8 MB en PDF | Se registra correctamente, sin error de tamaño | [   ] |
| 12 | Carga de archivo no permitido | Se rechaza con mensaje claro | [   ] |
| 13 | Descarga de evidencia por el personal autorizado | Funciona con URL firmada y expira | [   ] |
| 14 | Reserva de cita con tutor | Se crea, notifica y evita traslapes | [   ] |
| 15 | Notificación por correo | Llega a la bandeja, remitente correcto, sin marca de correo no deseado | [   ] |
| 16 | Cola de correo | No quedan mensajes fallidos tras 10 minutos | [   ] |
| 17 | Chatbot Lumi | Responde y escala a tutor cuando corresponde | [   ] |
| 18 | Reporte de incidencia | Se crea, asigna y calcula SLA | [   ] |
| 19 | Reinicio del servidor | El servicio arranca solo y responde en menos de 2 minutos | [   ] |
| 20 | Vista móvil a 390 píxeles | Sin desbordamiento horizontal en los módulos principales | [   ] |
| 21 | Bitácora de auditoría | Registra las acciones administrativas ejecutadas en la prueba | [   ] |
| 22 | Restauración de respaldo en entorno aislado | Se completa dentro del RTO acordado | [   ] |

---

## 20. Matriz de responsabilidades

| Actividad | Departamento de Sistemas | Equipo SyncUT | Dirección de Carrera |
|---|---|---|---|
| Aprovisionar las máquinas virtuales | Responsable | Consultado | Informado |
| Crear los registros DNS | Responsable | Consultado | Informado |
| Emitir y renovar el certificado TLS | Responsable | Consultado | Informado |
| Configurar el firewall | Responsable | Consultado | Informado |
| Instalar el software base | Responsable | Apoya | Informado |
| Desplegar la aplicación | Apoya | Responsable | Informado |
| Aplicar las migraciones de base de datos | Consultado | Responsable | Informado |
| Administrar el proyecto Supabase | Corresponsable | Corresponsable | Informado |
| Entregar los datos del directorio institucional | Responsable | Consultado | Informado |
| Integrar el inicio de sesión único | Consultado | Responsable | Informado |
| Ejecutar los respaldos de infraestructura | Responsable | Consultado | Informado |
| Verificar las restauraciones | Corresponsable | Corresponsable | Informado |
| Monitoreo y alertas | Responsable | Consultado | Informado |
| Soporte funcional a usuarios | Informado | Responsable | Corresponsable |
| Definir retención y aviso de privacidad | Consultado | Consultado | Responsable |
| Autorizar la publicación | Corresponsable | Consultado | Responsable |

---

## 21. Riesgos y supuestos

### 21.1 Riesgos

| # | Riesgo | Impacto | Probabilidad | Mitigación |
|---|---|---|---|---|
| R1 | La salida a Internet está bloqueada para servidores | Alto: sin acceso a Supabase la plataforma no opera | Media | Lista blanca de la sección 9.3, o adoptar el Escenario A |
| R2 | La inspección TLS rompe las llamadas a servicios externos | Alto | Media | Instalar la autoridad certificadora interna en el sistema y en Node.js |
| R3 | Se despliega sin retirar las cuentas de demostración | Alto, es un riesgo de seguridad real | Media | Condición 1 de la sección 13.3, verificada en el punto 13 de la lista de verificación |
| R4 | No se reprograma la tarea de correo al cambiar de proyecto | Medio: las notificaciones dejan de enviarse sin aviso | Alta si se omite | Punto explícito en 17.10 y en la lista de verificación |
| R5 | El plan gratuito de Supabase no cubre los respaldos requeridos | Alto ante un incidente | Media | Contratar el plan Pro y realizar la exportación institucional semanal |
| R6 | Los correos se marcan como no deseados | Medio | Alta sin SPF, DKIM y DMARC | Registros de la sección 7.2 o relevo institucional |
| R7 | La integración con el directorio se retrasa | Bajo para la publicación inicial | Alta | Plan por fases de la sección 12.5 |
| R8 | Se apunta staging a la base de producción | Alto | Baja | Proyectos separados y revisión de variables en cada despliegue |
| R9 | Crecimiento de evidencias por encima de lo estimado | Medio | Media | Monitoreo del bucket y política de retención |
| R10 | Dependencia de una sola persona con conocimiento del despliegue | Medio | Media | Este documento y una sesión de traspaso con Sistemas |

### 21.2 Supuestos

1. La UTCJ proporciona el subdominio bajo `utcj.edu.mx` y administra su zona DNS.
2. Existe una plataforma de virtualización institucional donde crear las máquinas virtuales.
3. El Departamento de Sistemas opera servidores Linux y cuenta con procedimientos de respaldo.
4. La institución acepta, para el Escenario B, que los datos residan en el proveedor gestionado, o bien selecciona el Escenario A.
5. El presupuesto del plan de Supabase y del proveedor de correo se resuelve por la vía administrativa que la Dirección determine.
6. Los servicios externos de inferencia y correo pueden sustituirse o retirarse si la institución lo decide; el chatbot degrada a respuestas de catálogo sin el proveedor de inferencia.

---

## 22. Lista de verificación de entrega al Departamento de Sistemas

Documento de control. Cada punto se marca únicamente con evidencia verificada.

### 22.1 Infraestructura

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 1 | VM de producción creada con 4 vCPU, 8 GB de RAM y 100 GB de SSD | Sistemas | Ficha de la máquina virtual | | [   ] |
| 2 | VM de staging creada con 2 vCPU, 4 GB de RAM y 40 GB de SSD | Sistemas | Ficha de la máquina virtual | | [   ] |
| 3 | Ubuntu Server 24.04 LTS instalado y actualizado | Sistemas | Salida de `lsb_release -a` | | [   ] |
| 4 | Zona horaria `America/Ciudad_Juarez` y NTP sincronizado | Sistemas | `timedatectl` | | [   ] |
| 5 | Dirección IP fija asignada y documentada | Sistemas | Registro de red | | [   ] |
| 6 | Snapshot programado en la plataforma de virtualización | Sistemas | Configuración de respaldo | | [   ] |

### 22.2 Red, DNS y certificados

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 7 | `syncut.utcj.edu.mx` resuelve a la IP de producción | Sistemas | Salida de `dig` o `nslookup` | | [   ] |
| 8 | `syncut-staging.utcj.edu.mx` resuelve a la IP de staging | Sistemas | Salida de `dig` | | [   ] |
| 9 | Certificado TLS instalado y con cadena completa | Sistemas | Prueba con navegador o `openssl s_client` | | [   ] |
| 10 | Renovación automática configurada y probada | Sistemas | Ejecución en seco del renovador | | [   ] |
| 11 | Reglas de entrada aplicadas: 443, 80 y SSH restringido | Sistemas | Configuración del firewall | | [   ] |
| 12 | Reglas de salida aplicadas con la lista blanca de 9.3 | Sistemas | Configuración del firewall | | [   ] |
| 13 | Conectividad verificada hacia Supabase, Groq, Resend y GitHub | Sistemas y SyncUT | `curl -I` desde el servidor | | [   ] |
| 14 | Definida la postura ante inspección TLS y, en su caso, CA interna instalada | Sistemas | Configuración documentada | | [   ] |

### 22.3 Plataforma de datos

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 15 | Proyecto Supabase institucional creado con plan Pro | Sistemas y SyncUT | Consola del proyecto | | [   ] |
| 16 | Al menos dos administradores institucionales con MFA activo | Sistemas | Lista de miembros | | [   ] |
| 17 | 58 migraciones aplicadas en orden y verificadas | SyncUT | Conteo en `schema_migrations` | | [   ] |
| 18 | `site_url` y URLs de redirección apuntan al dominio institucional | SyncUT | Configuración de autenticación | | [   ] |
| 19 | Bucket de evidencias privado, con 10 MiB y tipos permitidos | SyncUT | Configuración de Storage | | [   ] |
| 20 | `pg_cron`, `pg_net` y Vault habilitados y configurados | SyncUT | Consulta de extensiones | | [   ] |
| 21 | Edge Function `process-email-queue` desplegada con sus variables | Squad 4 | Consola de funciones | | [   ] |
| 22 | Tarea programada reapuntada a la URL del nuevo proyecto | Squad 4 | Consulta sobre `cron.job` | | [   ] |
| 23 | Row Level Security verificada como activa en todas las tablas públicas | SyncUT y QA | Consulta de la sección 15.4 | | [   ] |
| 24 | Datos de demostración revisados y retirados de producción | Staff | Consulta de perfiles | | [   ] |

### 22.4 Aplicación

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 25 | Node 22.x y pnpm 9.15.9 instalados | Sistemas | `node -v` y `pnpm -v` | | [   ] |
| 26 | Código obtenido desde la rama `main` en la versión etiquetada | SyncUT | Hash del commit | | [   ] |
| 27 | Variables de entorno cargadas con permisos `600` | Sistemas y SyncUT | `ls -l` del archivo | | [   ] |
| 28 | Compilación de producción concluida sin errores | SyncUT | Registro de la compilación | | [   ] |
| 29 | Servicio de systemd habilitado, activo y con reinicio automático | Sistemas | `systemctl status` | | [   ] |
| 30 | NGINX configurado con TLS, cabeceras y `client_max_body_size 12m` | Sistemas | `nginx -t` y archivo de configuración | | [   ] |
| 31 | El puerto 3000 solo escucha en la interfaz local | Sistemas | `ss -tlnp` | | [   ] |
| 32 | Prueba de reinicio del servidor superada | Sistemas | Bitácora de la prueba | | [   ] |

### 22.5 Seguridad

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 33 | SSH solo con llave, sin acceso de `root` ni contraseña | Sistemas | `sshd_config` | | [   ] |
| 34 | `fail2ban` activo sobre SSH | Sistemas | `fail2ban-client status` | | [   ] |
| 35 | Actualizaciones de seguridad automáticas habilitadas | Sistemas | Configuración de `unattended-upgrades` | | [   ] |
| 36 | Usuario de servicio sin shell ni privilegios | Sistemas | `/etc/passwd` | | [   ] |
| 37 | Cuentas de demostración retiradas y credenciales rotadas | Squad 2 | Registro de rotación | | [   ] |
| 38 | Ningún secreto presente en el repositorio | Staff | Revisión del historial | | [   ] |
| 39 | Secretos depositados en la bóveda institucional | Sistemas | Registro de custodia | | [   ] |
| 40 | Aviso de privacidad publicado y enlazado en el registro | Dirección de Carrera | URL publicada | | [   ] |
| 41 | Política de retención de evidencias definida por escrito | Dirección de Carrera | Documento normativo | | [   ] |

### 22.6 Respaldo y operación

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 42 | Respaldo diario de la base de datos activo | Sistemas | Configuración del proveedor | | [   ] |
| 43 | Exportación semanal cifrada hacia el respaldo institucional | Sistemas | Tarea programada | | [   ] |
| 44 | Respaldo del bucket de evidencias configurado | Sistemas | Tarea programada | | [   ] |
| 45 | Prueba de restauración ejecutada en entorno aislado | Sistemas y SyncUT | Reporte de la prueba | | [   ] |
| 46 | Alertas de la sección 16.2 registradas en el monitoreo | Sistemas | Consola de monitoreo | | [   ] |
| 47 | Bitácoras con rotación configurada | Sistemas | Configuración de `logrotate` | | [   ] |
| 48 | Comprobación de salud dada de alta en el monitoreo | Sistemas | Consola de monitoreo | | [   ] |

### 22.7 Repositorio y directorio institucional

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 49 | Repositorio transferido a la organización institucional o espejo activo | Staff y Sistemas | URL del repositorio | | [   ] |
| 50 | Protección de ramas aplicada en `main` y `develop` | Staff | Configuración del repositorio | | [   ] |
| 51 | Puerta de calidad ejecutándose en cada solicitud de incorporación | Staff | Historial de ejecuciones | | [   ] |
| 52 | Mecanismo de despliegue elegido y documentado | Sistemas | Decisión registrada | | [   ] |
| 53 | Cuestionario del directorio institucional respondido | Sistemas | Tabla 12.3 completa | | [   ] |
| 54 | Fase de integración de identidad acordada y calendarizada | Sistemas y Staff | Plan con fechas | | [   ] |

### 22.8 Aceptación

| # | Punto | Responsable | Evidencia | Fecha | OK |
|---|---|---|---|---|---|
| 55 | Las 22 pruebas de aceptación de la sección 19 superadas | QA y Sistemas | Reporte de pruebas | | [   ] |
| 56 | Sesión de traspaso operativo impartida a Sistemas | SyncUT | Lista de asistencia | | [   ] |
| 57 | Contactos de soporte y escalamiento documentados | Ambos | Directorio de contactos | | [   ] |
| 58 | Autorización de publicación firmada | Dirección de Carrera | Documento firmado | | [   ] |

---

## 23. Anexos

### Anexo A. Resumen de puertos en una sola tabla

| Dirección | Puerto | Protocolo | Extremo | Indispensable |
|---|---|---|---|---|
| Entrada | 443 | TCP | Navegadores de los usuarios | Sí |
| Entrada | 80 | TCP | Redirección y ACME | Condicional |
| Entrada | 22 | TCP | Administración desde red interna o VPN | Sí |
| Interno | 3000 | TCP | NGINX hacia Next.js, solo `127.0.0.1` | Sí |
| Salida | 443 | TCP | Supabase, Groq, Resend, GitHub, npm, Google Fonts | Sí |
| Salida | 80 y 443 | TCP | Repositorios de Ubuntu | Sí |
| Salida | 53 | UDP y TCP | DNS institucional | Sí |
| Salida | 123 | UDP | NTP institucional | Sí |
| Salida | 587 | TCP | Relevo SMTP institucional | Condicional |

### Anexo B. Formato de solicitud resumida para el Departamento de TI

Versión breve, útil como carátula de la solicitud:

1. VM Linux institucional: Ubuntu Server 24.04 LTS, 4 vCPU, 8 GB de RAM y 100 GB de SSD, más una VM de pruebas de 2 vCPU y 4 GB.
2. DNS: creación de `syncut.utcj.edu.mx` y `syncut-staging.utcj.edu.mx`.
3. HTTPS: certificado TLS válido con renovación automática o institucional.
4. Firewall: entrada únicamente por 80 y 443, con redirección de 80 a 443; SSH restringido a administradores por red institucional o VPN.
5. Salida a Internet: HTTPS por 443 hacia Supabase, GitHub, el proveedor de correo, el proveedor de inferencia y los repositorios de paquetes.
6. Proxy inverso: NGINX hacia la aplicación Node y Next.js, con `client_max_body_size` de 12 MB.
7. Servicio de aplicación: systemd, o Docker y Compose, con reinicio automático.
8. Bitácoras y monitoreo: NGINX, aplicación, autenticación, errores y auditoría, con alertas.
9. Respaldos: código en el repositorio institucional y política de respaldo y exportación de los datos, con prueba de restauración.
10. Ambientes separados: desarrollo, pruebas y producción, con bases de datos distintas.
11. Directorio institucional: datos de LDAPS o del proveedor de identidad y cuenta de servicio de solo lectura.

### Anexo C. Diagrama de arquitectura en formato Mermaid

```
flowchart LR
  U[Usuario UTCJ] -->|HTTPS 443| N[NGINX en VM UTCJ]
  N -->|127.0.0.1:3000| A[Next.js 16 sobre Node 22]
  A --> AU[Supabase Auth]
  A --> API[PostgREST y RPC]
  API --> DB[(PostgreSQL con RLS)]
  A --> ST[Storage privado de evidencias]
  DB --> Q[Cola email_queue]
  CR[pg_cron y pg_net] --> EF[Edge Function]
  EF --> Q
  EF --> RS[Proveedor de correo]
  A --> IA[Proveedor de inferencia]
```

### Anexo D. Glosario

| Término | Significado |
|---|---|
| RLS | Row Level Security. Control de acceso a nivel de fila aplicado por PostgreSQL |
| RPC | Función almacenada invocable desde la aplicación |
| RPO | Pérdida máxima de datos tolerable ante un incidente |
| RTO | Tiempo máximo para restablecer el servicio |
| ACME | Protocolo de emisión automática de certificados TLS |
| MFA y TOTP | Segundo factor de autenticación con código temporal |
| SPF, DKIM y DMARC | Mecanismos DNS que autentican el correo saliente de un dominio |
| Edge Function | Función serverless ejecutada por la plataforma de datos |
| Staging | Ambiente de pruebas equivalente a producción |
| Puerta de calidad | Conjunto de validaciones automáticas que un cambio debe superar |

### Anexo E. Documentos de referencia del proyecto

| Documento | Contenido |
|---|---|
| `docs/DOCUMENTACION_TECNICA_BASE_DE_DATOS_SYNCUT.md` | Modelo de datos, RLS, RPC, Storage y operación de la base |
| `docs/PLATFORM_CORE.md` | Contrato del núcleo de plataforma y reglas de seguridad |
| `docs/REVALIDACION_AUDITORIA_SYNCUT_2026-09-11.md` | Auditoría vigente con hallazgos y estado |
| `docs/ESTADO_Y_PENDIENTES_SYNCUT.md` | Estado consolidado y pendientes del proyecto |
| `docs/CORRER_EN_LOCAL.md` | Procedimiento de ejecución completa en ambiente local |
| `.github/workflows/ci.yml` | Puerta de calidad de integración continua |

---

**Fin del documento SYNCUT-INF-001 versión 1.0.**
