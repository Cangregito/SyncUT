# SyncUT: auditoría de flujos reales, interfaz y accesibilidad

Fecha: 6 de diciembre de 2026. Entorno: SyncUT en modo LAN (Supabase local con
los datos copiados de la nube), probado por `http://192.168.1.136`, igual que lo
usaría otro equipo de la red.

## Cómo se revisó

- **Recorrido automatizado:** 4 roles (estudiante, tutor, docente, administrador)
  en todas las páginas de su menú. Cada página se abrió en escritorio (1440 px) y
  en celular vertical (390 px), un total de 44 vistas. En cada una se midió:
  - desbordamiento horizontal;
  - altura en pantallas;
  - botones y controles menores de 32 px;
  - texto menor de 11 px;
  - texto técnico visible;
  - accesibilidad con axe-core 4.11 (WCAG A/AA), en tema claro y oscuro.
- **Flujos de punta a punta**, hechos en el navegador como lo haría una persona:
  1. El alumno envía una justificación con evidencia.
  2. El tutor pide más información.
  3. El alumno responde.
  4. El tutor aprueba.
  5. El tutor la envía al docente.
  6. El docente la recibe.
  7. El alumno agenda una cita y el tutor la confirma.
  8. El alumno reporta una incidencia y el tutor la cierra.
  9. El alumno pregunta dos cosas a Lumi.
- **Permisos:** se repitieron en PostgreSQL, como alumno y dentro de
  transacciones revertidas, las pruebas de seguridad de la auditoría del
  11 de noviembre.
- Antes de los flujos se guardó una foto de la base y al final se restauró. Las
  evidencias de prueba se borraron de Storage. No quedó ningún dato de prueba.
- Evidencia: `test-results/audit-2026-12-06/`. Incluye capturas por rol y vista,
  `zoom/`, `flujos/` y `crawl.json` con todas las mediciones. Git la ignora porque
  contiene datos reales de alumnos.

## Resumen

Los cuatro roles entran y navegan sin errores de servidor. Funcionan de punta a
punta: crear, pedir información, responder y aprobar justificaciones; agendar y
confirmar citas; reportar y cerrar incidencias. Funcionan además el realtime y
la descarga de evidencias.

Lo que más afecta a quien usa la plataforma:

1. **El recorrido termina roto en el docente.** El tutor envía el justificante y
   la bandeja del docente sigue en 0. El aviso "Abrir trámite" lo manda al inicio.
2. **Siguen abiertos tres huecos de seguridad de noviembre.** Desde la base de
   datos, un alumno puede:
   - crear una justificación ya aprobada;
   - marcar su cita como completada;
   - mandarle al tutor un aviso falso de "aprobada".
3. **Lumi inventa datos de contacto** (correo, teléfono y un sistema "SISE") y no
   conoce la regla de 3 días de la propia plataforma.
4. **En el celular, las páginas de trabajo son kilométricas y la acción principal
   queda enterrada.** El tutor tiene que recorrer 48 pantallas en Justificaciones
   y 42 en Incidencias. Incidencias además se sale por la derecha y corta los
   textos.
5. **Varias acciones no confirman nada.** Al reportar una incidencia, asignarla o
   confirmar una cita no aparece ningún mensaje. Si el texto no pasa la
   validación del servidor, el envío se descarta en silencio.

### Corregido durante esta revisión

- **La evidencia no se subía al entrar por la IP de la LAN.** El formulario
  usaba `crypto.randomUUID()`, que los navegadores solo ofrecen en HTTPS o en
  `localhost`. Por `http://<IP>` la solicitud se guardaba sin archivo y se veía
  el aviso "No pudimos confirmar el envío". En Vercel no ocurría porque había
  HTTPS.
  - **Arreglo:** `randomId()` en `components/justifications/justification-form.tsx`,
    basada en `crypto.getRandomValues`.
  - **Guardia:** prueba "LAN" en `lib/audit-regressions.test.ts`. Se comprobó que
    falla contra la versión anterior del formulario.
  - **Verificación:** archivo 200, registro 201 y mensaje de éxito.
