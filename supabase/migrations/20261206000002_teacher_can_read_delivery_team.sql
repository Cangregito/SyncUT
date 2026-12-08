-- C1 (auditoria UX 2026-12-06, sigue P1-01): la bandeja docente mostraba 0.
--
-- /docente lee justification_teacher_deliveries con `team:tutor_teams!inner(name)`.
-- La politica de lectura de tutor_teams solo cubria al tutor dueno, a los
-- roles admin/tutor y a los alumnos activos del equipo. El docente no podia
-- leer el equipo, el join interno descartaba la fila y la entrega desaparecia.
--
-- El docente ahora puede leer un equipo si esta vinculado a el o si recibio
-- de ese equipo alguna entrega. La segunda condicion conserva el historial
-- cuando el tutor lo desvincula despues de enviar.
--
-- La funcion es SECURITY DEFINER, como las demas de este esquema, para no
-- evaluar las politicas de tutor_team_teachers y de las entregas dentro de la
-- politica de tutor_teams (evita recursion de RLS).

CREATE OR REPLACE FUNCTION public.is_tutor_team_teacher(requested_team_id uuid, requested_teacher_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.tutor_team_teachers AS link
    WHERE link.team_id = requested_team_id
      AND link.teacher_id = requested_teacher_id
      AND link.active
  )
  OR EXISTS (
    SELECT 1
    FROM public.justification_teacher_deliveries AS delivery
    WHERE delivery.team_id = requested_team_id
      AND delivery.teacher_id = requested_teacher_id
  );
$$;

REVOKE ALL ON FUNCTION public.is_tutor_team_teacher(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_tutor_team_teacher(uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "tutor_teams_select_related" ON public.tutor_teams;
CREATE POLICY "tutor_teams_select_related"
  ON public.tutor_teams
  FOR SELECT
  TO authenticated
  USING (
    tutor_id = (SELECT auth.uid())
    OR public.has_role(ARRAY['admin', 'tutor'])
    OR public.is_active_tutor_team_member(id, (SELECT auth.uid()))
    OR public.is_tutor_team_teacher(id, (SELECT auth.uid()))
  );
