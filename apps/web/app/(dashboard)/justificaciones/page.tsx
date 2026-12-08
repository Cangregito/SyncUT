import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Tables } from "@plataforma/types";

import { SubmitButton } from "@/components/forms/submit-button";
import { FilePreviewModal } from "@/components/files/file-preview-modal";
import { JustificationForm } from "@/components/justifications/justification-form";
import { DonutChart } from "@/components/charts/donut-chart";
import { SignalTrend } from "@/components/charts/signal-trend";
import { StackedBar } from "@/components/charts/stacked-bar";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { finishAction } from "@/lib/action-feedback";
import { requireProfile } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/roles";
import { toPublicSupabaseUrl } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type JustificationStatus = NonNullable<Tables<"justifications">["status"]>;
type JustificationCategory = Tables<"justifications">["category"];

type ProfileSummary = {
  full_name: string | null;
  email: string;
};

type JustificationRow = Tables<"justifications"> & {
  folio?: string | null;
  due_date?: string | null;
  student: ProfileSummary | null;
  reviewer: ProfileSummary | null;
};

type AuditRow = Tables<"justification_audit_events"> & {
  actor: ProfileSummary | null;
};

type FileRow = Tables<"justification_files">;

const statusLabels: Record<JustificationStatus, string> = {
  pending: "Pendiente",
  approved: "Aprobada",
  rejected: "Rechazada",
  requires_more_info: "Requiere información",
};

const categoryLabels: Record<JustificationCategory, string> = {
  medical: "Médica",
  official: "Oficial",
  personal: "Personal",
};

function isCategory(value: string): value is JustificationCategory {
  return value === "medical" || value === "official" || value === "personal";
}

function isStatus(value: string): value is JustificationStatus {
  return ["pending", "approved", "rejected", "requires_more_info"].includes(value);
}