- **Acceso directo** `Iniciar SyncUT.bat` en el Escritorio. Antes de servir la
  app:
  - abre Docker si está cerrado;
  - crea las reglas del firewall si faltan, pidiendo permiso de administrador;
  - libera el puerto si lo ocupa un SyncUT anterior;
  - recompila si el código cambió.

  Cuando la app está lista, abre el navegador.

## Hallazgos

Severidad:

- **Crítico:** rompe un flujo o la seguridad.
- **Alto:** dificulta mucho el uso.
- **Medio:** accesibilidad o claridad.
- **Bajo:** pulido.

### Críticos

**C1. La bandeja docente no muestra las entregas (sigue P1-01).**
Reproducido de punta a punta: el tutor envió un justificante (`?delivered=1`)
y el docente ve "Pendientes de recibir 0". En la base hay una entrega `sent` para
`docente@syncut.test`. La consulta de `app/(dashboard)/docente/page.tsx:13` exige
`team:tutor_teams!inner(name)`, y la política de lectura de equipos no incluye al
docente; la fila se descarta. Mientras no se corrija, el último paso del flujo
principal no existe.
*Corregido el 6 dic:* migración `20261206000002_teacher_can_read_delivery_team.sql`
y `/docente` sin `!inner` en el equipo. Guardia "C1/C2" en `audit-regressions`.

**C2. "Abrir trámite" lleva al docente al inicio (sigue P1-02).**
Los avisos del docente apuntan a `/justificaciones?q=<id>`. El proxy no le
permite esa ruta y lo regresa a `/dashboard`
(`app/(dashboard)/notificaciones/page.tsx`, `notificationTarget`). Debe abrir
`/docente`.
*Corregido el 6 dic:* el destino depende del rol (`canRoleOpenPath`, la misma
regla del proxy); un aviso nunca enlaza a una ruta que el rol no puede abrir.

**C3. Permisos que se saltan las reglas (siguen P0-01, P0-02 y P1-04).**
Repetidos hoy como alumno, con `ROLLBACK`:

| Prueba | Resultado |
|---|---|
| INSERT de una justificación con `status='approved'` y revisor | Aceptado |
| UPDATE directo de su cita a `completada` | Aceptado |
| `emit_notification('justification.approved')` hacia su tutor | Aceptado |

Las causas y los criterios de aceptación están en
`AUDITORIA_PRODUCCION_2026-11-11.md`. Ahora que la app corre en la LAN, cualquier
alumno conectado puede hacerlo desde la consola del navegador.

*Corregido el 8 dic:* la migración `20261208000001_enforce_business_writes.sql`
(aplicada en local) aplica el principio de que los cambios de estado solo
pasan por las RPC:

- Justificaciones: el alumno solo inserta solicitudes `pending` sin revisor ni
  resolución, y la base fija la fecha de envío. Se retiró el UPDATE directo:
  resolver, pedir información y responder van por `resolve_justification` y
  `respond_to_justification_info_request`.
- Citas: se retiró el UPDATE directo. El alumno solo solicita citas pendientes
  a su propio tutor; el tutor agenda a alumnos de su tutoría o equipo.
- Cuentas suspendidas: un trigger rechaza toda escritura en justificaciones,
  citas y entregas al docente aunque el token siga vigente, incluso por RPC.
- `emit_notification`: cada rol tiene su lista de avisos permitidos (el alumno
  no puede emitir resoluciones) y todo aviso que afirma un estado debe
  coincidir con el registro. Por ejemplo, "aprobada" exige que la
  justificación esté aprobada y pertenezca al destinatario.

Verificado con `scripts/c3_permission_probes.sql`: 35 sondas por rol con
`ROLLBACK`. Los 18 ataques, incluido un tutor ajeno y un JWT emitido antes de
suspender, quedan rechazados, y los 17 caminos legítimos de la app siguen
funcionando. Desde la API REST real (`/sb`) con la sesión del alumno, las tres
pruebas de arriba responden 403. **La base en la nube no tiene esta
corrección**: syncut.click sigue expuesto mientras esté en línea.

**C4. Lumi inventa datos institucionales.**

- A "mi tutor no me contesta y tengo examen mañana" respondió con un sistema
  "SISE" en `alumnos.utcj.edu.mx`, el correo `escolares@utcj.edu.mx` y el
  teléfono "(614) 123-4567". La lada 614 es de Chihuahua capital y el número es
  de relleno.
