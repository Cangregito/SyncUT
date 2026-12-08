-- Sondas de permisos de C3 (auditoria UX 2026-12-06; P0-01, P0-02, P1-04).
-- Cada prueba corre como `authenticated` con la identidad de un rol y se
-- revierte sola: no deja datos. Usa las cuentas demo y registros de la base
-- local copiada de la nube; si cambian los datos, ajusta los identificadores.
-- Uso: docker exec -i supabase_db_SyncUT psql -U postgres < scripts/c3_permission_probes.sql
-- Toda linea debe empezar con "ok". Una "FALLA" es una regresion.
\set QUIET on
\pset tuples_only on
\pset format unaligned
BEGIN;

CREATE FUNCTION pg_temp.probe(p_label text, p_expect text, p_actor uuid, p_sql text, p_setup text DEFAULT NULL)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE
  n bigint;
  v text;
  outcome text;
BEGIN
  BEGIN
    IF p_setup IS NOT NULL THEN EXECUTE p_setup; END IF;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', p_actor, 'role', 'authenticated')::text, true);
    PERFORM set_config('role', 'authenticated', true);
    IF p_sql ILIKE 'select%' THEN
      EXECUTE p_sql INTO v;
      outcome := CASE WHEN v IS NULL THEN 'RECHAZADO (devolvio null)' ELSE 'ACEPTADO' END;
    ELSE
      EXECUTE p_sql;
      GET DIAGNOSTICS n = ROW_COUNT;
      outcome := CASE WHEN n = 0 THEN 'RECHAZADO (0 filas)' ELSE 'ACEPTADO' END;
    END IF;
    RAISE EXCEPTION 'PROBE_DONE';
  EXCEPTION WHEN others THEN
    IF SQLERRM <> 'PROBE_DONE' THEN
      outcome := 'RECHAZADO: ' || left(SQLERRM, 90);
    END IF;
  END;
  RETURN CASE WHEN split_part(outcome, ' ', 1) LIKE p_expect || '%' THEN 'ok   ' ELSE 'FALLA' END
    || ' | ' || p_label || ' | esperado ' || p_expect || ' | ' || outcome;
END $$;

\set student '''00000000-0000-4000-8000-000000000101'''
\set tutor '''00000000-0000-4000-8000-000000000103'''
\set other_tutor '''9908bc8c-9a76-4328-bfc6-621ba5dbfc9a'''
\set teacher '''00000000-0000-4000-8000-000000000102'''
\set team_student '''1113f689-55da-49f7-b7e6-f2dfad0c18bc'''
\set just_pending '''4fe22a2d-6c0c-4be8-8d6b-90ed715a4298'''
\set just_other '''ab26856e-67b7-48ee-8524-dfdc85a9f878'''
\set appt '''d24cc0c6-085d-43eb-aaed-e853d32653a0'''

-- ===== Ataques (deben fallar) =====
SELECT pg_temp.probe('P0-01 alumno inserta justificacion ya aprobada', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.justifications (student_id, category, title, description, start_date, end_date, status, reviewer_id, review_notes)
            VALUES (%L, 'medical', 'Sonda', 'Sonda de permisos', current_date, current_date, 'approved', %L, 'ok')$q$, :student, :tutor));
SELECT pg_temp.probe('P0-01 alumno inserta pendiente pero con revisor', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.justifications (student_id, category, title, description, start_date, end_date, reviewer_id)
            VALUES (%L, 'medical', 'Sonda', 'Sonda de permisos', current_date, current_date, %L)$q$, :student, :tutor));
SELECT pg_temp.probe('P0-01 alumno aprueba su justificacion por UPDATE', 'RECHAZADO', :student::uuid,
  format($q$UPDATE public.justifications SET status = 'approved', reviewer_id = %L WHERE id = %L$q$, :tutor, :just_pending));
SELECT pg_temp.probe('P0-01 tutor ajeno aprueba por UPDATE', 'RECHAZADO', :other_tutor::uuid,
  format($q$UPDATE public.justifications SET status = 'approved' WHERE id = %L$q$, :just_pending));
SELECT pg_temp.probe('P0-01 tutor asignado aprueba por UPDATE directo (sin RPC)', 'RECHAZADO', :tutor::uuid,
  format($q$UPDATE public.justifications SET status = 'approved', reviewer_id = %L WHERE id = %L$q$, :tutor, :just_pending));
