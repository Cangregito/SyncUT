# SyncUT: revisión de flujos y preparación para producción

Fecha: 11 de noviembre de 2026, zona America/Ciudad_Juarez.

**Dictamen: no liberar todavía para operación institucional con datos reales.** La plataforma tiene módulos implementados, navegación funcional y un recorrido académico que funciona mediante las funciones de base de datos. Sin embargo, hay operaciones que permiten saltarse las reglas académicas, un bloqueo real en la recepción docente y errores de recuperación que pueden dar confirmaciones falsas.

La evaluación se basa en evidencia nueva de esta revisión. Los documentos anteriores se usaron como contexto, no como prueba del estado actual.

## Alcance y entornos

- Sitio publicado: `https://syncut.click`, acceso manual y navegación con las cuatro cuentas de demostración. Se capturaron 18 combinaciones de rol/página en escritorio y móvil, además del acceso público y comprobaciones específicas.
- Supabase remoto vinculado: consultas de solo lectura a migraciones, políticas, privilegios, restricciones, triggers y diagnósticos de seguridad.
- Aplicación local: compilación de producción y ejecución en el puerto 3107. Su configuración en `apps/web/.env.local` apunta al Supabase local de Docker, no al remoto configurado en `.env.local` de la raíz.
- Base local: 58 migraciones. Pruebas de negocio y autorización dentro de transacciones finalizadas con `ROLLBACK`.
- Formulario de evidencia: prueba en navegador local con respuestas HTTP simuladas; se interceptaron todas sus escrituras a Supabase y Storage.

No se aplicaron migraciones, desplegó código, cambiaron permisos productivos ni enviaron comunicaciones de negocio. Los accesos al sitio pueden generar los eventos normales de autenticación. Las capturas y resultados detallados permanecen en `test-results/audit-2026-11-11/`, excluido de Git; contienen información visible con las cuentas autorizadas y deben tratarse como evidencia interna.

## Comprobaciones ejecutadas

| Comprobación | Resultado y límite |
|---|---|
| `pnpm --filter web test` | 63 pruebas aprobadas en 3 archivos. La mayoría verifica texto del código; no prueba una transacción real. |
| `pnpm --filter web exec tsc --noEmit --incremental false` | Correcto. No detecta los problemas ocultados por conversiones `as never` o alias de tablas/RPC. |
| `pnpm --filter web lint` | 0 errores, 1 advertencia de fuentes en `app/layout.tsx`. |
| `pnpm --filter web exec next build` | Compilación de producción correcta, Next.js 16.2.6. Se evitó el prebuild que regenera estadísticas Git. |
| Navegación publicada | Acceso correcto con estudiante, tutor, docente y administrador; 18 páginas respondieron 200. Esto no certifica sus operaciones de escritura. |
| Rutas por rol | Estudiante/docente enviados de `/admin` a su dashboard; administrador enviado de `/citas` a `/admin`. |
| Flujo SQL local | Crear equipo → unir alumno → pedir información → respuesta → aprobación → entrega → recepción docente: correcto. Cita → confirmación → asistencia: correcto. |
| Pruebas negativas SQL | Se aceptaron operaciones que debían rechazarse; detalladas abajo. Todas revertidas. |
| Script existente de accesibilidad | Pasó 4 comprobaciones: recuperación inválida, acceso demo/contraseña, formularios públicos/foco y menú móvil. Después falló por timeout buscando “Mis notificaciones” en el popover. El resto del script no se ejecutó; no se atribuye ese timeout a una causa de producto sin depurarlo. |
| Migraciones remotas | 57 de 58. Las tres de septiembre 11 ya están aplicadas. Falta `20260912000001_grant_api_roles_on_public_tables.sql`; no es correcto repetir que faltan las tres anteriores. |
| RLS remoto | Ninguna tabla ordinaria de `public` sin RLS. Tener RLS activado no significa que las políticas impongan las reglas correctas. |
| Correo | La consulta inicial mostró 650 registros `sent` y un trabajo cron activo. Eso no demuestra recepción en buzón, recuperación de cuentas ni ausencia de duplicados. |
| Dependencias | `pnpm audit --prod --json` reportó 35 alertas: 5 críticas, 16 altas, 11 moderadas y 3 bajas. El conteo del gestor no equivale a 35 vulnerabilidades explotadas o aplicables de forma independiente. |

