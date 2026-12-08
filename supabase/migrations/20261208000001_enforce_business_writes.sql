-- C3 (auditoria UX 2026-12-06), que retoma P0-01, P0-02 y P1-04 de
-- AUDITORIA_PRODUCCION_2026-11-11: desde la consola del navegador un alumno
-- podia insertar una justificacion ya aprobada, completar su cita por UPDATE
-- directo y avisar a su tutor de una aprobacion inexistente. Una cuenta
-- suspendida seguia escribiendo con su JWT vigente.
--
-- Principio: los cambios de estado solo pasan por las RPC (SECURITY DEFINER),
-- que ya validan rol, propiedad y transicion. Los clientes conservan unicamente
-- el INSERT inicial, acotado a su forma legitima. Ninguna cuenta inactiva
-- escribe, aunque su token siga vigente.

-- 1. Cuenta activa en cada escritura de negocio -----------------------------

CREATE OR REPLACE FUNCTION public.require_active_actor()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Sin auth.uid() es el servicio o un proceso interno: no aplica.
  IF auth.uid() IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid() AND p.account_status = 'active'
  ) THEN
    RAISE EXCEPTION 'Tu cuenta no esta activa.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.require_active_actor() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_require_active_actor ON public.justifications;
CREATE TRIGGER trg_require_active_actor
  BEFORE INSERT OR UPDATE ON public.justifications
  FOR EACH ROW EXECUTE FUNCTION public.require_active_actor();

DROP TRIGGER IF EXISTS trg_require_active_actor ON public.appointments;
CREATE TRIGGER trg_require_active_actor
  BEFORE INSERT OR UPDATE ON public.appointments
  FOR EACH ROW EXECUTE FUNCTION public.require_active_actor();

DROP TRIGGER IF EXISTS trg_require_active_actor ON public.justification_teacher_deliveries;
CREATE TRIGGER trg_require_active_actor
  BEFORE INSERT OR UPDATE ON public.justification_teacher_deliveries
  FOR EACH ROW EXECUTE FUNCTION public.require_active_actor();

-- 2. Justificaciones (P0-01) -------------------------------------------------

-- El alumno solo crea solicitudes pendientes, sin revisor ni resolucion.
DROP POLICY IF EXISTS justifications_insert_policy ON public.justifications;
CREATE POLICY justifications_insert_policy ON public.justifications
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = (SELECT auth.uid())
    AND public.has_role(ARRAY['student'])
    AND status = 'pending'
    AND reviewer_id IS NULL
    AND review_notes IS NULL
  );

-- La fecha de envio la pone la base, no el cliente.
CREATE OR REPLACE FUNCTION public.set_justification_tracking_fields()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.submitted_at IS NULL OR auth.uid() IS NOT NULL THEN
    NEW.submitted_at := now();
  END IF;

  IF NEW.due_date IS NULL THEN
    NEW.due_date := NEW.submitted_at::date + 3;
  END IF;

  IF NEW.folio IS NULL OR NEW.folio = '' THEN
    NEW.folio := 'JUS-' || to_char(NEW.submitted_at, 'YYYYMMDD') || '-' || upper(substr(NEW.id::text, 1, 8));
  END IF;

  RETURN NEW;
END;
$$;

-- Resolver, pedir informacion y responder pasan por resolve_justification y
-- respond_to_justification_info_request. Ningun cliente actualiza la fila.
DROP POLICY IF EXISTS justifications_update_policy ON public.justifications;
REVOKE UPDATE ON public.justifications FROM anon, authenticated;

-- 3. Citas (P0-02) -----------------------------------------------------------