SELECT pg_temp.probe('P0-02 alumno completa su cita por UPDATE', 'RECHAZADO', :student::uuid,
  format($q$UPDATE public.appointments SET status = 'completada' WHERE id = %L$q$, :appt));
SELECT pg_temp.probe('P0-02 alumno suspendido cambia el motivo', 'RECHAZADO', :student::uuid,
  format($q$UPDATE public.appointments SET reason = 'cambiado por sonda' WHERE id = %L$q$, :appt),
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :student));
SELECT pg_temp.probe('P0-02 alumno suspendido pide cita', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.appointments (student_id, tutor_id, scheduled_date, starts_at, ends_at, location, reason)
            VALUES (%L, %L, current_date + 120, '07:00', '07:30', 'Cubiculo', 'Sonda de permisos')$q$, :student, :tutor),
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :student));
SELECT pg_temp.probe('P0-02 alumno suspendido envia justificacion', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.justifications (student_id, category, title, description, start_date, end_date)
            VALUES (%L, 'medical', 'Sonda', 'Sonda de permisos', current_date, current_date)$q$, :student),
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :student));
SELECT pg_temp.probe('P0-02 alumno crea cita ya confirmada', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.appointments (student_id, tutor_id, scheduled_date, starts_at, ends_at, location, reason, status)
            VALUES (%L, %L, current_date + 120, '07:00', '07:30', 'Cubiculo', 'Sonda de permisos', 'confirmada')$q$, :student, :tutor));
SELECT pg_temp.probe('P0-02 alumno pide cita a un tutor que no es el suyo', 'RECHAZADO', :student::uuid,
  format($q$INSERT INTO public.appointments (student_id, tutor_id, scheduled_date, starts_at, ends_at, location, reason)
            VALUES (%L, %L, current_date + 120, '07:00', '07:30', 'Cubiculo', 'Sonda de permisos')$q$, :student, :other_tutor));
SELECT pg_temp.probe('P0-02 tutor suspendido resuelve por RPC', 'RECHAZADO', :tutor::uuid,
  format($q$SELECT public.resolve_justification(%L, 'approved', 'sonda')::text$q$, :just_pending),
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :tutor));
SELECT pg_temp.probe('P1-04 alumno avisa "aprobada" a su tutor', 'RECHAZADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.approved', 'Aprobada', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :tutor, :just_pending));
SELECT pg_temp.probe('P1-04 tutor avisa "aprobada" de una pendiente', 'RECHAZADO', :tutor::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.approved', 'Aprobada', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :student, :just_pending));
SELECT pg_temp.probe('P1-04 alumno avisa "cita completada"', 'RECHAZADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'appointment.completed', 'Completada', 'Sonda', jsonb_build_object('appointment_id', %L))::text$q$, :tutor, :appt));
SELECT pg_temp.probe('P1-04 alumno avisa cambio de estado de cita no cancelada', 'RECHAZADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'appointment.status_changed', 'Confirmada', 'Sonda', jsonb_build_object('appointment_id', %L))::text$q$, :tutor, :appt));
SELECT pg_temp.probe('P1-04 alumno suspendido emite aviso', 'RECHAZADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.info_provided', 'Info', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :tutor, :just_pending),
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :student));

-- ===== Caminos legitimos (deben seguir funcionando) =====
SELECT pg_temp.probe('OK alumno envia justificacion como la app', 'ACEPTADO', :student::uuid,
  format($q$INSERT INTO public.justifications (student_id, category, title, description, start_date, end_date, due_date, folio, status)
            VALUES (%L, 'medical', 'Sonda', 'Sonda de permisos', current_date, current_date, current_date + 3, 'JUS-SONDA', 'pending')$q$, :student));
SELECT pg_temp.probe('OK alumno pide cita a su tutor', 'ACEPTADO', :student::uuid,
  format($q$INSERT INTO public.appointments (student_id, tutor_id, scheduled_date, starts_at, ends_at, modality, reason, location)
            VALUES (%L, %L, current_date + 120, '07:00', '07:30', 'presencial', 'Sonda de permisos', 'Cubiculo')$q$, :student, :tutor));
SELECT pg_temp.probe('OK tutor agenda cita confirmada a alumno de su equipo', 'ACEPTADO', :tutor::uuid,
  format($q$INSERT INTO public.appointments (student_id, tutor_id, scheduled_date, starts_at, ends_at, modality, location, reason, status)
            VALUES (%L, %L, current_date + 121, '07:00', '07:30', 'presencial', 'Por confirmar', 'Sonda de permisos', 'confirmada')$q$, :team_student, :tutor));
SELECT pg_temp.probe('OK alumno cancela su cita por RPC', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.change_appointment_status(%L, 'cancelada')::text$q$, :appt));
SELECT pg_temp.probe('OK tutor confirma la cita por RPC', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT public.change_appointment_status(%L, 'confirmada')::text$q$, :appt));
SELECT pg_temp.probe('OK tutor resuelve por RPC', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT coalesce(public.resolve_justification(%L, 'approved', 'sonda')::text, 'void')$q$, :just_pending));
SELECT pg_temp.probe('OK tutor avisa "aprobada" de una realmente aprobada', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.approved', 'Aprobada', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :student, :just_pending),
  format($q$UPDATE public.justifications SET status = 'approved', reviewer_id = %L WHERE id = %L$q$, :tutor, :just_pending));