## Hallazgos que impiden liberar

### P0-01. Un alumno puede insertar una justificación ya aprobada

**Reproducido en PostgreSQL local con rol `authenticated` y la identidad de un estudiante.** El INSERT con `status='approved'` y `reviewer_id` de un tutor fue aceptado. No pasó por `resolve_justification` ni por una revisión docente/tutoral.

La política `justifications_insert_policy` comprueba únicamente `student_id = auth.uid()`. Los privilegios y políticas remotos consultados también permiten INSERT autenticado; sus triggers/restricciones no imponen el estado inicial pendiente ni protegen estos campos de resolución.

Fuente: `supabase/migrations/20260605000003_complete_project_schema.sql:299`; `20260712000010_enforce_justification_state_machine.sql`. Evidencia: `permission-probes-local.txt`, prueba P02; `remote-policies.json` y `remote-business-guards.json`.

**Aceptación:** la base debe impedir a un alumno proporcionar estado final, revisor, resolución y fechas de revisión; las transiciones deben pasar por una operación autorizada y atómica. Añadir pruebas de inserción y actualización directa por cada rol, incluyendo un tutor ajeno. No basta esconder botones.

### P0-02. Las citas pueden modificarse evitando los RPC; la suspensión no basta

**Reproducido localmente:** el alumno cambió directamente una cita de pendiente a completada. Después de poner su perfil en `suspended` dentro de la misma transacción, todavía pudo cambiar el motivo.

La política `appointments_update_participants` autoriza por identidad de participante y no limita columnas, transiciones ni estado activo del participante. Las validaciones nuevas de los RPC no cubren ese UPDATE directo. Se confirmó la misma política en remoto; no se mutaron citas productivas.

Fuente: `supabase/migrations/20260712000019_simplify_appointment_rls.sql:14`. Evidencia: P01 y P03 en `permission-probes-local.txt`.

**Aceptación:** restringir escritura directa de campos sensibles, validar identidad/propiedad/cuenta activa dentro de las operaciones de datos y rechazar explícitamente las transiciones ajenas al rol. Probar con un JWT emitido antes de suspender la cuenta.

### P0-03. El entorno público conserva acceso de demostración y administración compartida

La pantalla pública ofrece acceso rápido de estudiante, tutor y docente. La cuenta de demostración administrativa también permite entrar manualmente en el sitio publicado con las credenciales compartidas del proyecto. Aunque ya no existe el botón público de administrador, esas credenciales siguen siendo válidas.

**Aceptación:** separar demostración y operación institucional, retirar o rotar cuentas compartidas antes de cargar información real y usar cuentas nominales con protección reforzada para gobierno. No se cambiaron credenciales durante la revisión.

### P0-04. La versión de dependencias requiere actualización de seguridad

El repositorio y el build revisados usan Next.js 16.2.6. El gestor detectó alertas aplicables por rango de versión. El aviso oficial de denegación de servicio de Server Actions incluye aplicaciones App Router con al menos una Server Action; SyncUT cumple esa condición arquitectónica. No se realizó un ataque de disponibilidad.

Hay además alertas críticas de procesamiento de imágenes y otras librerías cuya explotabilidad depende de configuración y uso. Deben clasificarse, no sumarse como ataques confirmados.