- A "¿Cuántos días tengo para justificar una falta?" respondió "No dispongo de la
  cifra exacta". Sin embargo, el formulario de la propia plataforma establece la
  regla: hasta 3 días antes o después y máximo 3 días por solicitud.

Las instrucciones del sistema ya dicen "No inventes contactos"
(`lib/chatbot/ai.ts:68`), pero `openai/gpt-oss-20b` con temperatura 0.35 no lo
respeta. Ninguna de las 65 preguntas frecuentes cubre el plazo de las
justificaciones.

*Corrección del 6 dic:* SISE, `alumnos.utcj.edu.mx` y `escolares@utcj.edu.mx` sí
están en las preguntas frecuentes publicadas; el único dato inventado era el
teléfono. Las causas reales: Lumi recibía las 30 primeras preguntas en el orden
de la base, no las relacionadas, y el razonamiento de `gpt-oss` consumía el tope
de 500 tokens (respuestas cortadas o vacías).

*Corregido el 6 dic:*

- Las 12 preguntas más relacionadas, más las reglas de la plataforma
  (`lib/chatbot/grounding.ts`), que salen de las mismas constantes que el
  formulario (`lib/justifications/rules.ts`).
- Filtro determinista: se retira toda línea con un correo, teléfono o enlace que
  no aparezca en ese material.
- Nueva pregunta frecuente del plazo (migración `20261206000003`), útil también
  sin IA.
- Temperatura 0.2, razonamiento `low` y tope de 900 tokens.
- Probado con Groq real: plazo correcto y ningún contacto inventado.
- Pendiente menor: a "teléfono de Servicios Escolares" responde con el
  conmutador general 656 649 0600, sin extensión.
- **Límite para la expo:** el plan gratuito de Groq da 8 000 tokens por minuto
  y cada consulta usa unos 1 200; con más de 5 o 6 preguntas por minuto, Lumi
  responde con sus preguntas frecuentes en lugar de la IA.

### Altos

**A1. Incidencias en el celular: se desborda y corta el contenido.**
Con el tutor, la sección "Incidencias visibles" llega a 462 px en una pantalla
de 390 px: la etiqueta "MEDIA | RESU…", la descripción y los botones quedan
cortados. La causa es la rejilla `grid gap-6 lg:grid-cols-[1fr_1.6fr]`
(`incidencias/page.tsx:610`), que no tiene columna base para móvil ni `min-w-0`.
Es el mismo patrón que ya se corrigió en el observatorio.
*Corregido el 6 dic:* columna base `grid-cols-1`, pistas `minmax(0,…)`, `min-w-0`
en tarjetas y filtros que bajan de línea. La columna base se agregó también a
las rejillas de Citas, Justificaciones, Lumi y Admin. Medido a 320, 390 y
1280 px con tutor, alumno y admin: sin desbordamiento. Guardia "A1".

**A2. Incidencias: cada tarjeta trae todos sus formularios abiertos.**
Cada una de las 50 tarjetas incluye asignar, "En proceso", el cuadro de
resolución, Resolver, Cerrar, el comentario y la bitácora. Resultado:

| Rol | Celular | Escritorio |
|---|---|---|
| Tutor | 41.9 pantallas | 31.3 pantallas |
| Estudiante | 18.6 pantallas | — |

Además:

- Los filtros (Todas, Abiertas, SLA vencido, Alta) no indican cuál está activo
  ni se pueden combinar.
- No hay paginación: la lista se corta en 50 sin avisar.
- La bitácora muestra el evento interno (`comment_added`).
- El selector de responsable muestra el rol interno (`tutor`, `teacher`,
  `admin`).

*Corregido el 6 dic:* lista paginada de 15 en 15 con conteo exacto; filtros
de estado, SLA vencido y prioridad alta combinables, aplicados en el servidor y
marcados con `aria-current`, más "Quitar filtros". Cada tarjeta muestra
prioridad, estado y SLA; "Gestionar incidencia", "Seguimiento" y "Bitácora" van
plegados. La bitácora habla en palabras ("Comentario agregado") y el
responsable muestra el rol en español. Una página que ya no existe (por
ejemplo, tras resolver lo último) lleva a la última que sí existe. Medido a
390 px: 9.2 pantallas el tutor y 9.3 el estudiante, con 15 tarjetas cada uno
(antes, 41.9 y 18.6). Las tarjetas "Activas" y "SLA vencido" ya cuentan
el total real; la dona y las barras siguen pendientes en A3.

