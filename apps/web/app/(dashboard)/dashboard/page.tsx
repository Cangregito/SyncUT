import Link from "next/link";

import { DonutChart } from "@/components/charts/donut-chart";
import { SignalTrend } from "@/components/charts/signal-trend";
import { Sparkline } from "@/components/charts/sparkline";
import { requireProfile, type CurrentProfile } from "@/lib/auth/session";
import {
  canRoleOpenPath,
  getModulesForRole,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
  type UserRole,
} from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type Supabase = Awaited<ReturnType<typeof createSupabaseServerClient>>;

type CountResult = {
  count: number;
  error: string | null;
};

async function countFrom(
  query: PromiseLike<{ count: number | null; error: { message: string } | null }>,
): Promise<CountResult> {
  const { count, error } = await query;
  return { count: count ?? 0, error: error?.message ?? null };
}

function KpiCard({
  label,
  value,
  icon,
  detail,
  href,
  trend,
  trendColor,
}: {
  label: string;
  value: number;
  icon: string;
  detail: string;
  /** Sin href la tarjeta no es enlace: antes "Estudiantes" llevaba a la misma página. */
  href?: string;
  /** Serie corta (por dia) que se dibuja como sparkline bajo el valor. */
  trend?: number[];
  trendColor?: string;
}) {
  const body = (
    <>
      <div className="flex justify-between items-start mb-4">
        <span className="text-sm font-medium text-on-surface-variant">{label}</span>
        <span aria-hidden="true" className="material-symbols-outlined text-primary text-xl">{icon}</span>
      </div>
      <div>
        <span className="text-3xl font-headline font-bold text-on-surface tracking-tighter">
          {value.toLocaleString("es-MX")}
        </span>
        <p className="mt-1 text-xs font-medium text-on-surface-variant">{detail}</p>
        {trend ? <Sparkline points={trend} color={trendColor} className="mt-3" height={32} /> : null}
      </div>
    </>
  );
  const className = "bg-surface-container border border-outline-variant rounded-lg p-5 flex flex-col justify-between";
  return href ? (
    <Link
      href={href}
      className={`${className} hover:bg-surface-container-high transition-colors focus:outline-none focus:ring-2 focus:ring-primary`}
    >
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

// A6 (auditoria UX 2026-12-06): las tarjetas de modulos decian "Squad 1",
// "Squad 4"... Nombres internos del equipo de desarrollo.
const moduleDescriptions: Record<string, string> = {
  "/justificaciones": "Faltas justificadas y su revisión.",
  "/equipo": "Tu equipo tutorial, sus integrantes y docentes.",
  "/citas": "Agenda de tutorías y disponibilidad.",
  "/notificaciones": "Avisos de cada trámite.",
  "/incidencias": "Reportes y su seguimiento.",
  "/chatbot": "Lumi responde dudas de la UTCJ y de SyncUT.",
  "/docente": "Justificantes que te envían los tutores.",
  "/admin": "Usuarios, roles y salud de la plataforma.",
  "/admin/proyecto": "Avance del proyecto por módulo.",
  "/admin/logs": "Auditoría y registros de seguridad.",
};

const workflowByRole: Record<UserRole, { title: string; steps: string[] }> = {
  student: {
    title: "Cómo funciona para ti",
    steps: [
      "Pide una cita en los horarios que publica tu tutor.",
      "Registra tus faltas con evidencia en Justificaciones.",
      "Reporta incidencias y sigue cada trámite en Notificaciones.",
    ],
  },
  teacher: {
    title: "Cómo funciona para ti",
    steps: [
      "Los tutores te envían los justificantes que ya aprobaron.",
      "Los recibes en la Bandeja docente y confirmas la recepción.",
      "Los avisos de los tutores llegan a Notificaciones.",
    ],
  },
  tutor: {
    title: "Cómo funciona para ti",
    steps: [
      "Publica disponibilidad y confirma citas.",
      "Registra asistencia, acuerdos y seguimiento de tutorías.",
      "Aprueba, rechaza o pide información en justificaciones.",
      "Envía al docente los justificantes aprobados desde Equipo.",
      "Asigna responsables y resuelve incidencias.",
    ],
  },
  admin: {
    title: "Cómo funciona para ti",
    steps: [
      "Valida la salud general de módulos y datos.",
      "Gestiona roles con cambios auditados.",
      "Revisa auditoría, seguridad y métricas.",
    ],
  },
};

type NextAction = {
  key: string;
  icon: string;
  title: string;
  detail: string;
  href: string;
  urgent?: boolean;
};

type QuickAction = { label: string; icon: string; href: string };

const quickActionsByRole: Partial<Record<UserRole, QuickAction[]>> = {
  student: [
    { label: "Registrar una falta", icon: "gavel", href: "/justificaciones#nueva-solicitud" },
    { label: "Pedir una tutoría", icon: "calendar_month", href: "/citas#nueva-cita" },
    { label: "Reportar una incidencia", icon: "rule", href: "/incidencias#nuevo-reporte" },
    { label: "Preguntar a Lumi", icon: "chat", href: "/chatbot" },
  ],
  tutor: [
    { label: "Revisar justificaciones", icon: "gavel", href: "/justificaciones?estado=pending#cola" },
    { label: "Ver mi agenda", icon: "calendar_month", href: "/citas#citas-registradas" },
    { label: "Ir a mi equipo", icon: "groups", href: "/equipo" },
  ],
  teacher: [{ label: "Abrir bandeja docente", icon: "inbox", href: "/docente" }],
  admin: [{ label: "Panel de gobernanza", icon: "monitoring", href: "/admin" }],
};

function plural(count: number, singular: string, pluralForm: string) {
  return count === 1 ? singular : pluralForm;
}

function formatDay(isoDate: string) {
  return new Date(`${isoDate}T00:00:00`).toLocaleDateString("es-MX", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

/** Tareas reales del rol, con enlace directo. Solo se listan las que tienen algo. */
async function getNextActions(
  supabase: Supabase,
  profile: CurrentProfile,
  today: string,
  unreadNotifications: number,
): Promise<NextAction[]> {
  const actions: NextAction[] = [];

  if (profile.role === "student") {
    const [infoRequested, inReview, openIncidents, nextAppointment] = await Promise.all([
      countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("student_id", profile.id).eq("status", "requires_more_info")),
      countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("student_id", profile.id).eq("status", "pending")),
      countFrom(supabase.from("incidents").select("id", { count: "exact", head: true }).eq("reported_by", profile.id).in("status", ["abierta", "en_proceso"])),
      supabase
        .from("appointments")
        .select("scheduled_date, starts_at, status")
        .eq("student_id", profile.id)
        .gte("scheduled_date", today)
        .in("status", ["pendiente", "confirmada"])
        .order("scheduled_date", { ascending: true })
        .order("starts_at", { ascending: true })
        .limit(1)
        .maybeSingle(),
    ]);

    if (infoRequested.count > 0) {
      actions.push({
        key: "info",
        icon: "help",
        urgent: true,
        title: `Tu tutor pidió más información en ${infoRequested.count} ${plural(infoRequested.count, "solicitud", "solicitudes")}`,
        detail: "Responde sobre el mismo folio para que continúe la revisión.",
        href: "/justificaciones?estado=requires_more_info#cola",
      });
    }
    const appointment = nextAppointment.data;
    if (appointment) {
      const when = `${formatDay(appointment.scheduled_date)}, ${appointment.starts_at.slice(0, 5)}`;
      actions.push({
        key: "appointment",
        icon: "event",
        title: appointment.status === "confirmada" ? `Tu próxima tutoría: ${when}` : `Cita en espera de confirmación: ${when}`,
        detail: appointment.status === "confirmada" ? "Confirmada por tu tutor." : "Tu tutor aún no la confirma.",
        href: "/citas#citas-registradas",
      });
    }
    if (inReview.count > 0) {
      actions.push({
        key: "review",
        icon: "hourglass_top",
        title: `${inReview.count} ${plural(inReview.count, "justificación en revisión", "justificaciones en revisión")}`,
        detail: "Te avisaremos cuando tu tutor resuelva.",
        href: "/justificaciones?estado=pending#cola",
      });
    }
    if (openIncidents.count > 0) {
      actions.push({
        key: "incidents",
        icon: "rule",
        title: `${openIncidents.count} ${plural(openIncidents.count, "incidencia abierta", "incidencias abiertas")}`,
        detail: "Revisa el seguimiento y los comentarios.",
        href: "/incidencias#lista",
      });
    }
  }

  if (profile.role === "tutor") {
    const [toReview, toConfirm, openIncidents, pendingHandoffs, approved, delivered] = await Promise.all([
      countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "pending")),
      countFrom(supabase.from("appointments").select("id", { count: "exact", head: true }).eq("tutor_id", profile.id).eq("status", "pendiente").gte("scheduled_date", today)),
      countFrom(supabase.from("incidents").select("id", { count: "exact", head: true }).eq("status", "abierta")),
      countFrom(supabase.from("chatbot_handoffs").select("id", { count: "exact", head: true }).eq("status", "pending")),
      supabase.from("justifications").select("id").eq("status", "approved").limit(500),
      supabase.from("justification_teacher_deliveries" as "notifications").select("justification_id").limit(1000),
    ]);
    const deliveredIds = new Set(((delivered.data ?? []) as unknown as Array<{ justification_id: string }>).map((row) => row.justification_id));
    const undelivered = (approved.data ?? []).filter((row) => !deliveredIds.has(row.id)).length;

    if (toReview.count > 0) {
      actions.push({
        key: "review",
        icon: "gavel",
        urgent: true,
        title: `${toReview.count} ${plural(toReview.count, "justificación por revisar", "justificaciones por revisar")}`,
        detail: "Aprueba, rechaza o pide más información.",
        href: "/justificaciones?estado=pending#cola",
      });
    }
    if (toConfirm.count > 0) {
      actions.push({
        key: "confirm",
        icon: "event_available",
        urgent: true,
        title: `${toConfirm.count} ${plural(toConfirm.count, "cita por confirmar", "citas por confirmar")}`,
        detail: "Tus alumnos esperan la confirmación.",
        href: "/citas#citas-registradas",
      });
    }
    if (undelivered > 0) {
      actions.push({
        key: "deliver",
        icon: "send",
        title: `${undelivered} ${plural(undelivered, "justificante aprobado sin enviar", "justificantes aprobados sin enviar")} al docente`,
        detail: "Envíalos desde tu equipo para que el docente confirme.",
        href: "/equipo#enviar-justificante",
      });
    }
    if (openIncidents.count > 0) {
      actions.push({
        key: "incidents",
        icon: "rule",
        title: `${openIncidents.count} ${plural(openIncidents.count, "incidencia abierta", "incidencias abiertas")}`,
        detail: "Asigna un responsable o resuélvelas.",
        href: "/incidencias?status=abierta#lista",
      });
    }
    if (pendingHandoffs.count > 0) {
      actions.push({
        key: "handoffs",
        icon: "support_agent",
        title: `${pendingHandoffs.count} ${plural(pendingHandoffs.count, "consulta de Lumi espera", "consultas de Lumi esperan")} atención`,
        detail: "Casos que Lumi escaló a una persona.",
        href: "/chatbot",
      });
    }
  }

  if (profile.role === "teacher") {
    const toAcknowledge = await countFrom(
      supabase
        .from("justification_teacher_deliveries" as "notifications")
        .select("id", { count: "exact", head: true })
        .eq("teacher_id" as "user_id", profile.id)
        .eq("status" as "event_type", "sent"),
    );
    if (toAcknowledge.count > 0) {
      actions.push({
        key: "acknowledge",
        icon: "inbox",
        urgent: true,
        title: `${toAcknowledge.count} ${plural(toAcknowledge.count, "justificante por confirmar", "justificantes por confirmar")}`,
        detail: "Confirma la recepción para cerrar cada entrega.",
        href: "/docente",
      });
    }
  }

  if (profile.role === "admin") {
    const pendingHandoffs = await countFrom(supabase.from("chatbot_handoffs").select("id", { count: "exact", head: true }).eq("status", "pending"));
    if (pendingHandoffs.count > 0) {
      actions.push({
        key: "handoffs",
        icon: "support_agent",
        title: `${pendingHandoffs.count} ${plural(pendingHandoffs.count, "consulta de Lumi espera", "consultas de Lumi esperan")} atención`,
        detail: "Casos que Lumi escaló a una persona.",
        href: "/chatbot",
      });
    }
  }

  if (unreadNotifications > 0) {
    actions.push({
      key: "notifications",
      icon: "notifications",
      title: `${unreadNotifications} ${plural(unreadNotifications, "aviso sin leer", "avisos sin leer")}`,
      detail: "Novedades de tus trámites.",
      href: "/notificaciones?estado=no-leidas",
    });
  }

  // Nunca un enlace que el proxy rebote al inicio.
  return actions.filter((action) => canRoleOpenPath(profile.role, action.href));
}