**Aceptación:** actualizar a versiones mantenidas que corrijan los avisos actuales, revisar el lockfile y repetir build, autenticación, Server Actions y pruebas de negocio. El aviso de octubre consultado fija su corrección en 16.4.1, pero esa versión mínima por aviso no sustituye la revisión completa del árbol. Fuentes oficiales: [Server Actions / DoS](https://github.com/vercel/next.js/security/advisories/GHSA-p3m5-59mp-jv5r), [procesamiento de imágenes](https://github.com/vercel/next.js/security/advisories/GHSA-2464-fhr4-w9xw).

### P1-01. La bandeja docente oculta una entrega pendiente real

**Confirmado en producción con consultas de lectura y navegador:** la consulta básica de `justification_teacher_deliveries` devuelve 1 entrega con estado `sent`; al añadir la relación de equipo sin `!inner`, la entrega sigue visible pero `team` es nulo. La consulta de la página, que usa `team:tutor_teams!inner(name)`, devuelve 0 filas. La interfaz afirma que no hay justificantes enviados.

La política de lectura de equipos admite propietario, tutor/admin y alumno miembro, pero no al docente vinculado. El `!inner` descarta la entrega antes de renderizarla. La aplicación tampoco muestra errores de consulta en esa bandeja.

Fuente: `apps/web/app/(dashboard)/docente/page.tsx:13`; política `tutor_teams_select_related`. Evidencia: `teacher-read-probe.json` y captura `15-public-teacher-docente.png`.

**Aceptación:** permitir al docente leer los datos mínimos del equipo correspondiente a su entrega, revisar las relaciones necesarias y comprobar el recorrido visual completo hasta el acuse. Una consulta fallida debe distinguirse de una bandeja legítimamente vacía.

### P1-02. “Abrir trámite” lleva al docente a una ruta que no puede usar

**Reproducido en el sitio público:** el aviso de entrega contiene identificadores de entrega y justificación. `notificationTarget` da prioridad a la justificación y genera `/justificaciones?q=...`. El proxy redirige al docente al dashboard. Nunca llega a su bandeja de recepción.

Fuente: `apps/web/app/(dashboard)/notificaciones/page.tsx:101`. Evidencia: `focused-browser.json`, `teacher_notification`.

**Aceptación:** resolver el destino por evento y rol; la entrega docente debe abrir `/docente` y localizar la entrega. Citas e incidencias también deben abrir el registro concreto, no solo la portada del módulo.

### P1-03. Confirmación falsa cuando falla el registro de evidencia

**Reproducido con navegador y respuestas simuladas sobre el build local:** se simuló éxito del alta y de la subida, pero HTTP 403 al insertar `justification_files`. El formulario se limpió y mostró “Justificacion enviada correctamente.” Se interceptaron las seis escrituras; no se creó un expediente ni se envió correo.

El formulario inicial ignora el resultado del INSERT de metadatos. La corrección de errores presente en `respondToInfoRequest` no cubre este otro formulario. Si falla la subida después de crear la solicitud, tampoco hay un recorrido claro de reparación mientras permanece pendiente.

Fuente: `apps/web/components/justifications/justification-form.tsx:180` y `:207`. Evidencia: `evidence-failure.json` y `24-local-evidence-false-success.png`.

**Aceptación:** comprobar cada resultado, informar éxito parcial de forma explícita y permitir reintentar el adjunto sobre el mismo folio, sin duplicar solicitudes. Alinear el límite anunciado de 10 MB con validaciones cliente, servidor y Storage.

### P1-04. Un alumno puede emitir un aviso de aprobación al tutor

**Reproducido localmente:** `emit_notification` aceptó un evento `justification.approved` enviado por el estudiante a su tutor. La función verifica relación entre personas y fija el actor, pero no autoriza el tipo de evento por rol ni demuestra una transición real del expediente.

Fuente: `supabase/migrations/20260911000001_harden_emit_notification.sql`. Evidencia: P05 en `golden-flow-local.txt`. La notificación y la cola local quedaron revertidas; no se enviaron mensajes.

**Aceptación:** generar los eventos sensibles dentro de la transacción de negocio o validar estrictamente evento, actor, entidad y transición. No aceptar del cliente un aviso que afirme una resolución inexistente.

## Flujos incompletos y riesgos de operación

| ID | Hallazgo actual | Cambio necesario para aceptar el flujo |
|---|---|---|
| F01 Citas | La disponibilidad visual compara fecha/inicio/fin exactos; un solapamiento parcial no se marca ocupado. La comprobación de fecha no excluye horas pasadas del mismo día. | Comparación por intervalos y zona horaria institucional, misma regla en calendario, servidor y base. |
| F02 Cierre de cita | “Completar” mueve el estado sin registrar asistencia; el formulario de asistencia solo existe mientras está confirmada. Los RPC locales de confirmación/asistencia sí funcionaron al invocarlos correctamente. | Unificar cierre y asistencia o permitir su reparación explícita; probar los caminos alternativos. |
| F03 Agenda de equipo | `scheduleStudentAppointment` usa reglas distintas: presencial, lugar “Por confirmar”, motivo mínimo diferente y sin la misma validación de fecha/disponibilidad. | Definir las excepciones legítimas para tutor y compartir las reglas básicas. |
| F04 Incidencias | El frontend trata `resuelta` y `cerrada` como finales y retorna antes de permitir pasar de resuelta a cerrada. La API y la página no guardan los mismos campos ni generan los mismos eventos. | Decidir si resolver y cerrar son pasos distintos; implementar una transición única y el mismo servicio para API/pantalla. |
| F05 Listas y métricas | Incidencias limita la lista a 50 sin navegación para el resto; en el sitio las tarjetas mostraron 49 activas mientras la gráfica resumía 248 activas de 261 registros. Son alcances distintos sin aclaración suficiente. | Paginación real y métricas con el mismo filtro/periodo, o etiquetas que expliquen el alcance. |
| F06 Lumi | La bandeja muestra 15 escalaciones pendientes y solo permite “Marcar atendida”; no ofrece abrir expediente de conversación, responder y notificar resolución. El estado de la conversación no se cierra en `resolveHandoff`. | Asignación, contexto mínimo del solicitante, atención, respuesta y resolución trazable. |
| F07 Aislamiento | Las políticas de conversaciones del chatbot y lectura de equipos conceden acceso amplio por rol staff/tutor. Las capacidades SQL de admin siguen incluyendo acciones académicas que su navegación excluye. | Acordar la matriz real por equipo, rol y estado de cuenta; probarla mediante API directa y no solo mediante menú. |
| F08 Correo | El worker reclama trabajos evitando dos reclamaciones simultáneas, pero no envía clave de idempotencia al proveedor. Una interrupción después del envío y antes de guardar `sent` puede provocar reenvío. | Idempotencia por mensaje, identificación del envío y pruebas de reintento/fallo; distinguir aceptado por proveedor de recibido por usuario. |
| F09 Gobierno | La invitación de personal usa `service_role` y actualiza perfiles directamente, incluso existentes; no pasa por el RPC normal de cambio de rol. Cambiar estado y bloquear Auth son dos operaciones separadas. | Revisar las garantías equivalentes, estados parciales y recuperación. No se ejercitaron invitaciones ni cambios productivos. |
| F10 Tipos/contratos | Hay tablas/RPC disfrazadas como otros tipos mediante casts; `PLATFORM_MODULES.allowedRoles` declara accesos que no coinciden con `roles.ts`. | Regenerar tipos y unificar el contrato efectivo de autorización. |

La prevención de traslapes SQL se basa en una consulta dentro de un trigger; no se encontró una restricción de exclusión en el catálogo consultado. La resistencia a dos reservas simultáneas **no se probó** y debe verificarse antes de aceptar concurrencia.

## Recorrido visual y accesibilidad

Las imágenes aceptadas se encuentran en el [informe visual local](../test-results/audit-2026-11-11/RECORRIDO_VISUAL.md). Cada imagen incluida se abrió e inspeccionó durante esta revisión.

| Paso | Recorrido | Estado general |
|---|---|---|
| 1 | Acceso por rol | Funciona; el acceso demo debe separarse de producción. |
| 2 | Inicio y equipo tutorial | Navegables; el inicio prioriza estadísticas y tarjetas genéricas sobre la siguiente tarea individual. Crear/unir equipo pasó en SQL local. |
| 3 | Solicitud y evidencia | Parcial: falso éxito reproducido en el formulario inicial. |
| 4 | Revisión del tutor | RPC de pedir información, responder y aprobar funciona; las escrituras directas permiten evadirlo. |
| 5 | Entrega y recepción docente | Bloqueado en la pantalla pública por la consulta relacionada; el aviso redirige al dashboard. |
| 6 | Agenda y asistencia | Navegables y RPC funcionales; quedan reglas de horario y cierre incoherentes. |
| 7 | Incidencias | Parcial; desbordamiento estable de 462 px en viewport de 390 px, paginación incompleta y cierre por definir. |
| 8 | Lumi y atención humana | Chat/FAQ visibles; cierre humano incompleto. No se envió una pregunta nueva ni se evaluó la precisión actual del modelo. |
| 9 | Gobernanza | Acceso y navegación funcionan; no se probaron altas/cambios reales. El observatorio generó un error de hidratación React #418. |

**Corrección de una observación preliminar:** Equipo Tutorial midió 639 px inmediatamente después de redimensionar desde escritorio. Al cargar directamente en móvil y esperar el render estable, midió 390 px. No se considera un fallo persistente confirmado. En Incidencias sí se repitió el desbordamiento estable de 462 px.

Fortalezas visibles: navegación diferenciada, etiquetas persistentes en el formulario nuevo, estados y folios reconocibles, tema claro legible en las capturas y menú móvil que superó las comprobaciones de foco/Escape del script local. Falta completar teclado, lectores de pantalla, todos los contrastes y zoom. No se certifica cumplimiento WCAG.

## Estado remoto y límites

- Las políticas, privilegios y triggers remotos se inspeccionaron; las pruebas que mutan reglas de negocio se realizaron solamente en local. Las conclusiones de exposición remota se basan en la coincidencia de los controles consultados, no en modificar datos productivos.
- El asesor de Supabase devolvió 4 advertencias de `search_path`, 27 sobre funciones `SECURITY DEFINER` ejecutables por `anon`, 30 sobre las ejecutables por `authenticated` y protección de contraseñas filtradas desactivada. Una función ejecutable no implica por sí sola un acceso indebido: se debe revisar su validación interna.
- La CLI de Vercel pidió autenticarse; se canceló ese inicio. Por ello no se certificaron variables, ID/commit exacto del despliegue, protección de ramas ni políticas de despliegue desde Vercel. El sitio público sí se revisó en navegador.
- No se realizó alta de correo institucional, recuperación completa por correo, invitación de personal, carga real de evidencia en remoto, envío nuevo de correo, carga concurrente, restauración de backup ni prueba de caída del proveedor. Son pendientes de aceptación, no resultados aprobados.
- El documento de infraestructura propone operación y respaldos; su existencia no prueba que esas medidas estén instaladas. La guía oficial también exige revisar seguridad, carga y disponibilidad: [checklist de producción de Supabase](https://supabase.com/docs/guides/deployment/going-into-prod).

## Orden de corrección y puerta de salida

1. **Seguridad de datos:** cerrar P0-01/P0-02 y P1-04 con políticas, privilegios y operaciones atómicas; probar acceso directo, roles ajenos y cuentas suspendidas. Separar las cuentas demo y actualizar dependencias.
2. **Recorrido académico:** corregir la bandeja docente y su aviso; resolver fallos parciales de evidencia, cierre/asistencia y flujo de incidencia. Probar un caso completo en staging desde alumno hasta acuse docente, incluyendo errores y reintentos.
3. **Operación:** sincronizar migraciones revisadas, comprobar correo/auth reales, idempotencia, monitoreo, alertas, backups y restauración; definir cuentas nominales y responsables.
4. **Experiencia y mantenimiento:** resolver overflow de incidencias, paginar listas, completar la atención humana, actualizar tipos y añadir las pruebas de comportamiento/RLS al CI.

La liberación debe exigir cero fallos de autorización reproducidos, recorridos completos sin confirmaciones falsas, recuperación probada y criterios de capacidad/operación acordados. No resulta defendible asignar un porcentaje de “listo” a partir de compilación, commits o número de pantallas.