**A3. Las cifras de Incidencias se contradicen.**
Para el tutor, las tarjetas dicen "Activas 49" y "SLA vencido 49", porque cuentan
solo las 50 de la lista. La dona y las barras cuentan 261 (consulta de 500) y
muestran "Alta · activas 1" y "Baja · abierta 245". Además, **241 de las 273
incidencias son registros de prueba** ("Registros multiples en prueba", "prueba…").
Antes de mostrarlo hay que limpiar los datos o etiquetar el alcance de cada cifra.

*Corregido el 6 dic:* todas las cifras salen ahora de `incident_metrics()`
(migración `20261206000004_incident_metrics.sql`), que agrega en la base con
los permisos de quien consulta. Así, contadores, dona, barras, antigüedad, la
lista y `/api/incidencias/metrics` cuentan lo mismo, sin muestras de 500 ni el
recorte silencioso de PostgREST. El panorama dice qué abarca ("Tus reportes",
"Incidencias de tus equipos y las asignadas a ti") y el contador "Staff
disponible", sin sentido para el estudiante, se cambió por "Resueltas o
cerradas". Con autorización del dueño se borraron de la base local las 250
incidencias de prueba (el lote de 241 más 9 evidentes), junto con su bitácora,
sus notificaciones y sus correos. El respaldo previo quedó fuera del repo, en
`SyncUT-respaldo-nube-20261206/antes-a3-limpieza-20261206/`. Quedan 23
incidencias. Verificado: estudiante 20 = 11 activas + 9 resueltas; tutor
12 = 3 + 9; la lista y el filtro "SLA vencido" dan los mismos totales.

**A4. Justificaciones y Citas: páginas kilométricas, sin cola de trabajo.**

| Página | Rol | Celular | Escritorio |
|---|---|---|---|
| Justificaciones | Tutor | 48 pantallas | 32 pantallas |
| Justificaciones | Estudiante | 31 pantallas | 21 pantallas |
| Citas | Tutor | 25 pantallas | — |
| Citas | Estudiante | 20 pantallas | — |

Cada tarjeta de justificación lleva abiertos "Resumen operativo", "Revisión"
(nota y tres botones) y "Agregar nota". No hay una vista "lo que me toca hoy":
el tutor recorre todas las solicitudes, incluidas aprobadas y rechazadas, para
encontrar las pendientes.

*Corregido el 6 dic:* Justificaciones abre, para quien revisa, en la pestaña
"Por revisar" ("Esperan al alumno", "Aprobadas", "Rechazadas" y "Todas" están
a un toque). El estudiante ve "Mis solicitudes", con las pestañas "En revisión"
y "Te pidieron información". La lista va de 10 en 10. Las resueltas pliegan su
detalle y la nota interna queda plegada. La bitácora y los archivos se piden
solo para las solicitudes visibles. Citas se separa en "Por atender" (o
"Próximas y por confirmar") e "Historial", de 10 en 10. Las citas con fecha
pasada se marcan. Asistencia, seguimiento e historial van plegados, y la
tarjeta ya no repite la disponibilidad completa del tutor. El formulario para
publicar un horario se pliega cuando el tutor ya tiene bloques. Medido a
390 px:

| Página | Rol | Antes | Ahora |
|---|---|---|---|
| Justificaciones | Tutor | 48 | 6.4 |
| Justificaciones | Estudiante | 31 | 7.2 |
| Citas | Tutor | 25 | 6.5 |
| Citas | Estudiante | 20 | 5.5 |

**A5. La acción principal está enterrada bajo gráficas.**
Pantalla en la que aparece la acción, en celular:

| Rol | Página | Acción | Pantalla |
|---|---|---|---|
| Estudiante | Justificaciones | "Nueva solicitud" | 2.9 |
| Estudiante | Incidencias | "Nuevo reporte" | 2.9 |
| Estudiante | Citas | "Nueva cita" | 2.1 |
| Tutor | Justificaciones | Primer formulario de revisión | 4.3 |
| Tutor | Equipo | "Enviar justificante aprobado" | 4.0 |