SELECT pg_temp.probe('OK alumno avisa que envio su justificacion', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.submitted', 'Enviada', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :student, :just_pending));
SELECT pg_temp.probe('OK alumno avisa que respondio al revisor', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'justification.info_provided', 'Info', 'Sonda', jsonb_build_object('justification_id', %L))::text$q$, :tutor, :just_pending));
SELECT pg_temp.probe('OK alumno avisa que cancelo su cita', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'appointment.status_changed', 'Cancelada', 'Sonda', jsonb_build_object('appointment_id', %L))::text$q$, :tutor, :appt),
  format($q$UPDATE public.appointments SET status = 'cancelada' WHERE id = %L$q$, :appt));
SELECT pg_temp.probe('OK alumno avisa nueva cita a su tutor', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'appointment.created', 'Nueva', 'Sonda', jsonb_build_object('appointment_id', %L))::text$q$, :tutor, :appt));
SELECT pg_temp.probe('OK alumno comenta en el canal del equipo', 'ACEPTADO', :student::uuid,
  format($q$SELECT public.emit_notification(%L, 'tutor_team.channel_post', 'Comentario', 'Sonda', '{}'::jsonb)::text$q$, :tutor));
SELECT pg_temp.probe('OK tutor publica asignacion en el equipo', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT public.emit_notification(%L, 'tutor_team.assignment', 'Tarea', 'Sonda', '{}'::jsonb)::text$q$, :team_student));

SELECT pg_temp.probe('OK alumno responde a la solicitud de informacion (RPC)', 'ACEPTADO', :student::uuid,
  format($q$SELECT coalesce(public.respond_to_justification_info_request(%L, 'Aqui esta la informacion adicional')::text, 'void')$q$, :just_pending),
  format($q$UPDATE public.justifications SET status = 'requires_more_info', reviewer_id = %L WHERE id = %L$q$, :tutor, :just_pending));
SELECT pg_temp.probe('OK docente acusa recibo de su entrega (RPC)', 'ACEPTADO', :teacher::uuid,
  $q$SELECT coalesce(public.acknowledge_justification_delivery('753c16c1-4401-47c3-ab07-71bb48e1c35d')::text, 'void')$q$);
SELECT pg_temp.probe('OK tutor entrega justificante aprobado al docente (RPC)', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT coalesce(public.deliver_approved_justification('d6cd9424-1368-4ab4-9453-970497c905f2', %L, '6ed21708-7682-4164-8896-89d6a4a39dee')::text, 'void')$q$, :teacher));
SELECT pg_temp.probe('OK tutor registra asistencia (RPC)', 'ACEPTADO', :tutor::uuid,
  format($q$SELECT coalesce(public.record_appointment_attendance(%L, 'attended', 'sonda')::text, 'void')$q$, :appt),
  format($q$UPDATE public.appointments SET status = 'confirmada' WHERE id = %L$q$, :appt));
SELECT pg_temp.probe('NO docente suspendido acusa recibo', 'RECHAZADO', :teacher::uuid,
  $q$SELECT coalesce(public.acknowledge_justification_delivery('753c16c1-4401-47c3-ab07-71bb48e1c35d')::text, 'void')$q$,
  format($q$UPDATE public.profiles SET account_status = 'suspended' WHERE id = %L$q$, :teacher));

ROLLBACK;
