import { NextResponse } from "next/server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type IncidentPriority = "alta" | "media" | "baja";
type IncidentStatus = "abierta" | "en_proceso" | "resuelta" | "cerrada";


const prioritySeed: Record<IncidentPriority, number> = {
  alta: 0,
  media: 0,
  baja: 0,
};

const statusSeed: Record<IncidentStatus, number> = {
  abierta: 0,
  en_proceso: 0,
  resuelta: 0,
  cerrada: 0,
};

export async function GET() {
  const supabase = await createSupabaseServerClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  // A3 (auditoria UX 2026-12-06): antes se traian todas las filas y PostgREST
  // las corta en max_rows sin avisar. incident_metrics() agrega en la base con
  // el alcance RLS de quien consulta, igual que la pagina de Incidencias.
  const { data, error } = await supabase.rpc("incident_metrics");

  if (error) {
    console.error("GET /api/incidencias/metrics", error);
    return NextResponse.json({ error: "No fue posible calcular las métricas." }, { status: 500 });
  }

  const byPriority = { ...prioritySeed };
  const byStatus = { ...statusSeed };
  const semaphore = { rojo: 0, amarillo: 0, verde: 0 };
  let total = 0;
  let overdue = 0;

  for (const row of data ?? []) {
    const count = Number(row.total);
    const priority = row.priority as IncidentPriority;
    const status = row.status as IncidentStatus;
    const active = status === "abierta" || status === "en_proceso";
    total += count;
    overdue += Number(row.overdue);
    byPriority[priority] += count;
    byStatus[status] += count;
    if (active && priority === "alta") semaphore.rojo += count;
    if (active && priority === "media") semaphore.amarillo += count;
    if (!active) semaphore.verde += count;
  }

  return NextResponse.json({
    data: {
      total,
      overdue,
      byPriority,
      byStatus,
      semaphore,
    },
  });
}