Antes de cada una hay contadores y 2 o 3 gráficas.

*Corregido el 6 dic:* formularios y listas van antes que contadores y gráficas
en Justificaciones, Incidencias y Citas. La cola del tutor pone primero lo
pendiente y los filtros se pliegan. Anclas `#nueva-solicitud`, `#cola`,
`#nuevo-reporte`, `#lista`, `#nueva-cita`, `#citas-registradas` y
`#enviar-justificante`. Medido a 390 px:

| Acción | Antes | Ahora |
|---|---|---|
| Nueva solicitud | 2.9 | 1.5 |
| Nuevo reporte | 2.9 | 1.2 |
| Nueva cita | 2.1 | 1.2 |
| Revisión del tutor | 4.3 | 2.1 (0 desde el inicio) |

**A6. El inicio no dice qué hacer.**

- El estudiante abre con "Estudiantes 1" y "Docentes 1 · Registros que puedes
  consultar".
- El docente ve "Estudiantes 0", una dona de justificaciones y una agenda vacía,
  pero no su única tarea real: el justificante pendiente de recibir.
- Las tarjetas del docente llevan a `/justificaciones` y `/citas`, que lo
  regresan al inicio. Son enlaces que no hacen nada.
- Las tarjetas de módulos muestran "Squad 1", "Squad 4", términos internos del
  equipo de desarrollo.
- Ningún inicio tiene un `<h1>`: "Panel Estudiante" no es encabezado de nivel 1.

*Corregido el 6 dic:*

- El inicio abre con `<h1>` "Hola, {nombre}" y la sección "Lo que sigue": las
  tareas reales de cada rol con enlace directo, más accesos rápidos.
- Ejemplos: información pedida por el tutor, próxima cita, justificaciones por
  revisar, citas por confirmar, justificantes aprobados sin enviar, entregas
  por confirmar del docente.
- Ningún enlace lleva a una ruta que el rol no puede abrir.
- Sin "Squad"; el docente ya no ve gráficas que no le aplican.
- También se corrigió un fallo encontrado en la verificación: al pasar el
  puntero, el ícono de cada módulo quedaba blanco sobre blanco en tema claro
  (`.bg-surface-container` con `!important`).

**A7. Acciones sin confirmación y validaciones silenciosas.**

- **Incidencias:**
  - Crear (`createIncident`) no muestra mensaje: el formulario se vacía y la
    persona no sabe si se guardó.
  - Una descripción de solo espacios pasa el `minLength` del navegador y el
    servidor la descarta en silencio, con `return`.
  - Asignar, cambiar estado y comentar tampoco avisan si algo falla.
- **Justificaciones (tutor):** aprobar, pedir información y rechazar no muestran
  aviso. Solo cambia la etiqueta de la tarjeta, que puede quedar fuera de la
  pantalla.
- **Citas (tutor):** confirmar no muestra aviso.

En cambio, sí confirman: crear cita ("Solicitud enviada…"), la respuesta del
alumno ("Respuesta enviada…") y la entrega al docente (`?delivered=1`). Conviene
aplicar ese mismo patrón en todas las acciones.
*Corregido el 6 dic:* las 13 acciones de Incidencias, Justificaciones y Citas
avisan su resultado con un aviso flotante (`components/ui/action-feedback.tsx`)
que se ve aunque la acción esté al fondo, conserva filtros y la posición de la
página, y se retira al enviar otro formulario. Las validaciones del servidor
(p. ej. descripción de solo espacios) explican qué falta. Guardia "A7/A8".

**A8. El reporte de incidencia sale con prioridad "Alta" por defecto.**
El `<select>` pone "Alta" como primera opción, así que todo reporte que no la
cambie entra como alta. El servidor usa "media" cuando falta el valor.
*Corregido el 6 dic:* el selector inicia en "Media" y cada opción explica cuándo
usarla.

### Medios (accesibilidad)

