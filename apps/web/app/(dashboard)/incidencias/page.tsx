import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Tables } from "@plataforma/types";

import { DonutChart } from "@/components/charts/donut-chart";
import { StackedBar } from "@/components/charts/stacked-bar";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { finishAction } from "@/lib/action-feedback";
import { requireProfile } from "@/lib/auth/session";
import { SubmitButton } from "@/components/forms/submit-button";
import { hasPermission, ROLE_LABELS, toUserRole } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Priority = Tables<"incidents">["priority"];
type IncidentStatus = Tables<"incidents">["status"];

type ProfileSummary = {
  full_name: string | null;
  email: string;
};

type IncidentRow = Tables<"incidents"> & {
  reporter: ProfileSummary | null;
  assignee: ProfileSummary | null;
  related_teacher?: ProfileSummary | null;
  related_student?: ProfileSummary | null;
};

type IncidentCommentRow = Tables<"incident_comments"> & {
  author: ProfileSummary | null;
};

type IncidentAuditRow = Tables<"incident_audit_events"> & {
  actor: ProfileSummary | null;
  assignee: ProfileSummary | null;
};

type StaffProfile = Pick<Tables<"profiles">, "id" | "full_name" | "email" | "role">;
type IncidentCategory = NonNullable<Tables<"incidents">["category"]>;