-- Vinculo tutorial vigente: asignacion activa o alumno activo en un equipo del
-- tutor. SECURITY DEFINER para no depender de lo que RLS deja leer a cada rol.
CREATE OR REPLACE FUNCTION public.has_tutoring_link(p_tutor_id uuid, p_student_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tutorship_assignments a
    WHERE a.tutor_id = p_tutor_id AND a.student_id = p_student_id AND a.status = 'active'
  ) OR EXISTS (
    SELECT 1
    FROM public.tutor_team_members m
    JOIN public.tutor_teams t ON t.id = m.team_id
    WHERE t.tutor_id = p_tutor_id AND m.student_id = p_student_id AND m.status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.has_tutoring_link(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_tutoring_link(uuid, uuid) TO authenticated, service_role;

-- El alumno solicita (pendiente) a su tutor. El tutor agenda pendiente o
-- confirmada a sus alumnos. Administracion conserva el alta operativa.
DROP POLICY IF EXISTS appointments_insert_participants ON public.appointments;
CREATE POLICY appointments_insert_participants ON public.appointments
  FOR INSERT TO authenticated
  WITH CHECK (
    (
      student_id = (SELECT auth.uid())
      AND public.has_role(ARRAY['student'])
      AND status = 'pendiente'
      AND public.has_tutoring_link(tutor_id, student_id)
    )
    OR (
      tutor_id = (SELECT auth.uid())
      AND public.has_role(ARRAY['tutor'])
      AND status IN ('pendiente', 'confirmada')
      AND public.has_tutoring_link(tutor_id, student_id)
    )
    OR (
      public.has_role(ARRAY['admin'])
      AND status IN ('pendiente', 'confirmada')
    )
  );

-- Confirmar, completar, cancelar y registrar asistencia pasan por
-- change_appointment_status y record_appointment_attendance.
DROP POLICY IF EXISTS appointments_update_participants ON public.appointments;
REVOKE UPDATE ON public.appointments FROM anon, authenticated;

-- 4. Avisos (P1-04) ----------------------------------------------------------

CREATE OR REPLACE FUNCTION public.emit_notification(
  p_user_id uuid,
  p_event_type text,
  p_title text,
  p_body text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_triggered_by uuid DEFAULT auth.uid()
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  event_channel text;
  pref_in_app boolean;
  pref_email boolean;
  target_email text;
  notification_id uuid;
  email_queue_id uuid;
  actor_id uuid;
  actor_role text;
  record_ok boolean := true;
  -- Lo que un alumno o un docente pueden avisar por si mismos. Tutor y
  -- administracion emiten el resto, siempre que el registro lo respalde.
  student_events constant text[] := ARRAY[
    'justification.submitted', 'justification.created', 'justification.file_added',
    'justification.info_provided', 'appointment.created', 'appointment.requested',
    'appointment.status_changed', 'appointment.cancelled', 'incident.created',
    'incident.comment_added', 'chatbot.handoff_created', 'tutor_team.joined',
    'tutor_team.channel_post'
  ];
  teacher_events constant text[] := ARRAY[
    'justification.teacher_received', 'tutor_team.channel_post', 'chatbot.handoff_created'
  ];
BEGIN
  actor_id := auth.uid();

  IF actor_id IS NULL THEN
    RAISE EXCEPTION 'Usuario no autenticado.';
  END IF;

  SELECT p.role::text INTO actor_role
  FROM public.profiles p
  WHERE p.id = actor_id AND p.account_status = 'active';

  IF actor_role IS NULL THEN
    RAISE EXCEPTION 'Tu cuenta no esta activa.' USING ERRCODE = '42501';
  END IF;

  IF (actor_role = 'student' AND NOT p_event_type = ANY (student_events))
     OR (actor_role = 'teacher' AND NOT p_event_type = ANY (teacher_events)) THEN
    RAISE EXCEPTION 'Tu rol no puede emitir el aviso %.', p_event_type USING ERRCODE = '42501';
  END IF;

  -- Un aviso que afirma un estado tiene que coincidir con el registro real.
  CASE
    WHEN p_event_type IN ('justification.approved', 'justification.rejected', 'justification.requires_more_info') THEN
      record_ok := EXISTS (
        SELECT 1 FROM public.justifications j
        WHERE j.id = (p_metadata ->> 'justification_id')::uuid
          AND j.status::text = split_part(p_event_type, '.', 2)
          AND j.student_id = p_user_id
      );
    WHEN p_event_type IN ('appointment.confirmed', 'appointment.completed', 'appointment.cancelled') THEN
      record_ok := EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.id = (p_metadata ->> 'appointment_id')::uuid
          AND a.status::text = CASE p_event_type
            WHEN 'appointment.confirmed' THEN 'confirmada'
            WHEN 'appointment.completed' THEN 'completada'
            ELSE 'cancelada'
          END
          AND actor_id IN (a.student_id, a.tutor_id, CASE WHEN actor_role = 'admin' THEN actor_id END)
      );
    WHEN p_event_type = 'appointment.attendance_recorded' THEN
      record_ok := EXISTS (
        SELECT 1 FROM public.appointment_attendance aa
        WHERE aa.appointment_id = (p_metadata ->> 'appointment_id')::uuid
      );
    WHEN p_event_type IN ('incident.resolved', 'incident.closed') THEN
      record_ok := EXISTS (
        SELECT 1 FROM public.incidents i
        WHERE i.id = (p_metadata ->> 'incident_id')::uuid
          AND i.status::text = CASE p_event_type WHEN 'incident.resolved' THEN 'resuelta' ELSE 'cerrada' END
      );
    ELSE
      NULL;
  END CASE;

  -- Lo que el alumno avisa tiene que ser suyo; de una cita solo puede
  -- avisar la cancelacion, que es el unico cambio que hace.
  IF record_ok AND actor_role = 'student' THEN
    CASE
      WHEN p_event_type LIKE 'justification.%' THEN
        record_ok := EXISTS (
          SELECT 1 FROM public.justifications j
          WHERE j.id = (p_metadata ->> 'justification_id')::uuid AND j.student_id = actor_id
        );
      WHEN p_event_type IN ('appointment.created', 'appointment.requested') THEN
        record_ok := EXISTS (
          SELECT 1 FROM public.appointments a
          WHERE a.id = (p_metadata ->> 'appointment_id')::uuid AND a.student_id = actor_id
        );
      WHEN p_event_type = 'appointment.status_changed' THEN
        record_ok := EXISTS (
          SELECT 1 FROM public.appointments a
          WHERE a.id = (p_metadata ->> 'appointment_id')::uuid
            AND a.student_id = actor_id
            AND a.status = 'cancelada'
        );
      ELSE
        NULL;
    END CASE;
  END IF;

  IF NOT record_ok THEN
    RAISE EXCEPTION 'El aviso % no coincide con el registro.', p_event_type USING ERRCODE = '42501';
  END IF;

  -- El actor nunca se acepta desde el parametro: se ignora p_triggered_by.
  IF NOT public.can_notify_user(p_user_id) THEN
    RAISE WARNING 'emit_notification: % no puede notificar a %', actor_id, p_user_id;
    RETURN NULL;
  END IF;

  SELECT channel INTO event_channel
  FROM public.notification_event_types
  WHERE slug = p_event_type;

  IF event_channel IS NULL THEN
    RAISE EXCEPTION 'Tipo de evento de notificacion no existe: %', p_event_type;
  END IF;

  SELECT
    COALESCE(np.in_app, event_channel IN ('in_app', 'both')),
    COALESCE(np.email, event_channel IN ('email', 'both')),
    pr.email
  INTO pref_in_app, pref_email, target_email
  FROM public.profiles pr
  LEFT JOIN public.notification_preferences np
    ON np.user_id = pr.id
   AND np.event_type = p_event_type
  WHERE pr.id = p_user_id;

  IF target_email IS NULL THEN
    RAISE EXCEPTION 'Usuario destino no existe.';
  END IF;

  IF pref_in_app AND event_channel IN ('in_app', 'both') THEN
    INSERT INTO public.notifications (user_id, event_type, title, body, metadata)
    VALUES (p_user_id, p_event_type, p_title, p_body, COALESCE(p_metadata, '{}'::jsonb))
    RETURNING id INTO notification_id;
  END IF;

  IF pref_email AND event_channel IN ('email', 'both') THEN
    INSERT INTO public.email_queue (user_id, to_email, subject, template_slug, template_data)
    VALUES (
      p_user_id,
      target_email,
      p_title,
      replace(p_event_type, '.', '-'),
      jsonb_build_object(
        'title', p_title,
        'body', p_body,
        'metadata', COALESCE(p_metadata, '{}'::jsonb)
      )
    )
    RETURNING id INTO email_queue_id;
  END IF;

  INSERT INTO public.notification_logs (
    event_type,
    user_id,
    notification_id,
    email_queue_id,
    triggered_by,
    payload
  )
  VALUES (
    p_event_type,
    p_user_id,
    notification_id,
    email_queue_id,
    actor_id,
    jsonb_build_object(
      'title', p_title,
      'body', p_body,
      'metadata', COALESCE(p_metadata, '{}'::jsonb)
    )
  );

  RETURN notification_id;
END;
$function$;