| ID | Hallazgo | Dónde | Medición |
|---|---|---|---|
| M1 | `<select>` sin nombre accesible (axe, crítico) | Filtros de Justificaciones; Equipo; asignación en Incidencias; Admin, Observatorio y Logs | 89 controles |
| M2 | Controles táctiles pequeños | Evidencias "Ver" 20×44 y "Descargar" 60×16; casillas de Preferencias de avisos 13×13 (68); filtros de Incidencias 26 px; pestañas de Equipo 28 px | 4 páginas |
| M3 | Texto menor de 11 px (`text-[10px]`, `text-[11px]`) | Admin/Logs 509 nodos; Justificaciones (tutor) 152; Admin 148; Observatorio 105 | — |
| M4 | Contraste insuficiente (4.09:1) en la leyenda de "Salud del grupo" (`opacity-70`) | Equipo (tutor) | 29 en claro, 24 en oscuro |
| M5 | `<main>` duplicado y anidado, encabezados que saltan de nivel | Admin, Observatorio, Logs | 3 páginas |
| M6 | Tabla con scroll horizontal que no se alcanza con teclado | Observatorio | 3 |
| M7 | Campo de fecha sin etiqueta (`.date-input-dark`) | Equipo (tutor) | 4 |

El resto de las páginas no tiene fallos de contraste en tema oscuro.

*M1 y M7 corregidos el 8 dic:* de los 89 controles, A2/A4 ya habían resuelto
los de Incidencias y Justificaciones. Los 40 restantes estaban en Equipo (5
selectores y 4 campos de fecha y hora), Admin (24), Avance del Proyecto (3) y
Logs (3). Equipo tiene ahora etiquetas visibles ("Alumno", "Fecha", "Inicio",
"Fin", "Fecha límite", "Docente que lo recibe"…). En las filas de Admin, cada
selector dice a quién afecta ("Estado de la cuenta de …"), y los filtros de Logs
y Avance del Proyecto llevan nombre. También se nombraron campos que solo tenían
placeholder: el código de equipo, el nombre del equipo, el aviso al grupo y la
respuesta del alumno. axe (reglas `label`, `select-name`,
`aria-input-field-name`, `button-name` y `link-name`, con los `<details>`
abiertos) da 0 en las 11 rutas para los cuatro roles, a 1280 y a 390 px. Una
guardia recorre todos los `.tsx` y falla si un campo visible depende solo del
placeholder.

*M2 corregido el 8 dic:* todos los controles miden ahora al menos 44 px:

- "Ver" y "Descargar" de las evidencias, y el botón para cerrar el visor.
- Los filtros de Incidencias, las pestañas de Justificaciones y de Equipo, y el
  enlace para volver a Equipo.
- "Abrir trámite" y la paginación en Notificaciones y en Logs.
- El botón para limpiar filtros de Logs, "Ver roadmap" y el interruptor
  compacto de tema.
- Las 68 casillas de Preferencias: la casilla mide 20 px y se toca por toda su
  etiqueta, de 44 px.
- `Button` e `Input` pasan de 40 a 44 px.
- Una regla en la capa base lleva campos y selectores a 44 px por debajo de
  768 px.

Medido a 390 px con los `<details>` abiertos en las 11 rutas y los cuatro
roles: 0 controles por debajo de 44 px (antes 235, incluidos los campos de
40-41 px). Sin desbordamiento a 320 px.

*M3 y M4 corregidos el 8 dic:* la medición en la app real encontró más de lo
registrado:

- 2 436 textos por debajo de 12 px, de cuatro fuentes:
  - 96 clases `text-[9/10/11px]` en 15 archivos.
  - Los elementos que las heredan.
  - Los ejes de las gráficas, de 8 a 11 px.
  - La etiqueta "SCORE 30 DÍAS" del medidor, a 6.9 px.
- 616 fallos de contraste en tema oscuro y 229 en claro:
  - La leyenda de Salud del grupo (`opacity-70`), con 4.09:1 en oscuro y 2.98:1
    en claro.
  - `text-zinc-500/600` sobre casi negro en Admin y Logs, con 4.12:1 y 3.96:1.
  - Los diffs de Logs en claro (`text-red-200` / `text-emerald-200`), con
    1.2–1.3:1.
  - Insignias verdes y ámbar en claro, con 4.45:1.

Cambios:

- Todo texto pasa a un mínimo de 12 px (`text-xs`) y los ejes de las gráficas
  también.