export default async function DashboardOverviewPage() {
  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const today = new Date().toISOString().slice(0, 10);
  const showsCharts = profile.role !== "teacher";
  const showsKpis = profile.role === "admin" || profile.role === "tutor";

  const unreadNotifications = await countFrom(
    profile.role === "teacher"
      ? supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", profile.id)
          .eq("is_read", false)
          .in("event_type", ["tutor.teacher_message", "justification.teacher_delivery"])
      : supabase
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", profile.id)
          .eq("is_read", false),
  );

  const [nextActions, students, teachers, pendingJustifications, upcomingAppointments] = await Promise.all([
    getNextActions(supabase, profile, today, unreadNotifications.count),
    showsKpis ? countFrom(supabase.from("students").select("id", { count: "exact", head: true })) : Promise.resolve({ count: 0, error: null }),
    showsKpis ? countFrom(supabase.from("teachers").select("id", { count: "exact", head: true })) : Promise.resolve({ count: 0, error: null }),
    countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "pending")),
    countFrom(
      supabase
        .from("appointments")
        .select("id", { count: "exact", head: true })
        .gte("scheduled_date", today)
        .in("status", ["pendiente", "confirmada"]),
    ),
  ]);

  // Series para las graficas. Se agregan en servidor sobre lo que RLS deja ver,
  // asi cada rol recibe un panorama de sus propios datos.
  const nowMs = new Date(today).getTime();
  const sevenDaysAgo = new Date(nowMs - 7 * 86_400_000).toISOString();
  const in14Days = new Date(nowMs + 14 * 86_400_000).toISOString().slice(0, 10);
  const [needsInfo, approved, rejected, recentJustifications, upcomingRows] = showsCharts
    ? await Promise.all([
        countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "requires_more_info")),
        countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "approved")),
        countFrom(supabase.from("justifications").select("id", { count: "exact", head: true }).eq("status", "rejected")),
        supabase.from("justifications").select("created_at").gte("created_at", sevenDaysAgo).limit(500),
        supabase
          .from("appointments")
          .select("scheduled_date, status")
          .gte("scheduled_date", today)
          .lte("scheduled_date", in14Days)
          .in("status", ["pendiente", "confirmada"])
          .limit(500),
      ])
    : [{ count: 0 }, { count: 0 }, { count: 0 }, { data: [] }, { data: [] }];

  const dayKeys = Array.from({ length: 7 }, (_, index) => new Date(nowMs - (6 - index) * 86_400_000).toISOString().slice(0, 10));
  const justificationTrend = dayKeys.map((day) => (recentJustifications.data ?? []).filter((row) => (row.created_at ?? "").slice(0, 10) === day).length);

  const upcoming = (upcomingRows.data ?? []) as Array<{ scheduled_date: string; status: string }>;
  const nextDays = Array.from({ length: 14 }, (_, index) => {
    const date = new Date(nowMs + index * 86_400_000);
    const key = date.toISOString().slice(0, 10);
    return {
      label: date.toLocaleDateString("es-MX", { weekday: "short", day: "numeric" }),
      confirmadas: upcoming.filter((row) => row.scheduled_date === key && row.status === "confirmada").length,
      pendientes: upcoming.filter((row) => row.scheduled_date === key && row.status === "pendiente").length,
    };
  });
  const appointmentTrend = nextDays.slice(0, 7).map((day) => day.confirmadas + day.pendientes);

  const justificationSlices = [
    { label: "Pendientes", value: pendingJustifications.count, color: "var(--chart-amber)" },
    { label: "En observación", value: needsInfo.count, color: "var(--chart-sky)" },
    { label: "Aprobadas", value: approved.count, color: "var(--tertiary)" },
    { label: "Rechazadas", value: rejected.count, color: "var(--error)" },
  ];

  const openable = (href: string) => (canRoleOpenPath(profile.role, href) ? href : undefined);
  const modules = getModulesForRole(profile.role).filter((item) => item.href !== "/dashboard");
  const quickActions = (quickActionsByRole[profile.role] ?? []).filter((action) => canRoleOpenPath(profile.role, action.href));
  const roleWorkflow = workflowByRole[profile.role];
  // "Mtra. Fernanda Ruiz" debe saludar a Fernanda, no a "Mtra.".
  const firstName =
    profile.fullName
      .trim()
      .split(/\s+/)
      .find((word) => !/^(dr|dra|mtro|mtra|lic|ing|prof|profa|c)\.?$/i.test(word)) || ROLE_LABELS[profile.role];

  return (
    <div className="flex flex-col gap-8 max-w-7xl mx-auto">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Inicio · {ROLE_LABELS[profile.role]}</p>
        <h1 className="mt-1 text-2xl md:text-3xl font-headline font-bold text-on-surface tracking-tight">
          Hola, {firstName}
        </h1>
        <p className="mt-1 text-sm text-on-surface-variant">{ROLE_DESCRIPTIONS[profile.role]}</p>
      </header>

      {/* A6 (auditoria UX 2026-12-06): el inicio abria con "Estudiantes 1" y
          graficas; ninguna pantalla decia que hacer. Primero van las tareas. */}
      <section aria-labelledby="next-actions-title" className="rounded-lg border border-primary/30 bg-surface-container p-5">
        <h2 id="next-actions-title" className="text-sm font-headline font-semibold uppercase text-on-surface-variant">
          Lo que sigue
        </h2>
        {nextActions.length > 0 ? (
          <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {nextActions.map((action) => (
              <li key={action.key}>
                <Link
                  href={action.href}
                  className={`flex min-h-16 items-start gap-3 rounded-lg border p-4 transition-colors hover:border-primary focus:outline-none focus:ring-2 focus:ring-primary ${
                    action.urgent ? "border-[var(--chart-amber)] bg-surface" : "border-outline-variant bg-surface"
                  }`}
                >
                  <span aria-hidden="true" className={`material-symbols-outlined text-[22px] ${action.urgent ? "text-[var(--chart-amber)]" : "text-primary"}`}>
                    {action.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-on-surface [overflow-wrap:anywhere]">{action.title}</span>
                    <span className="mt-0.5 block text-xs text-on-surface-variant">{action.detail}</span>
                  </span>
                  <span aria-hidden="true" className="material-symbols-outlined self-center text-[20px] text-on-surface-variant">chevron_right</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 flex items-center gap-2 text-sm text-on-surface-variant">
            <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-tertiary">task_alt</span>
            Estás al día: no tienes pendientes.
          </p>
        )}
        {quickActions.length > 0 ? (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-outline-variant pt-4">
            {quickActions.map((action) => (
              <Link
                key={action.href}
                href={action.href}
                className="inline-flex min-h-11 items-center gap-2 rounded-full border border-outline-variant bg-surface px-4 text-sm font-semibold text-on-surface hover:border-primary hover:text-primary focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-primary">{action.icon}</span>
                {action.label}
              </Link>
            ))}
          </div>
        ) : null}
      </section>

      {showsKpis ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <KpiCard label="Estudiantes" value={students.count} icon="group" detail="Alumnos que puedes consultar" href={openable("/equipo")} />
          <KpiCard label="Docentes" value={teachers.count} icon="school" detail="Docentes registrados" />
          <KpiCard label="Justificaciones pendientes" value={pendingJustifications.count} icon="gavel" detail="Solicitudes por revisar · nuevas en 7 días" href={openable("/justificaciones?estado=pending")} trend={justificationTrend} trendColor="var(--chart-amber)" />
          <KpiCard label="Próximas citas" value={upcomingAppointments.count} icon="event" detail="Pendientes o confirmadas · próximos 7 días" href={openable("/citas")} trend={appointmentTrend} trendColor="var(--primary)" />
        </div>
      ) : null}

      {showsCharts ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_1.5fr]">
          <section className="min-w-0 bg-surface-container border border-outline-variant rounded-lg p-5">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">Trámites</p>
            <h2 className="text-sm font-bold text-on-surface">Justificaciones por estado</h2>
            <div className="mt-4">
              <DonutChart slices={justificationSlices} centerLabel="en total" size={140} emptyLabel="Aún no hay justificaciones visibles para tu rol." />
            </div>
          </section>
          <section className="min-w-0 bg-surface-container border border-outline-variant rounded-lg p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">Agenda</p>
                <h2 className="text-sm font-bold text-on-surface">Citas de los próximos 14 días</h2>
              </div>
              <ul className="flex gap-3 text-xs text-on-surface-variant">
                <li className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ backgroundColor: "var(--primary)" }} aria-hidden />Confirmadas</li>
                <li className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ backgroundColor: "var(--chart-amber)" }} aria-hidden />Pendientes</li>
              </ul>
            </div>
            <div className="mt-3">
              <SignalTrend
                data={nextDays}
                height={190}
                emptyLabel="No hay citas programadas en los próximos 14 días."
                series={[
                  { key: "confirmadas", label: "Confirmadas", color: "var(--primary)" },
                  { key: "pendientes", label: "Pendientes", color: "var(--chart-amber)" },
                ]}
              />
            </div>
          </section>
        </div>
      ) : null}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <section className="xl:col-span-2 flex flex-col gap-4">
          <h2 className="text-sm font-headline font-semibold text-on-surface-variant uppercase">
            Tus módulos
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {modules.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="group bg-surface-container-lowest border border-outline-variant rounded-lg p-5 flex items-start gap-4 hover:border-primary transition-colors focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {/* No usar bg-surface-container: en tema claro lleva !important y anulaba el
                    hover, dejando el icono blanco sobre blanco. */}
                <div className="w-10 h-10 shrink-0 rounded bg-primary/10 flex items-center justify-center group-hover:bg-primary-container transition-colors">
                  <span aria-hidden="true" className="material-symbols-outlined text-primary group-hover:text-on-primary-container">
                    {item.icon}
                  </span>
                </div>
                <div className="min-w-0">
                  <h3 className="font-medium text-on-surface mb-1">{item.label}</h3>
                  <p className="text-xs text-on-surface-variant leading-relaxed">
                    {moduleDescriptions[item.href] ?? "Disponible para tu rol."}
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        <section className="flex flex-col gap-4">
          <h2 className="text-sm font-headline font-semibold text-on-surface-variant uppercase">
            {roleWorkflow.title}
          </h2>
          <div className="bg-surface-container border border-outline-variant rounded-lg p-5">
            <ol className="space-y-2">
              {roleWorkflow.steps.map((step, index) => (
                <li key={step} className="flex gap-3 text-sm text-on-surface-variant leading-relaxed">
                  <span className="w-6 h-6 rounded bg-primary-container text-on-primary-container flex items-center justify-center text-xs font-bold shrink-0">
                    {index + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
            {upcomingAppointments.error ? (
              <div className="mt-4 rounded border border-error/40 bg-error-container/20 p-3 text-xs text-on-error-container">
                La agenda no está disponible por ahora.
              </div>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}