const priorityLabels: Record<Priority, string> = {
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

const statusLabels: Record<IncidentStatus, string> = {
  abierta: "Abierta",
  en_proceso: "En proceso",
  resuelta: "Resuelta",
  cerrada: "Cerrada",
};

const categoryLabels: Record<IncidentCategory, string> = {
  academica: "Académica",
  tecnica: "Técnica",
  administrativa: "Administrativa",
  bienestar: "Bienestar",
  seguridad: "Seguridad",
};

function isPriority(value: string | undefined): value is Priority {
  return value === "alta" || value === "media" || value === "baja";
}

function isIncidentStatus(value: string | undefined): value is IncidentStatus {
  return value === "abierta" || value === "en_proceso" || value === "resuelta" || value === "cerrada";
}

function isIncidentCategory(value: string | undefined): value is IncidentCategory {
  return value === "academica" || value === "tecnica" || value === "administrativa" || value === "bienestar" || value === "seguridad";
}

function getSlaState(dueAt: string | null, status: IncidentStatus) {
  if (!dueAt || ["resuelta", "cerrada"].includes(status)) return "neutral";
  return Date.parse(dueAt) < Date.now() ? "overdue" : "active";
}

const INCIDENT_PAGE_SIZE = 15;

const auditEventLabels: Record<string, string> = {
  created: "Registrada",
  assigned: "Asignada",
  status_changed: "Cambio de estado",
  priority_changed: "Cambio de prioridad",
  resolved: "Resuelta",
  closed: "Cerrada",
  comment_added: "Comentario",
};

const priorityChipClass: Record<Priority, string> = {
  alta: "border-error/50 text-error",
  media: "border-[var(--chart-amber)] text-on-surface",
  baja: "border-outline-variant text-on-surface-variant",
};

function isUsefulText(value: string, minLength: number) {
  return value.trim().replace(/\s+/g, " ").length >= minLength;
}

// A7 (auditoria UX 2026-12-06): cada salida de estas acciones avisa que paso.
// Antes terminaban con `return` en silencio y el formulario solo se vaciaba.
function incidentFeedback(kind: "exito" | "error", message: string): Promise<never> {
  return finishAction("/incidencias", kind, message);
}

async function createIncident(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (profile.role !== "student") {
    await incidentFeedback("error", "Solo los alumnos pueden reportar incidencias.");
  }

  const supabase = await createSupabaseServerClient();

  const title = String(formData.get("title") ?? "").trim();
  const area = String(formData.get("area") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const priorityValue = String(formData.get("priority") ?? "media");
  const priority = isPriority(priorityValue) ? priorityValue : "media";
  const categoryValue = String(formData.get("category") ?? "academica");
  const category = isIncidentCategory(categoryValue) ? categoryValue : "academica";
  const teamId = String(formData.get("team_id") ?? "");
  const relatedTeacherId = String(formData.get("related_teacher_id") ?? "") || null;
  const relatedStudentId = String(formData.get("related_student_id") ?? "") || null;

  if (!teamId) {
    await incidentFeedback("error", "Primero debes unirte a un equipo tutorial para reportar una incidencia.");
  }
  if (!isUsefulText(title, 5)) {
    await incidentFeedback("error", "Escribe un título de al menos 5 caracteres.");
  }
  if (!isUsefulText(area, 3)) {
    await incidentFeedback("error", "Indica el área afectada (al menos 3 caracteres).");
  }
  if (!isUsefulText(description, 15)) {
    await incidentFeedback("error", "Describe lo que pasó en al menos 15 caracteres; los espacios no cuentan.");
  }

  const { data: incident, error: insertError } = await supabase
    .from("incidents")
    .insert({
      reported_by: profile.id,
      title,
      area,
      description,
      priority,
      category,
      team_id: teamId,
      related_teacher_id: relatedTeacherId,
      related_student_id: relatedStudentId,
    } as never)
    .select("id")
    .single();

  if (insertError || !incident) {
    console.error("createIncident", insertError);
    await incidentFeedback("error", "No pudimos registrar la incidencia. Revisa los datos e intenta de nuevo.");
  }

  await supabase.from("incident_audit_events").insert({
    incident_id: incident!.id,
    actor_id: profile.id,
    event_type: "created",
    to_status: "abierta",
    to_priority: priority,
    note: "Incidencia registrada desde el portal.",
  });
  await supabase.rpc("emit_notification", {
    p_user_id: profile.id,
    p_event_type: "incident.created",
    p_title: "Incidencia registrada",
    p_body: `Tu reporte "${title}" fue registrado con prioridad ${priorityLabels[priority]}.`,
    p_metadata: {
      incident_id: incident!.id,
      priority,
    },
    p_triggered_by: profile.id,
  });

  revalidatePath("/incidencias");
  revalidatePath("/dashboard");
  await incidentFeedback("exito", `Incidencia "${title}" registrada con prioridad ${priorityLabels[priority].toLowerCase()}. Aparece en tu lista.`);
}

async function assignIncident(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (!hasPermission(profile.role, "incidents:assign")) {
    await incidentFeedback("error", "Tu rol no puede asignar incidencias.");
  }

  const supabase = await createSupabaseServerClient();
  const incidentId = String(formData.get("incident_id") ?? "");
  const assignedTo = String(formData.get("assigned_to") ?? "");

  if (!incidentId) {
    await incidentFeedback("error", "No encontramos la incidencia.");
  }
  if (!assignedTo) {
    await incidentFeedback("error", "Elige a quién asignar la incidencia.");
  }

  const { data: incident } = await supabase
    .from("incidents")
    .select("reported_by, assigned_to, title, status")
    .eq("id", incidentId)
    .maybeSingle();

  if (!incident) {
    await incidentFeedback("error", "No encontramos la incidencia o ya no tienes acceso a ella.");
  }
  if (["resuelta", "cerrada"].includes(incident!.status)) {
    await incidentFeedback("error", "La incidencia ya está resuelta o cerrada; no se puede reasignar.");
  }

  const { error } = await supabase
    .from("incidents")
    .update({
      assigned_to: assignedTo,
      status: "en_proceso",
      first_response_at: new Date().toISOString(),
    })
    .eq("id", incidentId);

  if (error) {
    console.error("assignIncident", error);
    await incidentFeedback("error", "No pudimos asignar la incidencia. Intenta de nuevo.");
  }

  await supabase.from("incident_audit_events").insert({
    incident_id: incidentId,
    actor_id: profile.id,
    event_type: "assigned",
    from_status: "abierta",
    to_status: "en_proceso",
    assigned_to: assignedTo,
    note: "Incidencia asignada para seguimiento.",
  });

  await supabase.rpc("emit_notification", {
    p_user_id: assignedTo,
    p_event_type: "incident.assigned",
    p_title: "Incidencia asignada",
    p_body: `Se te asignó el reporte "${incident!.title}".`,
    p_metadata: {
      incident_id: incidentId,
    },
    p_triggered_by: profile.id,
  });

  revalidatePath("/incidencias");
  revalidatePath("/dashboard");
  await incidentFeedback("exito", `"${incident!.title}" quedó asignada y en proceso.`);
}

async function updateIncidentStatus(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");
  const resolutionSummary = String(formData.get("resolution_summary") ?? "").trim();

  if (!id || !isIncidentStatus(status)) {
    await incidentFeedback("error", "Acción no válida para esta incidencia.");
  }
  const nextStatus = status as IncidentStatus;

  const { data: incident } = await supabase
    .from("incidents")
    .select("reported_by, assigned_to, status, title")
    .eq("id", id)
    .maybeSingle();

  if (!incident) {
    await incidentFeedback("error", "No encontramos la incidencia o ya no tienes acceso a ella.");
  }

  if (["resuelta", "cerrada"].includes(incident!.status)) {
    await incidentFeedback("error", "La incidencia ya está resuelta o cerrada.");
  }

  const canResolveByPermission = hasPermission(profile.role, "incidents:resolve");
  const { data: tutorAssignment } = profile.role === "tutor"
    ? await supabase
        .from("tutorship_assignments")
        .select("id")
        .eq("tutor_id", profile.id)
        .eq("student_id", incident!.reported_by)
        .eq("status", "active")
        .maybeSingle()
    : { data: null };
  const canCloseAsDirectTutor = profile.role === "tutor" && nextStatus === "cerrada" && Boolean(tutorAssignment);

  if (!canResolveByPermission && !canCloseAsDirectTutor) {
    await incidentFeedback("error", "Tu rol no puede cambiar esta incidencia a ese estado.");
  }

  if (["resuelta", "cerrada"].includes(nextStatus) && !isUsefulText(resolutionSummary, 15)) {
    await incidentFeedback("error", "Escribe un resumen de resolución de al menos 15 caracteres antes de resolver o cerrar.");
  }

  const { error } = await supabase
    .from("incidents")
    .update({
      status: nextStatus,
      updated_at: new Date().toISOString(),
      resolved_at: ["resuelta", "cerrada"].includes(nextStatus) ? new Date().toISOString() : null,
      closed_at: nextStatus === "cerrada" ? new Date().toISOString() : null,
      resolution_summary: ["resuelta", "cerrada"].includes(nextStatus) ? resolutionSummary : null,
    })
    .eq("id", id);

  if (error) {
    console.error("updateIncidentStatus", error);
    await incidentFeedback("error", "No pudimos actualizar la incidencia. Intenta de nuevo.");
  }

  await supabase.from("incident_audit_events").insert({
    incident_id: id,
    actor_id: profile.id,
    event_type: nextStatus === "resuelta" ? "resolved" : nextStatus === "cerrada" ? "closed" : "status_changed",
    from_status: incident!.status,
    to_status: nextStatus,
    note: resolutionSummary || `Cambio de estado a ${statusLabels[nextStatus]}.`,
  });
  const targetUserId = profile.id === incident!.reported_by ? incident!.assigned_to : incident!.reported_by;
  if (targetUserId) {
    await supabase.rpc("emit_notification", {
      p_user_id: targetUserId,
      p_event_type: nextStatus === "resuelta" ? "incident.resolved" : nextStatus === "cerrada" ? "incident.closed" : "incident.status_changed",
      p_title: `Incidencia ${statusLabels[nextStatus].toLowerCase()}`,
      p_body: `El reporte "${incident!.title}" cambió a ${statusLabels[nextStatus]}.`,
      p_metadata: {
        incident_id: id,
        from_status: incident!.status,
        to_status: nextStatus,
      },
      p_triggered_by: profile.id,
    });
  }

  revalidatePath("/incidencias");
  revalidatePath("/dashboard");
  await incidentFeedback("exito", `"${incident!.title}" ahora está ${statusLabels[nextStatus].toLowerCase()}.`);
}

async function createIncidentComment(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const incidentId = String(formData.get("incident_id") ?? "");
  const comment = String(formData.get("comment") ?? "").trim();

  if (!incidentId) {
    await incidentFeedback("error", "No encontramos la incidencia.");
  }
  if (!comment) {
    await incidentFeedback("error", "Escribe el comentario antes de enviarlo.");
  }

  const { data: visibleIncident } = await supabase
    .from("incidents")
    .select("reported_by, assigned_to, title")
    .eq("id", incidentId)
    .maybeSingle();

  const canComment =
    visibleIncident &&
    (visibleIncident.reported_by === profile.id ||
      hasPermission(profile.role, "incidents:comment") ||
      hasPermission(profile.role, "incidents:resolve"));

  if (!canComment) {
    await incidentFeedback("error", "No puedes comentar en esta incidencia.");
  }

  const { error } = await supabase.from("incident_comments").insert({
    incident_id: incidentId,
    author_id: profile.id,
    comment,
  });

  if (error) {
    console.error("createIncidentComment", error);
    await incidentFeedback("error", "No pudimos guardar el comentario. Intenta de nuevo.");
  }

  await supabase.from("incident_audit_events").insert({
    incident_id: incidentId,
    actor_id: profile.id,
    event_type: "comment_added",
    note: comment,
  });

  const targetUserId = profile.id === visibleIncident!.reported_by
    ? visibleIncident!.assigned_to
    : visibleIncident!.reported_by;

  if (targetUserId) {
    await supabase.rpc("emit_notification", {
      p_user_id: targetUserId,
      p_event_type: "incident.comment_added",
      p_title: "Nuevo comentario en incidencia",
      p_body: `Se agregó seguimiento al reporte "${visibleIncident!.title}".`,
      p_metadata: {
        incident_id: incidentId,
      },
      p_triggered_by: profile.id,
    });
  }

  revalidatePath("/incidencias");
  await incidentFeedback("exito", "Comentario agregado al seguimiento.");
}

export default async function IncidenciasPage({
  searchParams,
}: {
  searchParams: Promise<{ priority?: string; status?: string; sla?: string; pagina?: string; exito?: string; error?: string; aviso?: string }>;
}) {
  const profile = await requireProfile();
  if (profile.role === "teacher") redirect("/docente");
  const params = await searchParams;
  const supabase = await createSupabaseServerClient();
  const canCreateIncident = profile.role === "student";
  const canAssignIncident = hasPermission(profile.role, "incidents:assign");
  const canResolveIncident = hasPermission(profile.role, "incidents:resolve");
  const canCommentIncident =
    hasPermission(profile.role, "incidents:comment") ||
    canAssignIncident ||
    canResolveIncident;

  let query = supabase
    .from("incidents")
    .select(`
      id,
      reported_by,
      assigned_to,
      title,
      area,
      category,
      description,
      priority,
      status,
      sla_due_at,
      first_response_at,
      resolution_summary,
      created_at,
      updated_at,
      resolved_at,
      closed_at,
      team_id,
      related_teacher_id,
      related_student_id,
      reporter:profiles!incidents_reported_by_fkey(full_name,email),
      assignee:profiles!incidents_assigned_to_fkey(full_name,email),
      related_teacher:profiles!incidents_related_teacher_id_fkey(full_name,email),
      related_student:profiles!incidents_related_student_id_fkey(full_name,email)
    `, { count: "exact" })
    .order("created_at", { ascending: false });

  // A2 (auditoria UX 2026-12-06): la lista se cortaba en 50 sin avisar y "SLA
  // vencido" se filtraba despues del corte. Ahora todo filtra en la base y se
  // pagina.
  const nowIso = new Date().toISOString();
  const filters = {
    priority: isPriority(params.priority) ? params.priority : undefined,
    status: isIncidentStatus(params.status) ? params.status : undefined,
    sla: params.sla === "vencidas" ? "vencidas" : undefined,
  };

  if (filters.priority) {
    query = query.eq("priority", filters.priority);
  }

  if (filters.status) {
    query = query.eq("status", filters.status);
  }

  if (filters.sla) {
    query = query.in("status", ["abierta", "en_proceso"]).lt("sla_due_at", nowIso);
  }

  const requestedPage = Math.max(1, Number.parseInt(params.pagina ?? "1", 10) || 1);
  const { data, error, count } = await query.range(
    (requestedPage - 1) * INCIDENT_PAGE_SIZE,
    requestedPage * INCIDENT_PAGE_SIZE - 1,
  );
  // Pasado el final, PostgREST responde 416 (PGRST103) sin conteo; el total
  // viene en el detalle ("... there are only N rows").
  const pastLastPage = error?.code === "PGRST103";
  const totalIncidents = pastLastPage
    ? Number(/only (\d+) rows/.exec(error?.details ?? "")?.[1] ?? 0)
    : count ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalIncidents / INCIDENT_PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);
  if (pastLastPage || (totalIncidents > 0 && requestedPage > totalPages)) {
    // Al resolver lo ultimo de la ultima pagina, esa pagina deja de existir:
    // se va a la ultima que si existe, conservando el aviso de la accion.
    const next = new URLSearchParams(
      Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
    next.set("pagina", String(totalPages));
    redirect(`/incidencias?${next.toString()}`);
  }
  const incidents = (data ?? []) as unknown as IncidentRow[];

  const filterHref = (changes: Partial<Record<"priority" | "status" | "sla" | "pagina", string | undefined>>) => {
    const next = new URLSearchParams();
    const merged = { ...filters, pagina: undefined as string | undefined, ...changes };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const qs = next.toString();
    return `/incidencias${qs ? `?${qs}` : ""}#lista`;
  };
  const hasFilters = Boolean(filters.priority || filters.status || filters.sla);
  const { data: commentsData } = incidents.length
    ? await supabase
        .from("incident_comments")
        .select(`
          id,
          incident_id,
          author_id,
          comment,
          created_at,
          author:profiles!incident_comments_author_id_fkey(full_name,email)
        `)
        .in("incident_id", incidents.map((item) => item.id))
        .order("created_at", { ascending: true })
    : { data: [] };
  const comments = (commentsData ?? []) as unknown as IncidentCommentRow[];
  const [{ data: staffData }, { data: auditData }, { data: tutorAssignmentsData }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name, email, role")
      .in("role", ["admin", "teacher", "tutor"])
      .order("full_name", { ascending: true }),
    incidents.length
      ? supabase
          .from("incident_audit_events")
          .select(`
            id,
            incident_id,
            actor_id,
            event_type,
            from_status,
            to_status,
            from_priority,
            to_priority,
            assigned_to,
            note,
            created_at,
            actor:profiles!incident_audit_events_actor_id_fkey(full_name,email),
            assignee:profiles!incident_audit_events_assigned_to_fkey(full_name,email)
          `)
          .in("incident_id", incidents.map((item) => item.id))
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    profile.role === "tutor"
      ? supabase
          .from("tutorship_assignments")
          .select("student_id")
          .eq("tutor_id", profile.id)
          .eq("status", "active")
      : Promise.resolve({ data: [] }),
  ]);
  const staff = (staffData ?? []) as StaffProfile[];
  const { data: studentMembershipData } = profile.role === "student"
    ? await supabase.from("tutor_team_members").select("team_id,team:tutor_teams!inner(id,name)").eq("student_id", profile.id).eq("status", "active").maybeSingle()
    : { data: null };
  const studentMembership = studentMembershipData as unknown as { team_id: string; team: { id: string; name: string } } | null;
  const { data: linkedTeacherData } = studentMembership
    ? await supabase.rpc("get_my_team_teachers" as "get_teacher_directory")
    : { data: [] };
  const linkedTeachers = (linkedTeacherData ?? []) as unknown as Array<{ team_id: string; teacher_id: string; full_name: string | null; email: string }>;
  const { data: relatedStudentData } = studentMembership
    ? await supabase.from("tutor_team_members").select("student_id,student:students!tutor_team_members_student_id_fkey(profile:profiles!students_id_fkey(full_name,email))").eq("team_id", studentMembership.team_id).eq("status", "active")
    : { data: [] };
  const relatedStudents = (relatedStudentData ?? []) as unknown as Array<{ student_id: string; student: { profile: ProfileSummary | null } | null }>;
  const auditEvents = (auditData ?? []) as unknown as IncidentAuditRow[];
  const directTutorStudentIds = new Set((tutorAssignmentsData ?? []).map((item) => item.student_id));
  const commentsByIncident = comments.reduce<Map<string, IncidentCommentRow[]>>((acc, comment) => {
    const current = acc.get(comment.incident_id) ?? [];
    current.push(comment);
    acc.set(comment.incident_id, current);
    return acc;
  }, new Map());
  const auditByIncident = auditEvents.reduce<Map<string, IncidentAuditRow[]>>((acc, event) => {
    const current = acc.get(event.incident_id) ?? [];
    current.push(event);
    acc.set(event.incident_id, current);
    return acc;
  }, new Map());
  // A3 (auditoria UX 2026-12-06): contadores y graficas contaban fuentes
  // distintas (la lista de 50 y una muestra de 500). Ahora todo sale de
  // incident_metrics(), que agrega en la base con el mismo alcance RLS que la
  // lista y sin depender de los filtros ni de la pagina.
  const { data: metricRows, error: metricsError } = await supabase.rpc("incident_metrics");
  if (metricsError) console.error("Unable to load incident metrics", metricsError);
  const metrics = (metricRows ?? []).map((row) => ({
    priority: row.priority,
    status: row.status,
    total: Number(row.total),
    overdue: Number(row.overdue),
    ages: [row.age_under_2d, row.age_2_to_7d, row.age_7_to_14d, row.age_over_14d].map(Number),
  }));
  const isActive = (row: { status: IncidentStatus }) => row.status === "abierta" || row.status === "en_proceso";
  const sumWhere = (predicate: (row: (typeof metrics)[number]) => boolean) =>
    metrics.filter(predicate).reduce((total, row) => total + row.total, 0);
  const activeCount = sumWhere(isActive);
  const overdueCount = metrics.reduce((total, row) => total + row.overdue, 0);
  const finishedCount = sumWhere((row) => !isActive(row));
  const scopeTotal = activeCount + finishedCount;
  const semaphore = [
    { label: "Alta · activas", value: sumWhere((row) => isActive(row) && row.priority === "alta"), color: "var(--error)" },
    { label: "Media · activas", value: sumWhere((row) => isActive(row) && row.priority === "media"), color: "var(--chart-amber)" },
    { label: "Baja · activas", value: sumWhere((row) => isActive(row) && row.priority === "baja"), color: "var(--chart-sky)" },
    { label: "Resueltas / cerradas", value: finishedCount, color: "var(--tertiary)" },
  ];
  const statusSegments = (priority: Priority) => [
    { label: "Abierta", value: sumWhere((row) => row.priority === priority && row.status === "abierta"), color: "var(--error)" },
    { label: "En proceso", value: sumWhere((row) => row.priority === priority && row.status === "en_proceso"), color: "var(--chart-amber)" },
    { label: "Resuelta", value: sumWhere((row) => row.priority === priority && row.status === "resuelta"), color: "var(--tertiary)" },
    { label: "Cerrada", value: sumWhere((row) => row.priority === priority && row.status === "cerrada"), color: "var(--secondary)" },
  ];
  const ageBuckets = ["Menos de 2 días", "2 a 7 días", "7 a 14 días", "Más de 14 días"].map((label, index) => ({
    label,
    value: metrics.filter(isActive).reduce((total, row) => total + row.ages[index], 0),
  }));
  const ageMax = Math.max(1, ...ageBuckets.map((bucket) => bucket.value));
  const metricsScope =
    profile.role === "student"
      ? "Tus reportes"
      : profile.role === "admin"
        ? "Todas las incidencias de la plataforma"
        : "Incidencias de tus equipos y las asignadas a ti";

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <ActionFeedback exito={params.exito} error={params.error} aviso={params.aviso} />
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Reportes y seguimiento</p>
        <h1 className="mt-2 text-2xl md:text-3xl font-headline font-bold text-on-surface">
          Buzón de Incidencias
        </h1>
        <p className="mt-2 text-sm text-on-surface-variant">
          Cada reporte lleva un semáforo según su prioridad y un plazo de atención.
        </p>
      </header>

      {/* A1 (auditoria UX 2026-12-06): sin columna base la pista crecia con la
          opcion mas larga del select y la pagina medía 462 px en un celular. */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        {canCreateIncident ? (
        <form id="nuevo-reporte" action={createIncident} className="min-w-0 scroll-mt-20 rounded-lg border border-outline-variant bg-surface-container p-5">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Nuevo reporte</h2>
          {!studentMembership ? <p className="mt-4 rounded border border-error/40 bg-error-container p-3 text-sm text-on-error-container">Primero debes unirte a un equipo tutorial para registrar una incidencia.</p> : <><input type="hidden" name="team_id" value={studentMembership.team_id}/><p className="mt-3 rounded border border-outline-variant bg-surface p-3 text-xs text-on-surface-variant">Equipo: <b className="text-on-surface">{studentMembership.team.name}</b></p></>}
          <div className="mt-4 space-y-3">
            <label className="block text-xs font-medium text-on-surface-variant">
              Título
              <input name="title" required minLength={5} maxLength={120} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            </label>
            <label className="block text-xs font-medium text-on-surface-variant">
              Área afectada
              <input name="area" required minLength={3} maxLength={120} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            </label>
            <label className="block text-xs font-medium text-on-surface-variant">
              Categoría
              <select name="category" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">
                <option value="academica">Académica</option>
                <option value="tecnica">Técnica</option>
                <option value="administrativa">Administrativa</option>
                <option value="bienestar">Bienestar</option>
                <option value="seguridad">Seguridad</option>
              </select>
            </label>
            {/* A8 (auditoria UX 2026-12-06): "Alta" era la primera opcion y todo
                reporte que no la cambiaba entraba como urgente. */}
            <label className="block text-xs font-medium text-on-surface-variant">
              Prioridad
              <select name="priority" defaultValue="media" aria-describedby="priority-help" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">
                <option value="baja">Baja: puede esperar</option>
                <option value="media">Media: necesita atención esta semana</option>
                <option value="alta">Alta: riesgo o te impide continuar</option>
              </select>
              <span id="priority-help" className="mt-1 block text-xs">Usa Alta solo si hay riesgo para alguien o no puedes seguir con tus clases.</span>
            </label>
            <label className="block text-xs font-medium text-on-surface-variant">
              Docente relacionado (opcional)
              <select name="related_teacher_id" disabled={!studentMembership} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface disabled:opacity-50"><option value="">Ningún docente / No aplica</option>{linkedTeachers.filter((item)=>item.team_id===studentMembership?.team_id).map((item)=><option key={item.teacher_id} value={item.teacher_id}>{item.full_name ?? item.email}</option>)}</select>
              <span className="mt-1 block text-xs">Solo aparecen docentes vinculados por el tutor a tu equipo.</span>
            </label>
            <label className="block text-xs font-medium text-on-surface-variant">
              Alumno relacionado (opcional)
              <select name="related_student_id" disabled={!studentMembership} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface disabled:opacity-50"><option value="">Ningún alumno / No aplica</option>{relatedStudents.map((item)=><option key={item.student_id} value={item.student_id}>{item.student?.profile?.full_name ?? item.student?.profile?.email}</option>)}</select>
              <span className="mt-1 block text-xs">Solo aparecen alumnos activos del mismo equipo.</span>
            </label>
            <label className="block text-xs font-medium text-on-surface-variant">
              Descripción
              <textarea name="description" required minLength={15} rows={4} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            </label>
          </div>
          <button type="submit" disabled={!studentMembership} className="mt-4 w-full rounded bg-primary-container px-4 py-2 text-sm font-semibold text-on-primary-container hover:bg-primary disabled:opacity-50">
            Reportar incidencia
          </button>
        </form>
        ) : (
          <section className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
            <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Rol en incidencias</h2>
            <p className="mt-3 text-sm text-on-surface-variant">
              {profile.role === "tutor"
                ? "Asigna responsables, da seguimiento tutorial y a los plazos, y resuelve incidencias institucionales de sus alumnos."
                : "Supervisa la bitacora completa y puede cerrar casos críticos."}
            </p>
          </section>
        )}

        <section id="lista" aria-labelledby="lista-titulo" className="min-w-0 scroll-mt-20 rounded-lg border border-outline-variant bg-surface-container p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="lista-titulo" className="text-sm font-semibold uppercase text-on-surface-variant">Incidencias visibles</h2>
            <p className="text-xs text-on-surface-variant" aria-live="polite">
              {totalIncidents === 0
                ? "Sin resultados"
                : `${(currentPage - 1) * INCIDENT_PAGE_SIZE + 1}–${Math.min(currentPage * INCIDENT_PAGE_SIZE, totalIncidents)} de ${totalIncidents}`}
            </p>
          </div>

          {/* A2: los filtros no marcaban cual estaba activo ni se podian combinar. */}
          <nav aria-label="Filtrar incidencias" className="mt-3 space-y-2">
            <div className="flex flex-wrap gap-2 text-xs">
              {([
                ["Todas", undefined],
                ["Abiertas", "abierta"],
                ["En proceso", "en_proceso"],
                ["Resueltas", "resuelta"],
                ["Cerradas", "cerrada"],
              ] as const).map(([label, value]) => {
                const active = filters.status === value;
                return (
                  <a
                    key={label}
                    href={filterHref({ status: value })}
                    aria-current={active ? "true" : undefined}
                    className={`inline-flex min-h-11 items-center rounded-full border px-4 font-semibold ${active ? "border-primary bg-primary-container text-on-primary-container" : "border-outline-variant text-on-surface-variant hover:border-primary"}`}
                  >
                    {label}
                  </a>
                );
              })}
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {([
                ["Fuera de plazo", "sla", "vencidas"],
                ["Prioridad alta", "priority", "alta"],
              ] as const).map(([label, key, value]) => {
                const active = filters[key] === value;
                return (
                  <a
                    key={label}
                    href={filterHref({ [key]: active ? undefined : value })}
                    aria-current={active ? "true" : undefined}
                    className={`inline-flex min-h-11 items-center gap-1 rounded-full border px-4 font-semibold ${active ? "border-error bg-error-container text-on-error-container" : "border-error/50 text-error hover:border-error"}`}
                  >
                    {active ? <span aria-hidden="true" className="material-symbols-outlined text-[16px]">check</span> : null}
                    {label}
                  </a>
                );
              })}
              {hasFilters ? (
                <a href="/incidencias#lista" className="inline-flex min-h-11 items-center px-2 font-semibold text-primary underline underline-offset-2">
                  Quitar filtros
                </a>
              ) : null}
            </div>
          </nav>

          {error ? (
            <p className="mt-4 rounded border border-error/40 bg-error-container/20 p-3 text-sm text-on-error-container">
              No se pudieron cargar las incidencias. Actualiza la página en unos segundos.
            </p>
          ) : null}

          <div className="mt-4 space-y-3">
            {incidents.length === 0 && !error ? (
              <p className="rounded border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant">
                {hasFilters ? "No hay incidencias con estos filtros." : "No hay incidencias visibles."}
              </p>
            ) : null}

            {incidents.map((item) => {
              const incidentComments = commentsByIncident.get(item.id) ?? [];
              const incidentAudit = auditByIncident.get(item.id) ?? [];
              const slaState = getSlaState(item.sla_due_at, item.status);
              const isFinalStatus = item.status === "resuelta" || item.status === "cerrada";
              const canManage = !isFinalStatus && (canAssignIncident || canResolveIncident || directTutorStudentIds.has(item.reported_by));
              const canComment = !isFinalStatus && (canCommentIncident || item.reported_by === profile.id);
              return (
                <article key={item.id} className="min-w-0 rounded border border-outline-variant bg-surface p-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase">
                    <span className={`rounded border px-2 py-0.5 ${priorityChipClass[item.priority]}`}>{priorityLabels[item.priority]}</span>
                    <span className="rounded bg-surface-container-highest px-2 py-0.5 text-primary">{statusLabels[item.status]}</span>
                    {slaState === "overdue" ? <span className="rounded bg-error-container px-2 py-0.5 text-on-error-container">Fuera de plazo</span> : null}
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-on-surface [overflow-wrap:anywhere]">{item.title}</h3>
                  <p className="mt-1 text-xs text-on-surface-variant">
                    {item.area} · {categoryLabels[item.category ?? "academica"]} · {item.created_at ? new Date(item.created_at).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" }) : "Sin fecha"}
                  </p>
                  <p className="mt-1 text-xs text-on-surface-variant">
                    Reporta: {item.reporter?.full_name ?? item.reporter?.email ?? "Personal del equipo"}
                    {item.assignee ? ` · Responsable: ${item.assignee.full_name ?? item.assignee.email}` : " · Sin responsable"}
                  </p>
                  {item.related_teacher || item.related_student ? (
                    <p className="mt-1 text-xs text-primary">
                      {item.related_teacher ? `Docente relacionado: ${item.related_teacher.full_name ?? item.related_teacher.email}` : ""}
                      {item.related_teacher && item.related_student ? " · " : ""}
                      {item.related_student ? `Alumno relacionado: ${item.related_student.full_name ?? item.related_student.email}` : ""}
                    </p>
                  ) : null}
                  <p className="mt-3 text-sm text-on-surface-variant [overflow-wrap:anywhere]">{item.description}</p>
                  {item.resolution_summary ? (
                    <p className="mt-3 rounded border border-primary/40 bg-primary-container/10 p-3 text-sm text-on-surface-variant">
                      Resolución: {item.resolution_summary}
                    </p>
                  ) : null}
                  {isFinalStatus ? (
                    <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-on-surface-variant">
                      <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-tertiary">task_alt</span>
                      Caso {item.status === "cerrada" ? "cerrado" : "resuelto"}.
                    </p>
                  ) : null}

                  {/* A2: asignar, estado, resolucion, comentario y bitacora iban
                      abiertos en cada tarjeta (42 pantallas para el tutor). */}
                  {canManage ? (
                    <details className="group mt-4 rounded border border-primary/40 bg-surface-container">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-primary">
                        Gestionar incidencia
                        <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
                      </summary>
                      <div className="space-y-4 border-t border-outline-variant p-3">
                        {canAssignIncident ? (
                          <form action={assignIncident} className="flex flex-col gap-2 sm:flex-row sm:items-end">
                            <input type="hidden" name="incident_id" value={item.id} />
                            <label className="min-w-0 flex-1 text-xs font-medium text-on-surface-variant">
                              Responsable
                              <select name="assigned_to" required className="mt-1 w-full min-w-0 rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" defaultValue={item.assigned_to ?? ""}>
                                <option value="">Elige a una persona</option>
                                {staff.map((member) => (
                                  <option key={member.id} value={member.id}>
                                    {member.full_name || member.email} · {ROLE_LABELS[toUserRole(member.role)]}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <SubmitButton className="min-h-11 rounded border border-primary px-4 text-sm font-semibold text-primary" pendingLabel="Asignando...">
                              Asignar
                            </SubmitButton>
                          </form>
                        ) : null}
                        {canResolveIncident && item.status === "abierta" ? (
                          <form action={updateIncidentStatus}>
                            <input type="hidden" name="id" value={item.id} />
                            <SubmitButton name="status" value="en_proceso" className="min-h-11 rounded border border-outline-variant px-4 text-sm font-semibold text-on-surface-variant" pendingLabel="Guardando...">
                              Marcar en proceso
                            </SubmitButton>
                          </form>
                        ) : null}
                        <form action={updateIncidentStatus} className="flex flex-col gap-2">
                          <input type="hidden" name="id" value={item.id} />
                          <label className="text-xs font-medium text-on-surface-variant">
                            Resumen de resolución
                            <textarea
                              name="resolution_summary"
                              required
                              minLength={15}
                              rows={3}
                              placeholder="Qué se hizo para atender el caso (mínimo 15 caracteres)"
                              className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
                            />
                          </label>
                          <div className="flex flex-wrap gap-2">
                            {canResolveIncident ? (
                              <SubmitButton name="status" value="resuelta" className="min-h-11 rounded bg-primary-container px-4 text-sm font-semibold text-on-primary-container" pendingLabel="Guardando...">
                                Resolver
                              </SubmitButton>
                            ) : null}
                            <SubmitButton name="status" value="cerrada" className="min-h-11 rounded border border-outline px-4 text-sm font-semibold text-on-surface-variant" pendingLabel="Guardando...">
                              Cerrar
                            </SubmitButton>
                          </div>
                        </form>
                      </div>
                    </details>
                  ) : null}

                  {incidentComments.length > 0 || canComment ? (
                    <details className="group mt-3 rounded border border-outline-variant bg-surface-container">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-on-surface">
                        Seguimiento ({incidentComments.length})
                        <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
                      </summary>
                      <div className="space-y-3 border-t border-outline-variant p-3">
                        {incidentComments.length === 0 ? (
                          <p className="text-xs text-on-surface-variant">Aún no hay comentarios.</p>
                        ) : (
                          incidentComments.map((comment) => (
                            <div key={comment.id} className="border-t border-outline-variant pt-2 first:border-t-0 first:pt-0">
                              <p className="text-sm text-on-surface-variant [overflow-wrap:anywhere]">{comment.comment}</p>
                              <p className="mt-1 text-xs text-on-surface-variant">
                                {comment.author?.full_name ?? comment.author?.email ?? "Personal del equipo"}
                                {comment.created_at ? ` · ${new Date(comment.created_at).toLocaleString("es-MX")}` : ""}
                              </p>
                            </div>
                          ))
                        )}
                        {canComment ? (
                          <form action={createIncidentComment} className="flex flex-col gap-2 sm:flex-row">
                            <input type="hidden" name="incident_id" value={item.id} />
                            <label className="sr-only" htmlFor={`comment-${item.id}`}>Comentario de seguimiento</label>
                            <input
                              id={`comment-${item.id}`}
                              name="comment"
                              required
                              placeholder="Agregar comentario de seguimiento"
                              className="min-w-0 flex-1 rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
                            />
                            <SubmitButton className="min-h-11 rounded border border-primary px-4 text-sm font-semibold text-primary" pendingLabel="Enviando...">
                              Comentar
                            </SubmitButton>
                          </form>
                        ) : null}
                      </div>
                    </details>
                  ) : null}

                  {incidentAudit.length > 0 ? (
                    <details className="group mt-3 rounded border border-outline-variant bg-surface-container">
                      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-on-surface-variant">
                        Bitácora ({incidentAudit.length})
                        <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
                      </summary>
                      <div className="space-y-2 border-t border-outline-variant p-3">
                        {incidentAudit.map((event) => (
                          <div key={event.id} className="border-t border-outline-variant pt-2 first:border-t-0 first:pt-0">
                            <p className="text-xs text-on-surface-variant">
                              {auditEventLabels[event.event_type] ?? "Actualización"}
                              {event.from_status && event.to_status ? ` · ${statusLabels[event.from_status]} → ${statusLabels[event.to_status]}` : ""}
                              {event.assignee ? ` · asignada a ${event.assignee.full_name ?? event.assignee.email}` : ""}
                            </p>
                            {event.note ? <p className="mt-1 text-sm text-on-surface-variant [overflow-wrap:anywhere]">{event.note}</p> : null}
                            <p className="mt-1 text-xs text-on-surface-variant">
                              {event.actor?.full_name ?? event.actor?.email ?? "Sistema"}
                              {event.created_at ? ` · ${new Date(event.created_at).toLocaleString("es-MX")}` : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </div>

          {totalPages > 1 ? (
            <nav aria-label="Paginación de incidencias" className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <a
                href={filterHref({ pagina: String(Math.max(1, currentPage - 1)) })}
                aria-disabled={currentPage === 1}
                tabIndex={currentPage === 1 ? -1 : undefined}
                className={`inline-flex min-h-11 items-center rounded border px-4 text-sm font-semibold ${currentPage === 1 ? "pointer-events-none border-outline-variant/40 text-on-surface-variant/40" : "border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary"}`}
              >
                Anteriores
              </a>
              <span className="text-xs text-on-surface-variant">Página {currentPage} de {totalPages}</span>
              <a
                href={filterHref({ pagina: String(Math.min(totalPages, currentPage + 1)) })}
                aria-disabled={currentPage === totalPages}
                tabIndex={currentPage === totalPages ? -1 : undefined}
                className={`inline-flex min-h-11 items-center rounded border px-4 text-sm font-semibold ${currentPage === totalPages ? "pointer-events-none border-outline-variant/40 text-on-surface-variant/40" : "border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary"}`}
              >
                Siguientes
              </a>
            </nav>
          ) : null}
        </section>
      </div>

      {/* A5 (auditoria UX 2026-12-06): contadores y graficas iban antes del
          formulario y de la lista; ahora van despues del trabajo. */}
      <section aria-labelledby="panorama-incidencias" className="flex flex-col gap-4">
        <div>
          <h2 id="panorama-incidencias" className="text-sm font-semibold uppercase text-on-surface-variant">Panorama</h2>
          <p className="mt-1 text-xs text-on-surface-variant">
            {metricsError
              ? "No se pudieron calcular las cifras en este momento."
              : `${metricsScope}: ${scopeTotal} en total. Todas las cifras cuentan lo mismo, sin importar los filtros de la lista.`}
          </p>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-4">
          <div className="rounded-lg border border-outline-variant bg-surface-container p-3 sm:p-5">
            <p className="text-xs uppercase leading-tight text-on-surface-variant sm:text-xs">Activas</p>
            <p className="mt-2 text-2xl font-bold sm:text-3xl text-on-surface">{activeCount}</p>
            <p className="mt-1 hidden text-xs text-on-surface-variant sm:block">Abiertas o en proceso</p>
          </div>
          <a href={filterHref({ status: undefined, priority: undefined, sla: "vencidas" })} className="rounded-lg border border-outline-variant bg-surface-container p-3 sm:p-5 hover:border-primary">
            <p className="text-xs uppercase leading-tight text-on-surface-variant sm:text-xs">Fuera de plazo</p>
            <p className="mt-2 text-2xl font-bold sm:text-3xl text-error">{overdueCount}</p>
            <p className="mt-1 hidden text-xs text-on-surface-variant sm:block">Activas que pasaron su plazo</p>
          </a>
          <div className="rounded-lg border border-outline-variant bg-surface-container p-3 sm:p-5">
            <p className="text-xs uppercase leading-tight text-on-surface-variant sm:text-xs">Resueltas o cerradas</p>
            <p className="mt-2 text-2xl font-bold sm:text-3xl text-tertiary">{finishedCount}</p>
            <p className="mt-1 hidden text-xs text-on-surface-variant sm:block">Ya atendidas</p>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Semáforo</p>
          <h2 className="text-sm font-bold text-on-surface">Carga actual</h2>
          <div className="mt-4">
            <DonutChart slices={semaphore} centerLabel="incidencias" size={140} emptyLabel="Sin incidencias visibles para tu rol." />
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Prioridad × estado</p>
          <h2 className="text-sm font-bold text-on-surface">Dónde está el trabajo</h2>
          <div className="mt-4 space-y-4">
            {(["alta", "media", "baja"] as Priority[]).map((priority) => (
              <div key={priority}>
                <div className="mb-1.5 flex items-center justify-between text-xs"><span className="font-semibold capitalize text-on-surface">Prioridad {priority}</span><span className="text-on-surface-variant">{sumWhere((row) => row.priority === priority)}</span></div>
                <StackedBar segments={statusSegments(priority)} emptyLabel="Sin incidencias con esta prioridad." />
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Antigüedad</p>
          <h2 className="text-sm font-bold text-on-surface">Edad de las activas</h2>
          <ol className="mt-4 space-y-3">
            {ageBuckets.map((bucket, index) => (
              <li key={bucket.label}>
                <div className="flex items-center justify-between text-xs"><span className="text-on-surface-variant">{bucket.label}</span><span className="font-semibold text-on-surface">{bucket.value}</span></div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-outline-variant/40">
                  <div className="chart-grow h-full rounded-full" style={{ width: `${Math.round((bucket.value / ageMax) * 100)}%`, backgroundColor: index >= 2 ? "var(--error)" : index === 1 ? "var(--chart-amber)" : "var(--primary)" }} />
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-3 text-xs text-on-surface-variant">Cuanto más vieja una incidencia abierta, más probable que ya pasó su plazo de atención (24 h para prioridad alta, 72 h para media y 5 días para baja).</p>
        </div>
      </section>
    </div>
  );
}