- El medidor de salud gana alto para una etiqueta legible.
- El contador de la campana crece a 20 px para su número de 12 px.
- La leyenda ya no usa opacidad; el multiplicador va entre paréntesis.
- Admin y Logs usan `zinc-400` en oscuro.
- El tema claro traduce los colores de los diffs.
- Las insignias de éxito y aviso usan el tono 800.

Remedido en las 11 rutas con los cuatro roles, con los `<details>` abiertos:
0 textos por debajo de 12 px y 0 fallos de `color-contrast` (axe) en ambos
temas. Sin desbordamiento a 320 px.

*M5 y M6 corregidos el 8 dic:* axe a 390 px, con los `<details>` abiertos,
daba 110 fallos, todos en las tres páginas de administración:

- Admin, Avance del Proyecto y Logs abrían su propio `<main>` dentro del
  `<main>` del shell (2 fallos en cada una).
- Avance del Proyecto tenía dos `h1`, ninguno `h2`, y las tarjetas en `h3`.
- Logs tenía 100 bloques de cambios con scroll propio, uno por evento.
- Avance del Proyecto tenía 3 zonas con scroll sin foco: la línea de sprints,
  la tabla de responsables y la actividad reciente.

Cambios:

- Las tres páginas usan un contenedor normal; el único `<main>` es el del shell.
- El nombre del proyecto en la cabecera pasa a `h2`, las tarjetas también, y
  las etiquetas de los KPI dejan de ser encabezados. El orden queda h1 → h2.
