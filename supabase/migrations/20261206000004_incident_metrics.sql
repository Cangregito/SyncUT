-- A3 (auditoria UX 2026-12-06): las cifras de Incidencias se contradecian.
-- Los contadores contaban solo la lista visible (50) y las graficas una
-- muestra de 500 filas. Esta funcion agrega en la base todo lo que el usuario
-- puede ver: corre con sus permisos (SECURITY INVOKER), asi que RLS fija el
-- mismo alcance que la lista y todas las cifras salen de la misma fuente.

CREATE OR REPLACE FUNCTION public.incident_metrics()
RETURNS TABLE (
  priority public.incident_priority,
  status public.incident_status,
  total bigint,
  overdue bigint,
  age_under_2d bigint,
  age_2_to_7d bigint,
  age_7_to_14d bigint,
  age_over_14d bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    i.priority,
    i.status,
    count(*) AS total,
    count(*) FILTER (
      WHERE i.status IN ('abierta', 'en_proceso') AND i.sla_due_at < now()
    ) AS overdue,
    count(*) FILTER (WHERE now() - i.created_at < interval '2 days') AS age_under_2d,
    count(*) FILTER (
      WHERE now() - i.created_at >= interval '2 days' AND now() - i.created_at < interval '7 days'
    ) AS age_2_to_7d,
    count(*) FILTER (
      WHERE now() - i.created_at >= interval '7 days' AND now() - i.created_at < interval '14 days'
    ) AS age_7_to_14d,
    count(*) FILTER (WHERE now() - i.created_at >= interval '14 days') AS age_over_14d
  FROM public.incidents AS i
  GROUP BY i.priority, i.status;
$$;

COMMENT ON FUNCTION public.incident_metrics() IS
  'Conteos de incidencias por prioridad y estado dentro del alcance RLS de quien consulta.';

REVOKE ALL ON FUNCTION public.incident_metrics() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.incident_metrics() FROM anon;
GRANT EXECUTE ON FUNCTION public.incident_metrics() TO authenticated, service_role;