function formatDate(value: string | null | undefined) {
  if (!value) return "Sin fecha";
  return new Intl.DateTimeFormat("es-MX", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T00:00:00`));
}

function statusClass(status: JustificationStatus) {
  if (status === "approved") return "bg-emerald-100 text-emerald-800 border-emerald-200";
  if (status === "rejected") return "bg-rose-100 text-rose-800 border-rose-200";
  if (status === "requires_more_info") return "bg-amber-100 text-amber-800 border-amber-200";
  return "bg-sky-100 text-sky-800 border-sky-200";
}

// A7 (auditoria UX 2026-12-06): aprobar, pedir informacion y rechazar no
// avisaban nada; solo cambiaba la etiqueta de una tarjeta que podia quedar
// fuera de la pantalla. Todas las salidas pasan por aqui y conservan filtros.
function justificationFeedback(kind: "exito" | "error", message: string): Promise<never> {
  return finishAction("/justificaciones", kind, message);
}

const reviewSuccess: Record<JustificationStatus, string> = {
  pending: "La solicitud volvió a revisión.",
  approved: "Justificación aprobada. El alumno recibirá el aviso.",
  rejected: "Justificación rechazada. El alumno recibirá el aviso con tu nota.",
  requires_more_info: "Pediste más información. El alumno puede responder sobre el mismo folio.",
};

const JUSTIFICATION_PAGE_SIZE = 10;

async function updateJustificationStatus(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");
  const nextStatusValue = String(formData.get("status") ?? "");
  const nextStatus = isStatus(nextStatusValue) ? nextStatusValue : null;
  const reviewNotes = String(formData.get("review_notes") ?? "").trim();

  if (!id || !nextStatus) {
    await justificationFeedback("error", "Acción no válida para esta solicitud.");
  }

  const canResolve = hasPermission(profile.role, "justifications:resolve");
  const canRequestInfo =
    hasPermission(profile.role, "justifications:tutor_followup") &&
    nextStatus === "requires_more_info";

  if (!canResolve && !canRequestInfo) {
    await justificationFeedback("error", "Tu rol no puede hacer ese cambio en la solicitud.");
  }

  const { data: current } = await supabase
    .from("justifications")
    .select("student_id,status,title")
    .eq("id", id)
    .maybeSingle();

  if (!current) {
    await justificationFeedback("error", "No encontramos la solicitud o ya no tienes acceso a ella.");
  }

  const { error } = await supabase.rpc("resolve_justification" as "get_teacher_directory", {
    p_justification_id: id,
    p_status: nextStatus,
    p_review_notes: reviewNotes || undefined,
  } as never);

  if (error) {
    // La funcion SQL redacta mensajes en espanol con estos codigos; cualquier
    // otro error es interno y no debe llegar al usuario.
    const isExplained = ["42501", "22023", "P0002"].includes(error.code ?? "");
    if (!isExplained) console.error("resolve_justification", error);
    await justificationFeedback(
      "error",
      isExplained ? error.message : "No se pudo actualizar la justificación. Intenta de nuevo.",
    );
  }

  {
    const eventType =
      nextStatus === "approved"
        ? "justification.approved"
        : nextStatus === "rejected"
          ? "justification.rejected"
          : nextStatus === "requires_more_info"
            ? "justification.requires_more_info"
            : "justification.submitted";

    await supabase.rpc("emit_notification", {
      p_user_id: current!.student_id,
      p_event_type: eventType,
      p_title: `Justificación ${statusLabels[nextStatus!].toLowerCase()}`,
      p_body: reviewNotes || `Tu solicitud "${current!.title}" cambió a ${statusLabels[nextStatus!]}.`,
      p_metadata: { justification_id: id, status: nextStatus! },
      p_triggered_by: profile.id,
    });
  }

  revalidatePath("/justificaciones");
  revalidatePath("/dashboard");
  await justificationFeedback("exito", reviewSuccess[nextStatus!]);
}

async function respondToInfoRequest(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (profile.role !== "student") {
    await justificationFeedback("error", "Solo el alumno puede responder a su solicitud.");
  }

  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");
  const note = String(formData.get("note") ?? "").trim();
  const evidence = formData.get("evidence");
  const file = evidence instanceof File && evidence.size > 0 ? evidence : null;

  if (!id) {
    await justificationFeedback("error", "Solicitud no válida.");
  }

  if (note.length < 10) {
    await justificationFeedback("error", "Explica en al menos 10 caracteres qué información agregas.");
  }

  // La evidencia se adjunta antes de mover el estado: si la subida falla, la
  // solicitud sigue esperando informacion y se puede reintentar.
  if (file) {
    const safeName = file.name
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .slice(0, 120);
    const filePath = `${profile.id}/${id}/${crypto.randomUUID()}-${safeName}`;

    const { error: uploadError } = await supabase.storage
      .from("evidencias_justificaciones")
      .upload(filePath, file, {
        cacheControl: "3600",
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });

    if (uploadError) {
      console.error("respondToInfoRequest upload", uploadError);
      await justificationFeedback("error", "No pudimos subir la evidencia. Tu solicitud sigue esperando información.");
    }

    const { error: fileRowError } = await supabase.from("justification_files").insert({
      justification_id: id,
      file_name: file.name,
      file_path: filePath,
      content_type: file.type || "application/octet-stream",
      file_size_bytes: file.size,
    });

    if (fileRowError) {
      // El archivo ya esta en Storage pero no quedo registrado: se retira para
      // no dejar un adjunto huerfano y se pide reintentar sobre el mismo folio.
      console.error("respondToInfoRequest file row", fileRowError);
      await supabase.storage.from("evidencias_justificaciones").remove([filePath]);
      await justificationFeedback("error", "No pudimos registrar la evidencia. Tu solicitud sigue esperando información; inténtalo de nuevo.");
    }
  }

  const { error } = await supabase.rpc(
    "respond_to_justification_info_request" as "get_teacher_directory",
    { p_justification_id: id, p_note: note } as never,
  );

  if (error) {
    console.error("respondToInfoRequest", error);
    await justificationFeedback("error", "No pudimos enviar tu respuesta. Intenta de nuevo.");
  }

  const { data: current } = await supabase
    .from("justifications")
    .select("title,reviewer_id")
    .eq("id", id)
    .maybeSingle();

  if (current?.reviewer_id) {
    await supabase.rpc("emit_notification", {
      p_user_id: current.reviewer_id,
      p_event_type: "justification.info_provided",
      p_title: "Información adicional recibida",
      p_body: `${profile.fullName} respondió a la solicitud sobre "${current.title}".`,
      p_metadata: { justification_id: id },
      p_triggered_by: profile.id,
    });
  }

  revalidatePath("/justificaciones");
  revalidatePath("/dashboard");
  await justificationFeedback("exito", "Respuesta enviada. Tu solicitud volvió a la cola de revisión.");
}

async function addReviewNote(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const canAddNote =
    hasPermission(profile.role, "justifications:academic_note") ||
    hasPermission(profile.role, "justifications:tutor_followup") ||
    hasPermission(profile.role, "justifications:resolve");

  if (!canAddNote) {
    await justificationFeedback("error", "Tu rol no puede agregar notas.");
  }

  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");
  const note = String(formData.get("note") ?? "").trim();

  if (!id) {
    await justificationFeedback("error", "Solicitud no válida.");
  }
  if (!note) {
    await justificationFeedback("error", "Escribe la nota antes de guardarla.");
  }

  const { error } = await supabase.from("justification_audit_events").insert({
    justification_id: id,
    actor_id: profile.id,
    event_type: "review_note",
    note,
  });

  if (error) {
    console.error("addReviewNote", error);
    await justificationFeedback("error", "No pudimos guardar la nota. Intenta de nuevo.");
  }

  revalidatePath("/justificaciones");
  await justificationFeedback("exito", "Nota guardada en el historial de la solicitud.");
}

export default async function JustificacionesPage({
  searchParams,
}: {
  searchParams: Promise<{ estado?: string; categoria?: string; q?: string; pagina?: string; error?: string; exito?: string; aviso?: string }>;
}) {
  const profile = await requireProfile();
  if (profile.role === "teacher") redirect("/docente");
  const params = await searchParams;
  const hasActiveFilters = Boolean(params.q || params.categoria);
  const supabase = await createSupabaseServerClient();
  const canCreateJustification = profile.role === "student";
  const canResolveJustifications = hasPermission(profile.role, "justifications:resolve");
  const canRequestMoreInfo = hasPermission(profile.role, "justifications:tutor_followup") || canResolveJustifications;
  const canAddReviewNote =
    hasPermission(profile.role, "justifications:academic_note") ||
    hasPermission(profile.role, "justifications:tutor_followup") ||
    canResolveJustifications;

  let query = supabase
    .from("justifications")
    .select(`
      id,
      student_id,
      category,
      title,
      description,
      start_date,
      end_date,
      status,
      reviewer_id,
      review_notes,
      created_at,
      updated_at,
      folio,
      due_date,
      student:profiles!justifications_student_id_fkey(full_name,email),
      reviewer:profiles!justifications_reviewer_id_fkey(full_name,email)
    `, { count: "exact" })
    .order("created_at", { ascending: false });

  // A4 (auditoria UX 2026-12-06): el tutor recorria 48 pantallas con todas las
  // solicitudes, incluidas las resueltas. Quien revisa abre en su cola
  // ("Por revisar"); "todas" muestra el historial. Todo se pagina.
  const isReviewer = canResolveJustifications || canRequestMoreInfo;
  const estadoFilter: JustificationStatus | undefined =
    params.estado === "todas"
      ? undefined
      : isStatus(params.estado ?? "")
        ? (params.estado as JustificationStatus)
        : isReviewer
          ? "pending"
          : undefined;
  const estadoParam = estadoFilter ?? (isReviewer ? "todas" : "");
  if (estadoFilter) {
    query = query.eq("status", estadoFilter);
  }

  if (isCategory(params.categoria ?? "")) {
    query = query.eq("category", params.categoria as JustificationCategory);
  }

  if (params.q) {
    const term = params.q.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term);

    if (isUuid) {
      // "Abrir tramite" desde notificaciones llega con el id del expediente.
      // Buscarlo como texto en titulo/descripcion no encontraba nada.
      query = query.eq("id", term);
    } else {
      // Comas y parentesis forman parte de la sintaxis de filtros de PostgREST:
      // se retiran para que un texto de busqueda no rompa la consulta.
      const safe = term.replace(/[,()]/g, " ").trim();
      if (safe) query = query.or(`title.ilike.%${safe}%,description.ilike.%${safe}%`);
    }
  }

  const requestedPage = Math.max(1, Number.parseInt(params.pagina ?? "1", 10) || 1);
  const {
    data: justificationsData,
    error: justificationsError,
    count: justificationsCount,
  } = await query.range((requestedPage - 1) * JUSTIFICATION_PAGE_SIZE, requestedPage * JUSTIFICATION_PAGE_SIZE - 1);
  // Pasado el final, PostgREST responde 416 (PGRST103) sin conteo; el total
  // viene en el detalle ("... there are only N rows").
  const pastLastPage = justificationsError?.code === "PGRST103";
  const totalJustifications = pastLastPage
    ? Number(/only (\d+) rows/.exec(justificationsError?.details ?? "")?.[1] ?? 0)
    : justificationsCount ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalJustifications / JUSTIFICATION_PAGE_SIZE));
  const currentPage = Math.min(requestedPage, totalPages);
  if (pastLastPage || (totalJustifications > 0 && requestedPage > totalPages)) {
    // Al resolver lo ultimo de la ultima pagina, esa pagina deja de existir:
    // se va a la ultima que si existe, conservando el aviso de la accion.
    const next = new URLSearchParams(
      Object.entries(params).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
    next.set("pagina", String(totalPages));
    redirect(`/justificaciones?${next.toString()}`);
  }
  // Bitacora y archivos solo de las solicitudes visibles: antes se pedian
  // todos y se firmaban dos enlaces por cada archivo en cada carga.
  const visibleIds = ((justificationsData ?? []) as Array<{ id: string }>).map((row) => row.id);
  const [
    { data: auditData },
    { data: filesData },
  ] = visibleIds.length === 0 ? [{ data: [] }, { data: [] }] : await Promise.all([
    supabase
      .from("justification_audit_events")
      .select(`
        id,
        justification_id,
        actor_id,
        event_type,
        from_status,
        to_status,
        note,
        created_at,
        actor:profiles!justification_audit_events_actor_id_fkey(full_name,email)
      `)
      .in("justification_id", visibleIds)
      .order("created_at", { ascending: false }),
    supabase
      .from("justification_files")
      .select("id, justification_id, file_name, file_path, content_type, file_size_bytes, uploaded_at")
      .in("justification_id", visibleIds)
      .order("uploaded_at", { ascending: false }),
  ]);

  // A5 (auditoria UX 2026-12-06): quien revisa veia primero expedientes ya
  // resueltos y el primer formulario de revision quedaba en la tercera
  // pantalla. Sin filtro de estado, lo que espera accion va arriba.
  const reviewRank = (status: JustificationStatus | null) =>
    status === "pending" ? 0 : status === "requires_more_info" ? 1 : 2;
  const justifications = ((justificationsData ?? []) as unknown as JustificationRow[])
    .map((item, index) => ({ item, index }))
    .sort((a, b) =>
      canResolveJustifications || canRequestMoreInfo
        ? reviewRank(a.item.status) - reviewRank(b.item.status) || a.index - b.index
        : a.index - b.index,
    )
    .map(({ item }) => item);
  const auditEvents = (auditData ?? []) as unknown as AuditRow[];
  const files = (filesData ?? []) as FileRow[];
  const fileAccessEntries = await Promise.all(
    files.map(async (file) => {
      const [{ data: viewData }, { data: downloadData }] = await Promise.all([
        supabase.storage
          .from("evidencias_justificaciones")
          .createSignedUrl(file.file_path, 60 * 15),
        supabase.storage
          .from("evidencias_justificaciones")
          .createSignedUrl(file.file_path, 60 * 15, { download: file.file_name }),
      ]);

      return [
        file.id,
        { viewUrl: toPublicSupabaseUrl(viewData?.signedUrl), downloadUrl: toPublicSupabaseUrl(downloadData?.signedUrl) },
      ] as const;
    }),
  );
  const fileAccessById = new Map(fileAccessEntries);
  const auditByJustification = auditEvents.reduce<Map<string, AuditRow[]>>((acc, event) => {
    const current = acc.get(event.justification_id) ?? [];
    current.push(event);
    acc.set(event.justification_id, current);
    return acc;
  }, new Map());
  const filesByJustification = files.reduce<Map<string, FileRow[]>>((acc, file) => {
    const current = acc.get(file.justification_id) ?? [];
    current.push(file);
    acc.set(file.justification_id, current);
    return acc;
  }, new Map());

  // Panorama de los ultimos 6 meses, independiente de los filtros y del limite
  // de la lista. Agregado en servidor sobre lo que RLS deja ver a cada rol.
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayMs = new Date(todayKey).getTime();
  const monthStarts = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(todayMs);
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() - (5 - index));
    return date;
  });
  const { data: metricRows } = await supabase
    .from("justifications")
    .select("category, status, submitted_at, updated_at")
    .gte("submitted_at", monthStarts[0].toISOString())
    .limit(500);
  const metrics = (metricRows ?? []) as Array<{ category: JustificationCategory; status: JustificationStatus | null; submitted_at: string; updated_at: string | null }>;
  const categorySlices = (Object.keys(categoryLabels) as JustificationCategory[]).map((category, index) => ({
    label: categoryLabels[category],
    value: metrics.filter((row) => row.category === category).length,
    color: ["var(--primary)", "var(--chart-sky)", "var(--chart-amber)"][index],
  }));
  const monthKey = (iso: string) => iso.slice(0, 7);
  const monthly = monthStarts.map((start) => {
    const key = start.toISOString().slice(0, 7);
    const rows = metrics.filter((row) => monthKey(row.submitted_at) === key);
    return {
      label: start.toLocaleDateString("es-MX", { month: "short", timeZone: "UTC" }),
      aprobadas: rows.filter((row) => row.status === "approved").length,
      rechazadas: rows.filter((row) => row.status === "rejected").length,
      enCurso: rows.filter((row) => row.status === "pending" || row.status === "requires_more_info").length,
    };
  });
  // Tiempo de respuesta: de la solicitud a la ultima actualizacion de las ya resueltas.
  const resolutionDays = metrics
    .filter((row) => (row.status === "approved" || row.status === "rejected") && row.updated_at)
    .map((row) => Math.max(0, (Date.parse(row.updated_at as string) - Date.parse(row.submitted_at)) / 86_400_000));
  const sortedDays = [...resolutionDays].sort((a, b) => a - b);
  const medianDays = sortedDays.length ? sortedDays[Math.floor(sortedDays.length / 2)] : null;
  const resolutionSegments = [
    { label: "Mismo día", value: resolutionDays.filter((days) => days < 1).length, color: "var(--tertiary)" },
    { label: "1 a 3 días", value: resolutionDays.filter((days) => days >= 1 && days < 3).length, color: "var(--primary)" },
    { label: "3 a 7 días", value: resolutionDays.filter((days) => days >= 3 && days < 7).length, color: "var(--chart-amber)" },
    { label: "Más de 7 días", value: resolutionDays.filter((days) => days >= 7).length, color: "var(--error)" },
  ];

  // Antes estas cifras contaban solo las 50 solicitudes cargadas.
  const countStatus = (status: JustificationStatus) =>
    supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", status);
  const [pendingCount, needsInfoCount, approvedCount, rejectedCount, overdueCount] = await Promise.all([
    countStatus("pending"),
    countStatus("requires_more_info"),
    countStatus("approved"),
    countStatus("rejected"),
    supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "pending").lt("due_date", todayKey),
  ]);
  const pending = pendingCount.count ?? 0;
  const needsInfo = needsInfoCount.count ?? 0;
  const approved = approvedCount.count ?? 0;
  const rejected = rejectedCount.count ?? 0;
  const overdue = overdueCount.count ?? 0;
  const queueTabs: Array<{ label: string; value: string; count?: number }> = isReviewer
    ? [
        { label: "Por revisar", value: "pending", count: pending },
        { label: "Esperan al alumno", value: "requires_more_info", count: needsInfo },
        { label: "Aprobadas", value: "approved", count: approved },
        { label: "Rechazadas", value: "rejected", count: rejected },
        { label: "Todas", value: "todas" },
      ]
    : [
        { label: "Todas", value: "" },
        { label: "En revisión", value: "pending", count: pending },
        { label: "Te pidieron información", value: "requires_more_info", count: needsInfo },
        { label: "Aprobadas", value: "approved", count: approved },
        { label: "Rechazadas", value: "rejected", count: rejected },
      ];
  const listHref = (changes: { estado?: string; pagina?: string }) => {
    const next = new URLSearchParams();
    const merged = { q: params.q, categoria: params.categoria, estado: estadoParam, pagina: undefined as string | undefined, ...changes };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    const qs = next.toString();
    return `/justificaciones${qs ? `?${qs}` : ""}#cola`;
  };

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-6">
      <header className="rounded-lg border border-outline-variant bg-surface-container p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-primary">Trámites académicos</p>
            <h1 className="mt-2 text-2xl md:text-3xl font-headline font-bold text-on-surface">
              Centro de Justificaciones
            </h1>
            <p className="mt-2 max-w-3xl text-sm text-on-surface-variant">
              Solicitudes reales con folio, vencimiento, evidencias, revisión por rol, auditoría y notificaciones.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Pendientes", pending],
              ["Observación", needsInfo],
              ["Aprobadas", approved],
              ["Vencidas", overdue],
            ].map(([label, value]) => (
              <div key={label} className="rounded border border-outline-variant bg-surface px-4 py-3">
                <p className="text-xs font-semibold uppercase text-on-surface-variant">{label}</p>
                <p className="mt-1 text-2xl font-bold text-on-surface">{value}</p>
              </div>
            ))}
          </div>
        </div>
      </header>

      {justificationsError ? (
        <div className="rounded-lg border border-error/40 bg-error-container/20 p-4 text-sm text-on-error-container">
          No se pudieron consultar las justificaciones. Actualiza la página en unos segundos.
        </div>
      ) : null}
      <ActionFeedback exito={params.exito} error={params.error} aviso={params.aviso} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[380px_1fr]">
        <aside className="space-y-6">
          {canCreateJustification ? <JustificationForm /> : null}
          <details open={hasActiveFilters} className="group rounded-lg border border-outline-variant bg-surface-container p-5">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold uppercase text-on-surface-variant">
              <span>Filtros{hasActiveFilters ? " · activos" : ""}</span>
              <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
            </summary>
          <form action="/justificaciones">
            <div className="mt-4 space-y-3">
              <input
                name="q"
                aria-label="Buscar por título o descripción"
                defaultValue={params.q ?? ""}
                placeholder="Buscar título o descripción"
                className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
              />
              {/* El estado se elige con las pestañas de la lista; aqui se conserva. */}
              {estadoParam ? <input type="hidden" name="estado" value={estadoParam} /> : null}
              <select
                name="categoria"
                aria-label="Categoría"
                defaultValue={params.categoria ?? ""}
                className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
              >
                <option value="">Todas las categorías</option>
                {Object.entries(categoryLabels).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <SubmitButton className="w-full rounded bg-primary-container px-4 py-2 text-sm font-semibold text-on-primary-container" pendingLabel="Filtrando...">
                Aplicar filtros
              </SubmitButton>
            </div>
          </form>
          </details>
          {!canCreateJustification && profile.role !== "tutor" ? (
            <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
              <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Rol en justificaciones</h2>
              <p className="mt-3 text-sm text-on-surface-variant">
                Tutor o administración resuelven el expediente con aprobación, rechazo o solicitud de información.
              </p>
            </section>
          ) : null}
        </aside>

        <section id="cola" aria-labelledby="cola-titulo" className="min-w-0 scroll-mt-20 space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="cola-titulo" className="text-sm font-semibold uppercase text-on-surface-variant">
              {isReviewer ? "Cola de revisión" : "Mis solicitudes"}
            </h2>
            <p className="text-xs text-on-surface-variant" aria-live="polite">
              {totalJustifications === 0
                ? "Sin resultados"
                : `${(currentPage - 1) * JUSTIFICATION_PAGE_SIZE + 1}–${Math.min(currentPage * JUSTIFICATION_PAGE_SIZE, totalJustifications)} de ${totalJustifications}`}
            </p>
          </div>

          <nav aria-label="Estado de las solicitudes" className="flex flex-wrap gap-2 text-xs">
            {queueTabs.map((tab) => {
              const active = estadoParam === tab.value;
              return (
                <a
                  key={tab.label}
                  href={listHref({ estado: tab.value })}
                  aria-current={active ? "true" : undefined}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-full border px-4 font-semibold ${active ? "border-primary bg-primary-container text-on-primary-container" : "border-outline-variant text-on-surface-variant hover:border-primary"}`}
                >
                  {tab.label}
                  {typeof tab.count === "number" ? <span className={`rounded-full px-1.5 ${active ? "bg-black/15" : "bg-surface-container-highest"}`}>{tab.count}</span> : null}
                </a>
              );
            })}
          </nav>

          {justifications.length === 0 && !justificationsError ? (
            <div className="rounded-lg border border-outline-variant bg-surface-container p-6 text-sm text-on-surface-variant">
              {estadoFilter === "pending" && isReviewer
                ? "No tienes solicitudes por revisar. ¡Al día!"
                : "No hay solicitudes en esta vista."}
            </div>
          ) : null}

          {justifications.map((item) => {
            const audit = auditByJustification.get(item.id) ?? [];
            const visibleAudit = audit
              .filter((event) => event.event_type === "review_note" || event.event_type === "status_changed")
              .slice(0, 3);
            const itemFiles = filesByJustification.get(item.id) ?? [];
            const isOpen = item.status === "pending" || item.status === "requires_more_info";
            const isOverdue = item.status === "pending" && Boolean(item.due_date) && (item.due_date as string) < todayKey;
            // A4: descripcion, evidencias y seguimiento; en las resueltas se pliegan.
            const details = (
              <>
                <p className="mt-3 text-sm leading-relaxed text-on-surface-variant [overflow-wrap:anywhere]">{item.description}</p>
                <p className="mt-2 text-xs text-on-surface-variant">
                  Revisor: {item.reviewer?.full_name ?? item.reviewer?.email ?? "Sin asignar"} · Actualizada: {formatDate(item.updated_at?.slice(0, 10))}
                  {itemFiles.length === 0 ? " · Sin evidencia adjunta" : ""}
                </p>
                {itemFiles.length > 0 ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      {itemFiles.map((file) => {
                        const access = fileAccessById.get(file.id);
                        // Un nombre de archivo sin espacios no se parte: su contribucion
                        // intrinseca era 256 px (max-w-64) y forzaba el chip a ~416 px y, con
                        // el, toda la pagina movil. El tope relativo al viewport lo evita.
                        return (
                          <div key={file.id} className="flex max-w-full min-w-0 items-center gap-1 rounded border border-outline-variant bg-surface pl-3 pr-1 text-xs text-on-surface-variant">
                            <span className="min-w-0 max-w-[40vw] flex-1 truncate sm:max-w-64" title={file.file_name}>{file.file_name}</span>
                            {access?.viewUrl ? (
                              <FilePreviewModal fileName={file.file_name} contentType={file.content_type} url={access.viewUrl} />
                            ) : null}
                            {access?.downloadUrl ? (
                              <a href={access.downloadUrl} className="inline-flex min-h-11 shrink-0 items-center rounded px-2 font-semibold text-primary hover:bg-primary/10 hover:underline">
                                Descargar
                              </a>
                            ) : null}
                            {!access?.viewUrl && !access?.downloadUrl ? (
                              <span className="text-error">Sin acceso</span>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}

                {visibleAudit.length > 0 ? (
                    <details className="mt-4 rounded border border-outline-variant bg-surface p-4">
                      <summary className="cursor-pointer text-xs font-semibold uppercase text-on-surface-variant">
                        Seguimiento reciente
                      </summary>
                      <div className="mt-3 space-y-3">
                        {visibleAudit.map((event) => (
                          <div key={event.id} className="border-l-2 border-primary pl-3">
                            <p className="text-sm font-medium text-on-surface">{event.note ?? "Actualización del expediente"}</p>
                            <p className="mt-1 text-xs text-on-surface-variant">
                              {event.actor?.full_name ?? event.actor?.email ?? "Sistema"} · {new Date(event.created_at ?? "").toLocaleString("es-MX")}
                            </p>
                          </div>
                        ))}
                      </div>
                    </details>
                  ) : null}
              </>
            );
            return (
              <article key={item.id} className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-surface-container-highest px-2 py-1 text-xs font-semibold uppercase text-primary">
                    {item.folio ?? item.id.slice(0, 8)}
                  </span>
                  <span className={`rounded border px-2 py-1 text-xs font-semibold uppercase ${statusClass(item.status ?? "pending")}`}>
                    {statusLabels[item.status ?? "pending"]}
                  </span>
                  <span className="rounded bg-surface px-2 py-1 text-xs font-semibold uppercase text-on-surface-variant">
                    {categoryLabels[item.category]}
                  </span>
                  {isOverdue ? <span className="rounded bg-error-container px-2 py-1 text-xs font-semibold uppercase text-on-error-container">Vencida</span> : null}
                </div>
                <h3 className="mt-3 text-lg font-semibold text-on-surface [overflow-wrap:anywhere]">{item.title}</h3>
                <p className="mt-1 text-xs text-on-surface-variant">
                  {item.student?.full_name ?? item.student?.email ?? "Estudiante"} · {formatDate(item.start_date)} a {formatDate(item.end_date)}
                  {isOpen ? ` · Vence: ${formatDate(item.due_date)}` : ""}
                </p>

                {item.review_notes ? (
                  <div className="mt-3 rounded border border-outline-variant bg-surface p-3 text-sm text-on-surface-variant">
                    <span className="font-semibold text-on-surface">Nota de revisión:</span> {item.review_notes}
                  </div>
                ) : null}

                {isOpen ? (
                  details
                ) : (
                  <details className="group mt-3 rounded border border-outline-variant bg-surface">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-on-surface-variant">
                      Ver detalle
                      <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
                    </summary>
                    <div className="border-t border-outline-variant px-3 pb-3">{details}</div>
                  </details>
                )}

                <div className="mt-4 space-y-3">
                    {(canResolveJustifications || canRequestMoreInfo) && (item.status === "pending" || item.status === "requires_more_info") ? (
                      <form action={updateJustificationStatus} className="rounded border border-outline-variant bg-surface p-4">
                        <input type="hidden" name="id" value={item.id} />
                        <h3 className="text-xs font-semibold uppercase text-on-surface-variant">Revisión</h3>
                        <textarea name="review_notes" rows={2} aria-label="Nota para el alumno" placeholder="Nota para el alumno (opcional)" className="mt-3 w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface" />
                        <div className="mt-3 flex flex-wrap gap-2">
                          {canResolveJustifications ? (
                            <SubmitButton name="status" value="approved" className="min-h-11 flex-1 rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800" pendingLabel="Aprobando...">
                              Aprobar
                            </SubmitButton>
                          ) : null}
                          {canRequestMoreInfo && item.status === "pending" ? (
                            <SubmitButton name="status" value="requires_more_info" className="min-h-11 flex-1 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800" pendingLabel="Enviando...">
                              Pedir información
                            </SubmitButton>
                          ) : null}
                          {canResolveJustifications ? (
                            <SubmitButton name="status" value="rejected" className="min-h-11 flex-1 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800" pendingLabel="Rechazando...">
                              Rechazar
                            </SubmitButton>
                          ) : null}
                        </div>
                      </form>
                    ) : null}

                    {item.student_id === profile.id && item.status === "requires_more_info" ? (
                      <form action={respondToInfoRequest} className="rounded border border-amber-400/40 bg-amber-400/5 p-4">
                        <input type="hidden" name="id" value={item.id} />
                        <h3 className="text-xs font-semibold uppercase text-on-surface-variant">Tu tutor pidió más información</h3>
                        <p className="mt-2 text-xs text-on-surface-variant">
                          Responde aquí sobre el mismo folio. No crees otra solicitud.
                        </p>
                        <textarea
                          name="note"
                          rows={3}
                          required
                          minLength={10}
                          aria-label="Información adicional para tu tutor"
                          placeholder="¿Qué información agregas?"
                          className="mt-3 w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface"
                        />
                        <label className="mt-3 block text-xs font-medium text-on-surface-variant">
                          Evidencia adicional (opcional)
                          <input
                            name="evidence"
                            type="file"
                            accept="application/pdf,image/jpeg,image/png"
                            className="mt-1 w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-xs text-on-surface file:mr-3 file:rounded file:border-0 file:bg-primary-container file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-on-primary-container"
                          />
                        </label>
                        <SubmitButton className="mt-3 w-full rounded bg-primary-container px-3 py-2 text-xs font-semibold text-on-primary-container" pendingLabel="Enviando...">
                          Enviar respuesta
                        </SubmitButton>
                      </form>
                    ) : null}

                    {canAddReviewNote ? (
                      <details className="group rounded border border-outline-variant bg-surface">
                        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-semibold text-on-surface-variant">
                          Agregar nota interna
                          <span aria-hidden="true" className="material-symbols-outlined text-[20px] transition-transform group-open:rotate-180">expand_more</span>
                        </summary>
                        <form action={addReviewNote} className="border-t border-outline-variant p-3">
                          <input type="hidden" name="id" value={item.id} />
                          <textarea name="note" rows={3} required aria-label="Nota interna" placeholder="Comentario interno o seguimiento" className="w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface" />
                          <SubmitButton className="mt-3 min-h-11 w-full rounded bg-surface-container-highest px-3 py-2 text-xs font-semibold text-on-surface" pendingLabel="Guardando...">
                            Guardar nota
                          </SubmitButton>
                        </form>
                      </details>
                    ) : null}
                </div>
              </article>
            );
          })}

          {totalPages > 1 ? (
            <nav aria-label="Paginación de solicitudes" className="flex flex-wrap items-center justify-between gap-3">
              <a
                href={listHref({ pagina: String(Math.max(1, currentPage - 1)) })}
                aria-disabled={currentPage === 1}
                tabIndex={currentPage === 1 ? -1 : undefined}
                className={`inline-flex min-h-11 items-center rounded border px-4 text-sm font-semibold ${currentPage === 1 ? "pointer-events-none border-outline-variant/40 text-on-surface-variant/40" : "border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary"}`}
              >
                Anteriores
              </a>
              <span className="text-xs text-on-surface-variant">Página {currentPage} de {totalPages}</span>
              <a
                href={listHref({ pagina: String(Math.min(totalPages, currentPage + 1)) })}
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

      {/* A5 (auditoria UX 2026-12-06): las graficas iban antes del formulario y
          de la cola; en el celular la accion quedaba a 3 o 4 pantallas. */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Últimos 6 meses</p>
          <h2 className="text-sm font-bold text-on-surface">Por categoría</h2>
          <div className="mt-4">
            <DonutChart slices={categorySlices} centerLabel="solicitudes" size={130} emptyLabel="Sin solicitudes en el periodo." />
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Volumen</p>
              <h2 className="text-sm font-bold text-on-surface">Solicitudes por mes</h2>
            </div>
            <ul className="flex flex-wrap gap-3 text-xs text-on-surface-variant">
              {[["Aprobadas", "var(--tertiary)"], ["Rechazadas", "var(--error)"], ["En curso", "var(--chart-amber)"]].map(([label, color]) => <li key={label} className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />{label}</li>)}
            </ul>
          </div>
          <div className="mt-3">
            <SignalTrend
              data={monthly}
              height={170}
              emptyLabel="Sin solicitudes en los últimos 6 meses."
              series={[
                { key: "aprobadas", label: "Aprobadas", color: "var(--tertiary)" },
                { key: "rechazadas", label: "Rechazadas", color: "var(--error)" },
                { key: "enCurso", label: "En curso", color: "var(--chart-amber)" },
              ]}
            />
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Tiempo de respuesta</p>
          <h2 className="text-sm font-bold text-on-surface">De la solicitud a la resolución</h2>
          <p className="mt-3 text-3xl font-black text-on-surface">
            {medianDays === null ? "—" : medianDays < 1 ? "< 1" : Math.round(medianDays)}
            <span className="ml-1 text-sm font-semibold text-on-surface-variant">{medianDays === null ? "sin resueltas aún" : "días (mediana)"}</span>
          </p>
          <StackedBar className="mt-4" segments={resolutionSegments} emptyLabel="Aún no hay solicitudes resueltas en el periodo." />
          <p className="mt-3 text-xs text-on-surface-variant">Cuenta aprobadas y rechazadas según su última actualización.</p>
        </div>
      </section>
    </div>
  );
}