- Los bloques de cambios de Logs ajustan el texto en lugar de tener scroll.
- Las zonas desplazables de Avance del Proyecto y las tablas anchas de Admin y
  Logs reciben foco, borde visible y nombre ("Tabla de responsables
  (desplázala con las flechas)").

Remedido en las 11 rutas con los cuatro roles: 0 fallos en las reglas de
landmarks, `heading-order` y `scrollable-region-focusable`. Las cinco zonas
se mueven con las flechas. Sin desbordamiento a 320 px.

### Bajos (lenguaje y pulido)

- **Texto técnico visible:**
  - "Reportes guardados en `` `public.incidents` `` con semaforo por prioridad".
  - "Squad 1…6".
  - "SLA" sin explicar.
  - "Hardening de políticas RLS".
  - "Antes: null" en Logs.
  - "Score 30 días".
- **Faltan acentos:** Buzon, Titulo, Area, Descripcion, Categoria, "Justificacion
  enviada", "Abrir tramite", "Proximas citas", "Solicitar informacion",
  "Revision", "quedo pendiente de revision". Lumi y el formulario nuevo sí los
  tienen, así que la interfaz es inconsistente.
- **Lumi:**
  - Muestra el Markdown sin formato (`**Revisa tu SISE**`).
  - El panel "Cerrar y evaluar", con "5 · Muy útil" ya seleccionado, aparece
    antes de que el alumno pregunte nada.
- **Enviar justificante al docente:** un `<select>` con las 26 justificaciones
  aprobadas del equipo, sin buscador y sin distinguir las que ya se enviaron.
- **Equipos con el mismo nombre:** "Equipo tutorial" aparece 3 veces. La
  leyenda de salud ("0 ×2", "8 ×1") no se entiende sin explicación.
- **Notificaciones:** el alumno demo tiene 258 avisos sin agrupar, y la tarjeta
  "Sin leer en esta página" confunde.

*Bajos corregidos el 8 dic.* Se recorrió el texto visible de las 11 rutas con
los cuatro roles, incluidos placeholders, `aria-label` y opciones.

- **Acentos.**
  - Interfaz: 80 cadenas en 20 archivos, más las descripciones del Observatorio
    y su generador.
  - Base de datos (migración `20261208000002`):
    - Los mensajes de 6 funciones, incluido "se unió con el código".
    - Las 55 preguntas y respuestas de Lumi que no los llevaban, ahora con ¿?
      y ñ.
    - 4 tipos de aviso.
    - El texto fijo de los avisos ya guardados (203 títulos y 203 cuerpos),
      sin tocar lo que escribieron los usuarios.
  - La búsqueda de Lumi ya ignoraba acentos y ahora también ignora la
    puntuación.
  - Sin cambios: el texto de usuarios ("infromacion", "Aun no le dan
    seguimiento") y los nombres de archivo.
- **Jerga.**
  - "SLA vencido" pasa a "Fuera de plazo", y se explica el plazo: 24 h, 72 h o
    5 días según la prioridad.
  - Desaparece `public.incidents`.
  - "Score" pasa a "Puntos" e "Índice", y la leyenda dice "0 × 2 pts".
  - "Hardening de políticas RLS" pasa a "Reforzar los permisos de la base de
    datos".
  - En Logs, "Antes: null" ahora dice qué significa.
  - "Squad", "Git", "commits" y "Supabase" se quedan en Avance del Proyecto:
    es la vista técnica del equipo de desarrollo y solo la ve administración.
- **Lumi.**
  - Las respuestas se muestran con formato: negritas, listas y enlaces. No se
    interpreta HTML y solo se enlazan direcciones http(s).
  - "Terminar y calificar" aparece después de la primera pregunta, plegado y
    sin nota preelegida.
- **Enviar justificante al docente.** Tiene buscador por folio, alumno o
  título, y separa "Sin enviar" de "Ya enviados", con a quién se envió y si
  ya lo recibió.
- **Equipos.**
  - El nombre es obligatorio y no se repite para el mismo tutor.
  - Los equipos que ya se llaman igual muestran su código ("Equipo tutorial ·
    ZXPND7").
- **Notificaciones.**
  - "Sin leer en total" (38, igual que la campana) reemplaza a la tarjeta por
    página.
  - Los avisos se pueden filtrar por tipo, con su cuenta y los no leídos.
  - La lista se agrupa por día.

Verificado en la app: axe 0, sin desbordamiento a 320 px y ningún control
por debajo de 44 px en las pantallas tocadas. Lumi respondió una pregunta real
con lista y negritas.

## Lo que funciona bien

- Navegación por rol coherente. Las rutas prohibidas redirigen en lugar de
  fallar.
- El formulario nuevo de justificación: etiquetas persistentes, ayudas, límites
  de fecha y prevención de duplicados.
- Calendario de citas con días habilitados y "Solicitud enviada" al terminar.
- La respuesta del alumno a "requiere información" funciona y confirma.
- Notificaciones pone primero la bandeja, con paginación y "Marcar todas como
  leídas".
- La entrega al docente queda registrada (el fallo está solo en la bandeja).
- Tema oscuro sin problemas de contraste fuera de Equipo.
- Sin errores de JavaScript ni respuestas 5xx en los recorridos.

## Orden sugerido

Un cambio a la vez, cada uno con su guardia en `audit-regressions.test.ts`:

1. **C1 + C2:** bandeja docente y destino de sus avisos. Cierran el recorrido
   alumno → tutor → docente.
2. **A1:** desborde de Incidencias en móvil (corrección de una línea).
3. **A7 + A8:** mensajes de éxito y error en todas las acciones; prioridad
   "Media" por defecto.
4. **C4:** Lumi. Agregar la regla de 3 días a las preguntas frecuentes, prohibir
   contactos que no estén en ellas, bajar la temperatura y mostrar Markdown.
5. **A5 + A6:** en cada página la acción principal primero y las gráficas
   después; inicio por rol con "lo que te toca hoy".
6. **A2 + A4:** tarjetas compactas con detalle desplegable, cola de pendientes y
   paginación. Es el cambio que más reduce las pantallas.
7. **A3:** limpiar los registros de prueba y unificar el alcance de las cifras.
8. **C3:** permisos en la base (P0-01, P0-02, P1-04). Es indispensable antes de
   usar datos reales con más personas en la red.
9. **M1–M7 y bajos:** etiquetas de selects, tamaños táctiles, texto mínimo de
   12 px, acentos y lenguaje sin tecnicismos.

## Límites de esta revisión

No se probó:

- un lector de pantalla real ni la navegación completa con teclado;
- el zoom al 200 %;
- correo real: falta la clave de Resend, así que no se probaron confirmación de
  cuenta, recuperación de contraseña ni invitaciones de personal;
- el registro de cuentas nuevas;
- las acciones del administrador que modifican usuarios;
- la concurrencia.

La auditoría de accesibilidad automática (axe) detecta alrededor de un tercio de
los problemas WCAG; no certifica cumplimiento.
