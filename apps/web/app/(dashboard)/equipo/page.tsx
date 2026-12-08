import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Link from "next/link";
import type { Tables } from "@plataforma/types";

import { HealthGauge } from "@/components/charts/health-gauge";
import { DeliveryPicker, type DeliveryOption } from "@/components/justifications/delivery-picker";
import { ProgressRing } from "@/components/charts/progress-ring";
import { SignalTrend } from "@/components/charts/signal-trend";
import { StackedBar } from "@/components/charts/stacked-bar";
import { SubmitButton } from "@/components/forms/submit-button";
import { requireProfile } from "@/lib/auth/session";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type TutorTeam = Tables<"tutor_teams"> & {
  tutor?: Pick<Tables<"profiles">, "full_name" | "email"> | null;
  tutor_team_members?: TeamMember[];
};

type TeamMember = Tables<"tutor_team_members"> & {
  student?: {
    student_code: string;
    profile?: Pick<Tables<"profiles">, "full_name" | "email"> | null;
  } | null;
};

type TeacherDirectoryRow = {
  department: string;
  email: string;
  full_name: string;
  id: string;
};

type ChannelItem = {
  id: string; team_id: string; author_id: string; kind: "comment" | "assignment" | "reminder";
  title: string | null; body: string; due_at: string | null; created_at: string;
  author?: Pick<Tables<"profiles">, "full_name" | "email"> | null;
};

type ItemProgress = { item_id: string; student_id: string; status: "completed"; completed_at: string };

async function updateAssignmentProgress(formData: FormData) {
  "use server";
  const profile = await requireProfile();
  if (profile.role !== "student") redirect("/equipo?error=forbidden");
  const itemId = String(formData.get("item_id") ?? "");
  const teamId = String(formData.get("team_id") ?? "");
  const completed = String(formData.get("completed") ?? "") === "true";
  if (!itemId || !teamId) redirect("/equipo?error=Actividad no válida.");
  const supabase = await createSupabaseServerClient();
  const query = supabase.from("tutor_team_item_progress" as "notifications");
  const { error } = completed
    ? await query.insert({ item_id: itemId, student_id: profile.id, status: "completed" } as never)
    : await query.delete().eq("item_id" as "id", itemId).eq("student_id" as "user_id", profile.id);
  if (error) redirect(`/equipo?team=${teamId}&error=${encodeURIComponent(error.message)}#asignaciones`);
  revalidatePath("/equipo");
  redirect(`/equipo?team=${teamId}#asignaciones`);
}

async function publishChannelItem(formData: FormData) {
  "use server";
  const profile = await requireProfile();
  const teamId = String(formData.get("team_id") ?? "");
  const kind = String(formData.get("kind") ?? "comment") as ChannelItem["kind"];
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const dueAt = String(formData.get("due_at") ?? "");
  if (!teamId || !["comment", "assignment", "reminder"].includes(kind) || body.length < 2) redirect("/equipo?error=Revisa la publicación.");
  if (kind !== "comment" && !["tutor", "admin"].includes(profile.role)) redirect("/equipo?error=forbidden");
  if (kind !== "comment" && title.length < 3) redirect("/equipo?error=Escribe un título.");
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.from("tutor_team_channel_items" as "notifications").insert({
    team_id: teamId, author_id: profile.id, kind, title: title || null, body,
    due_at: dueAt ? new Date(dueAt).toISOString() : null,
  } as never);
  if (error) redirect(`/equipo?error=${encodeURIComponent(error.message)}`);
  const { data: members } = await supabase.from("tutor_team_members").select("student_id").eq("team_id", teamId).eq("status", "active");
  const eventType = kind === "assignment" ? "tutor_team.assignment" : kind === "reminder" ? "tutor_team.reminder" : "tutor_team.channel_post";
  const recipients = new Set((members ?? []).map((member) => member.student_id));
  const { data: team } = await supabase.from("tutor_teams").select("tutor_id").eq("id", teamId).maybeSingle();
  if (team?.tutor_id !== profile.id) recipients.add(team?.tutor_id ?? "");
  await Promise.all([...recipients].filter(Boolean).map((userId) => supabase.rpc("emit_notification", {
    p_user_id: userId, p_event_type: eventType, p_title: title || "Nuevo comentario en General",
    p_body: body, p_metadata: { team_id: teamId, kind }, p_triggered_by: profile.id,
  })));
  revalidatePath("/equipo"); revalidatePath("/notificaciones");
  redirect(`/equipo?team=${teamId}&published=true#panel-equipo`);
}

async function createTeam(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (profile.role !== "tutor" && profile.role !== "admin") {
    redirect("/equipo?error=forbidden");
  }

  // Bajos (auditoria UX 2026-12-06): sin nombre, todos los equipos se llamaban
  // "Equipo tutorial" y en la lista no habia forma de distinguirlos.
  const name = String(formData.get("name") ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 3) {
    redirect(`/equipo?error=${encodeURIComponent("Ponle nombre al equipo, por ejemplo el grupo o la carrera.")}`);
  }
  const supabase = await createSupabaseServerClient();
  const { data: sameName } = await supabase
    .from("tutor_teams")
    .select("id")
    .eq("tutor_id", profile.id)
    // ilike sin comodines: % y _ del nombre se comparan literalmente.
    .ilike("name", name.replace(/[\\%_]/g, "\\$&"))
    .limit(1);
  if (sameName?.length) {
    redirect(`/equipo?error=${encodeURIComponent(`Ya tienes un equipo llamado "${name}". Usa otro nombre, por ejemplo con el grupo o el cuatrimestre.`)}`);
  }
  const { error } = await supabase.rpc("create_tutor_team", { p_name: name });

  if (error) {
    redirect(`/equipo?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath("/equipo");
  redirect("/equipo?created=true");
}

async function joinTeam(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (profile.role !== "student") {
    redirect("/equipo?error=forbidden");
  }

  const code = String(formData.get("join_code") ?? "").trim();
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("join_tutor_team", { p_join_code: code });

  if (error) {
    redirect(`/equipo?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath("/equipo");
  revalidatePath("/citas");
  revalidatePath("/justificaciones");
  redirect("/equipo?joined=true");
}

async function sendTeacherMessage(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (!["tutor", "admin"].includes(profile.role)) {
    redirect("/equipo?error=forbidden");
  }

  const teamId = String(formData.get("team_id") ?? "");
  const teacherId = String(formData.get("teacher_id") ?? "");
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();

  if (!teamId || !teacherId || !title || !body) {
    redirect("/equipo?error=missing_message");
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("send_tutor_teacher_notification", {
    p_team_id: teamId,
    p_teacher_id: teacherId,
    p_title: title,
    p_body: body,
  });

  if (error) {
    redirect(`/equipo?error=${encodeURIComponent(error.message)}`);
  }

  revalidatePath("/equipo");
  revalidatePath("/notificaciones");
  redirect("/equipo?sent=true");
}

async function linkTeacher(formData: FormData) { "use server"; const profile=await requireProfile(); if(!["tutor","admin"].includes(profile.role)) redirect("/equipo?error=forbidden"); const teamId=String(formData.get("team_id")??""); const teacherId=String(formData.get("teacher_id")??""); const supabase=await createSupabaseServerClient(); const {error}=await supabase.rpc("link_teacher_to_tutor_team" as "get_teacher_directory",{p_team_id:teamId,p_teacher_id:teacherId} as never); if(error) redirect(`/equipo?team=${teamId}&error=${encodeURIComponent(error.message)}`); revalidatePath("/equipo"); redirect(`/equipo?team=${teamId}&linked=true`); }

async function deliverJustification(formData: FormData) { "use server"; const profile=await requireProfile(); if(!["tutor","admin"].includes(profile.role)) redirect("/equipo?error=forbidden"); const teamId=String(formData.get("team_id")??""); const teacherId=String(formData.get("teacher_id")??""); const justificationId=String(formData.get("justification_id")??""); const supabase=await createSupabaseServerClient(); const {error}=await supabase.rpc("deliver_approved_justification" as "get_teacher_directory",{p_team_id:teamId,p_teacher_id:teacherId,p_justification_id:justificationId} as never); if(error) redirect(`/equipo?team=${teamId}&error=${encodeURIComponent(error.message)}`); revalidatePath("/equipo"); redirect(`/equipo?team=${teamId}&delivered=true`); }

async function sendTeamAnnouncement(formData: FormData) {
  "use server";
  const profile = await requireProfile();
  if (!['tutor', 'admin'].includes(profile.role)) redirect('/equipo?error=forbidden');
  const teamId = String(formData.get('team_id') ?? '');
  const title = String(formData.get('title') ?? '').trim();
  const body = String(formData.get('body') ?? '').trim();
  if (!teamId || title.length < 3 || body.length < 5) redirect('/equipo?error=Completa el asunto y el aviso.');
  const supabase = await createSupabaseServerClient();
  const { data: team } = await supabase.from('tutor_teams').select('id,tutor_id').eq('id', teamId).maybeSingle();
  if (!team || (profile.role !== 'admin' && team.tutor_id !== profile.id)) redirect('/equipo?error=No tienes acceso a ese equipo.');
  const { data: members, error: membersError } = await supabase.from('tutor_team_members').select('student_id').eq('team_id', teamId).eq('status', 'active');
  if (membersError) redirect(`/equipo?error=${encodeURIComponent(membersError.message)}`);
  const results = await Promise.all((members ?? []).map((member) => supabase.rpc('emit_notification', {
    p_user_id: member.student_id, p_event_type: 'tutor_team.announcement', p_title: title, p_body: body,
    p_metadata: { team_id: teamId }, p_triggered_by: profile.id,
  })));
  const failure = results.find((result) => result.error)?.error;
  if (failure) redirect(`/equipo?error=${encodeURIComponent(failure.message)}`);
  revalidatePath('/equipo'); revalidatePath('/notificaciones');
  redirect('/equipo?announced=true');
}

async function scheduleStudentAppointment(formData: FormData) {
  "use server";
  const profile = await requireProfile();
  if (!['tutor', 'admin'].includes(profile.role)) redirect('/equipo?error=forbidden');
  const studentId = String(formData.get('student_id') ?? '');
  const scheduledDate = String(formData.get('scheduled_date') ?? '');
  const startsAt = String(formData.get('starts_at') ?? '');
  const endsAt = String(formData.get('ends_at') ?? '');
  const reason = String(formData.get('reason') ?? '').trim();
  if (!studentId || !scheduledDate || !startsAt || !endsAt || endsAt <= startsAt || reason.length < 5) redirect('/equipo?error=Revisa los datos de la cita.');
  const supabase = await createSupabaseServerClient();
  const { data: membership } = await supabase.from('tutor_team_members').select('team:tutor_teams!inner(tutor_id)').eq('student_id', studentId).eq('status', 'active').eq('team.tutor_id', profile.id).maybeSingle();
  if (!membership && profile.role !== 'admin') redirect('/equipo?error=El alumno no pertenece a uno de tus equipos.');
  const { data: appointment, error } = await supabase.from('appointments').insert({
    student_id: studentId, tutor_id: profile.id, scheduled_date: scheduledDate, starts_at: startsAt,
    ends_at: endsAt, modality: 'presencial', location: 'Por confirmar', reason, status: 'confirmada',
  }).select('id').single();
  if (error || !appointment) redirect(`/equipo?error=${encodeURIComponent(error?.message ?? 'No se pudo crear la cita.')}`);
  await supabase.rpc('emit_notification', { p_user_id: studentId, p_event_type: 'appointment.created',
    p_title: 'Tu tutor agendó una cita', p_body: `${scheduledDate}, ${startsAt.slice(0,5)}-${endsAt.slice(0,5)}. ${reason}`,
    p_metadata: { appointment_id: appointment.id }, p_triggered_by: profile.id });
  revalidatePath('/equipo'); revalidatePath('/citas');
  redirect('/equipo?scheduled=true');
}

export default async function EquipoTutorialPage({
  searchParams,
}: {
  searchParams: Promise<{ team?: string; created?: string; joined?: string; sent?: string; announced?: string; scheduled?: string; published?: string; linked?: string; delivered?: string; error?: string }>;
}) {
  const profile = await requireProfile();
  if (profile.role === "teacher") redirect("/docente");
  const params = await searchParams;
  const supabase = await createSupabaseServerClient();
  const canManageTeam = ["tutor", "admin"].includes(profile.role);
  const canSendTeacherMessages = ["tutor", "admin"].includes(profile.role);

  const { data: teamsData, error: teamsError } = await supabase
    .from("tutor_teams")
    .select(`
      id,
      tutor_id,
      name,
      join_code,
      is_active,
      created_at,
      updated_at,
      tutor:profiles!tutor_teams_tutor_id_fkey(full_name,email),
      tutor_team_members(
        id,
        team_id,
        student_id,
        joined_at,
        status,
        student:students!tutor_team_members_student_id_fkey(
          student_code,
          profile:profiles!students_id_fkey(full_name,email)
        )
      )
    `)
    .order("created_at", { ascending: false });

  const teams = (teamsData ?? []) as unknown as TutorTeam[];
  // Si dos equipos se llaman igual, el codigo de union los distingue.
  const nameCounts = new Map<string, number>();
  for (const team of teams) nameCounts.set(team.name.trim().toLowerCase(), (nameCounts.get(team.name.trim().toLowerCase()) ?? 0) + 1);
  const teamLabel = (team: { name: string; join_code: string }) =>
    (nameCounts.get(team.name.trim().toLowerCase()) ?? 0) > 1 ? `${team.name} · ${team.join_code}` : team.name;
  const requestedTeam = params.team ? teams.find((team) => team.id === params.team) : null;
  const activeTeam = requestedTeam ?? teams.find((team) => team.is_active) ?? teams[0] ?? null;
  const studentTeam = profile.role === "student" ? activeTeam : null;

  const { data: channelData } = activeTeam
    ? await supabase.from("tutor_team_channel_items" as "notifications").select("id,team_id,author_id,kind,title,body,due_at,created_at,author:profiles!tutor_team_channel_items_author_id_fkey(full_name,email)").eq("team_id" as "id", activeTeam.id).order("created_at", { ascending: false }).limit(50)
    : { data: [] };
  const channelItems = (channelData ?? []) as unknown as ChannelItem[];
  const itemIds = channelItems.filter((item) => item.kind === "assignment").map((item) => item.id);
  const { data: progressData } = itemIds.length
    ? await supabase.from("tutor_team_item_progress" as "notifications").select("item_id,student_id,status,completed_at").in("item_id" as "id", itemIds)
    : { data: [] };
  const itemProgress = (progressData ?? []) as unknown as ItemProgress[];
  const assignmentsItems = channelItems.filter((item) => item.kind === "assignment");
  const generalItems = channelItems.filter((item) => item.kind !== "assignment");

  const memberIds = canManageTeam ? [...new Set(teams.flatMap((team) => (team.tutor_team_members ?? []).filter((member) => member.status === 'active').map((member) => member.student_id)))] : [];
  // This server-rendered value defines the rolling reporting window for tutors.
  // eslint-disable-next-line react-hooks/purity
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: incidentSignals }, { data: justificationSignals }, { data: attendanceSignals }] = memberIds.length
    ? await Promise.all([
        supabase.from('incidents').select('reported_by,priority,status,created_at').in('reported_by', memberIds).gte('created_at', since),
        supabase.from('justifications').select('student_id,status,created_at').in('student_id', memberIds).gte('created_at', since),
        supabase.from('appointment_attendance').select('status,recorded_at,appointment:appointments!inner(student_id)').in('appointment.student_id', memberIds).gte('recorded_at', since),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];

  // Ventana de 30 dias partida en 5 tramos de 6 dias para la grafica de tendencia.
  const sinceMs = Date.parse(since);
  const bucketMs = 6 * 86_400_000;
  const bucketLabels = Array.from({ length: 5 }, (_, index) =>
    new Date(sinceMs + index * bucketMs).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }),
  );
  const bucketOf = (iso: string | null) => Math.min(4, Math.max(0, Math.floor((Date.parse(iso ?? since) - sinceMs) / bucketMs)));

  const teamHealth = new Map(teams.map((team) => {
    const activeMembers = (team.tutor_team_members ?? []).filter((member) => member.status === 'active');
    const ids = new Set(activeMembers.map((member) => member.student_id));
    const studentOf = (row: { appointment: unknown }) => (row.appointment as { student_id: string }).student_id;
    const incidents = (incidentSignals ?? []).filter((row) => ids.has(row.reported_by));
    const justifications = (justificationSignals ?? []).filter((row) => ids.has(row.student_id));
    const absences = (attendanceSignals ?? []).filter((row) => ids.has(studentOf(row)) && row.status !== 'attended');
    const highOpen = incidents.filter((row) => row.priority === 'alta' && !['resuelta','cerrada'].includes(row.status));
    const score = incidents.length * 2 + highOpen.length * 2 + justifications.length + absences.length * 2;
    const level = score >= 8 ? 'red' : score >= 4 ? 'yellow' : 'green';

    const weekly = bucketLabels.map((label) => ({ label, incidencias: 0, justificantes: 0, inasistencias: 0 }));
    for (const row of incidents) weekly[bucketOf(row.created_at)].incidencias += 1;
    for (const row of justifications) weekly[bucketOf(row.created_at)].justificantes += 1;
    for (const row of absences) weekly[bucketOf(row.recorded_at)].inasistencias += 1;

    // Quien concentra las senales: ayuda a pasar del semaforo al seguimiento individual.
    const perStudent = new Map<string, number>();
    for (const row of incidents) perStudent.set(row.reported_by, (perStudent.get(row.reported_by) ?? 0) + 2);
    for (const row of justifications) perStudent.set(row.student_id, (perStudent.get(row.student_id) ?? 0) + 1);
    for (const row of absences) perStudent.set(studentOf(row), (perStudent.get(studentOf(row)) ?? 0) + 2);
    const byStudent = activeMembers
      .map((member) => ({
        id: member.student_id,
        name: member.student?.profile?.full_name ?? member.student?.profile?.email ?? member.student_id,
        score: perStudent.get(member.student_id) ?? 0,
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 5);

    return [team.id, {
      level, score, weekly, byStudent,
      incidents: incidents.length, highOpen: highOpen.length, justifications: justifications.length, absences: absences.length,
    }] as const;
  }));
  type TeamHealth = NonNullable<ReturnType<typeof teamHealth.get>>;
  const emptyHealth: TeamHealth = { level: 'green', score: 0, weekly: [], byStudent: [], incidents: 0, highOpen: 0, justifications: 0, absences: 0 };
  const healthCopy = { red: 'Requiere atención', yellow: 'En observación', green: 'Estable' } as const;
  const healthComposition = (health: TeamHealth) => [
    { label: 'Incidencias', value: health.incidents * 2, color: 'var(--error)', hint: `${health.incidents} × 2 pts` },
    { label: 'Alta prioridad abiertas', value: health.highOpen * 2, color: 'var(--chart-amber)', hint: `${health.highOpen} × 2 pts` },
    { label: 'Justificantes', value: health.justifications, color: 'var(--primary)', hint: `${health.justifications} × 1 pt` },
    { label: 'Inasistencias a tutoría', value: health.absences * 2, color: 'var(--chart-sky)', hint: `${health.absences} × 2 pts` },
  ];
  const activeHealth = activeTeam ? teamHealth.get(activeTeam.id) ?? emptyHealth : emptyHealth;

  const { data: teacherDirectoryData } = canSendTeacherMessages
    ? await supabase.rpc("get_teacher_directory")
    : { data: [] };
  const teacherDirectory = (teacherDirectoryData ?? []) as TeacherDirectoryRow[];
  const activeStudentIds=(activeTeam?.tutor_team_members??[]).filter((member)=>member.status==='active').map((member)=>member.student_id);
  const activeMembersCount = activeStudentIds.length;
  const [{data:linkedTeacherData},{data:approvedData}]=activeTeam&&canManageTeam?await Promise.all([
    supabase.from("tutor_team_teachers" as "notifications").select("teacher_id,teacher:profiles!tutor_team_teachers_teacher_id_fkey(full_name,email)").eq("team_id" as "id",activeTeam.id),
    activeStudentIds.length?supabase.from("justifications").select("id,folio,title,student_id,student:profiles!justifications_student_id_fkey(full_name,email)").in("student_id",activeStudentIds).eq("status","approved").order("updated_at",{ascending:false}) : Promise.resolve({data:[]}),
  ]):[{data:[]},{data:[]}];
  const linkedTeachers=(linkedTeacherData??[]) as unknown as Array<{teacher_id:string;teacher:{full_name:string|null;email:string}|null}>;
  const approvedJustifications=(approvedData??[]) as unknown as Array<{id:string;folio:string;title:string;student_id:string;student:{full_name:string|null;email:string}|null}>;
  const {data:deliveryData}=approvedJustifications.length
    ? await supabase.from("justification_teacher_deliveries" as "notifications").select("justification_id,teacher_id,status,teacher:profiles!justification_teacher_deliveries_teacher_id_fkey(full_name,email)").in("justification_id" as "id",approvedJustifications.map((item)=>item.id))
    : {data:[]};
  const deliveries=(deliveryData??[]) as unknown as Array<{justification_id:string;teacher_id:string;status:string;teacher:{full_name:string|null;email:string}|null}>;
  const deliveryOptions:DeliveryOption[]=approvedJustifications.map((item)=>({
    id:item.id,
    folio:item.folio,
    title:item.title,
    studentName:item.student?.full_name??item.student?.email??"Alumno",
    sentTo:deliveries.filter((delivery)=>delivery.justification_id===item.id).map((delivery)=>({name:delivery.teacher?.full_name??delivery.teacher?.email??"Docente",received:delivery.status==="received"})),
  }));

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Flujo tutorial</p>
        <h1 className="mt-2 text-2xl md:text-3xl font-headline font-bold text-on-surface">
          Equipo Tutorial
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-on-surface-variant">
          {profile.role === "student"
            ? "Únete al equipo de tu tutor con el código que te comparta. Desde ahí se conectan citas, justificaciones y avisos."
            : "Administra el código del equipo tutorial y coordina avisos académicos con docentes."}
        </p>
      </header>

      {params.created || params.joined || params.sent || params.announced || params.scheduled || params.published || params.linked || params.delivered ? (
        <p className="rounded border border-tertiary/40 bg-tertiary-container/20 p-3 text-sm font-semibold text-on-tertiary-container">
          {params.created ? "Equipo creado correctamente." : params.joined ? "Te uniste al equipo tutorial." : params.linked ? "Docente vinculado al grupo." : params.delivered ? "Justificante enviado al docente para confirmar recepción." : params.published ? "Publicación agregada al canal y notificada por correo." : params.announced ? 'Aviso enviado al grupo y agregado a la cola de correo.' : params.scheduled ? 'Cita agendada y notificada al alumno.' : "Notificación enviada al docente."}
        </p>
      ) : null}

      {params.error ? (
        <p className="rounded border border-error/40 bg-error-container/20 p-3 text-sm font-semibold text-on-error-container">
          No se pudo completar la acción: {params.error === "forbidden" ? "tu rol no tiene permiso para esta operación." : params.error}
        </p>
      ) : null}

      {requestedTeam ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-outline-variant bg-surface-container p-4">
          <div className="flex items-center gap-3"><Link href="/equipo" className="grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface" aria-label="Volver a mis equipos"><span className="material-symbols-outlined">arrow_back</span></Link><div><p className="text-xs font-semibold uppercase text-primary">Espacio de trabajo</p><p className="font-bold text-on-surface">{requestedTeam.name}</p></div></div>
          <span className="rounded-full bg-tertiary-container px-3 py-1 text-xs font-semibold text-on-tertiary-container">Equipo activo</span>
        </div>
      ) : <>

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs uppercase text-on-surface-variant">Rol actual</p>
          <p className="mt-2 text-lg font-bold text-on-surface">{ROLE_LABELS[profile.role]}</p>
        </div>
        <div className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs uppercase text-on-surface-variant">Equipos visibles</p>
          <p className="mt-2 text-3xl font-bold text-on-surface">{teams.length}</p>
        </div>
        <div className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs uppercase text-on-surface-variant">Docentes para aviso</p>
          <p className="mt-2 text-3xl font-bold text-primary">{teacherDirectory.length}</p>
        </div>
      </section>

      {profile.role === "student" ? (
        <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Mi equipo tutorial</h2>
          {studentTeam ? (
            <div className="mt-4 rounded border border-outline-variant bg-surface p-4">
              <p className="text-base font-semibold text-on-surface">{studentTeam.name}</p>
              <p className="mt-1 text-sm text-on-surface-variant">
                Tutor: {studentTeam.tutor?.full_name ?? studentTeam.tutor?.email ?? studentTeam.tutor_id}
              </p>
              <p className="mt-3 text-xs text-on-surface-variant">
                Desde este equipo se conectan tus citas, justificaciones y avisos tutoriales.
              </p>
            </div>
          ) : (
            <p className="mt-4 rounded border border-outline-variant bg-surface p-3 text-sm text-on-surface-variant">
              Todavía no perteneces a un equipo. Ingresa el código que te compartió tu tutor.
            </p>
          )}
          <h3 className="mt-5 text-xs font-semibold uppercase text-on-surface-variant">Unirse por código</h3>
          <form action={joinTeam} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              name="join_code"
              aria-label="Código del equipo (6 caracteres)"
              className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm uppercase tracking-widest text-on-surface sm:max-w-64"
              placeholder="ABC123"
              maxLength={6}
              required
            />
            <SubmitButton className="rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary disabled:opacity-60" pendingLabel="Entrando...">
              Entrar al equipo
            </SubmitButton>
          </form>
        </section>
      ) : null}

      {canManageTeam ? (
        <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Crear equipo de tutor</h2>
          <form action={createTeam} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              name="name"
              aria-label="Nombre del equipo"
              required
              minLength={3}
              maxLength={80}
              className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface sm:max-w-md"
              placeholder="Equipo TSU Desarrollo de Software"
            />
            <SubmitButton className="rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary disabled:opacity-60" pendingLabel="Generando...">
              Generar código
            </SubmitButton>
          </form>
        </section>
      ) : null}

      <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Equipos y alumnos</h2>
          {teamsError ? <span className="text-xs font-semibold text-error">{teamsError.message}</span> : null}
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {teams.length === 0 && !teamsError ? (
            <p className="rounded border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant lg:col-span-2">
              Aún no hay equipos visibles para tu cuenta.
            </p>
          ) : null}

          {teams.map((team) => {
            const health = teamHealth.get(team.id) ?? emptyHealth;
            const healthStyle = health.level === 'red' ? 'border-error/40 bg-error/5' : health.level === 'yellow' ? 'border-[color:var(--chart-amber)]/40 bg-[color:var(--chart-amber)]/5' : 'border-tertiary/40 bg-tertiary/5';
            const healthText = health.level === 'red' ? 'text-error' : health.level === 'yellow' ? 'text-[color:var(--chart-amber)]' : 'text-tertiary';
            return (
            <article key={team.id} className="rounded border border-outline-variant bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-on-surface">{teamLabel(team)}</h3>
                  <p className="mt-1 text-xs text-on-surface-variant">
                    Tutor: {team.tutor?.full_name ?? team.tutor?.email ?? team.tutor_id}
                  </p>
                </div>
                <div className="rounded border border-primary bg-primary-container px-3 py-2 text-center">
                  <p className="text-xs font-semibold uppercase text-on-primary-container">Código</p>
                  <p className="font-mono text-lg font-black tracking-widest text-on-primary-container">{team.join_code}</p>
                </div>
              </div>
              {canManageTeam ? <div className={`mt-4 rounded-lg border p-4 ${healthStyle}`}>
                <div className="flex items-center gap-4">
                  <HealthGauge score={health.score} level={health.level} className="w-32 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">Salud del grupo</p>
                    <p className={`text-base font-bold ${healthText}`}>{healthCopy[health.level]}</p>
                    <p className="mt-1 text-xs text-on-surface-variant">Puntos de los últimos 30 días · 0-3 estable · 4-7 observación · 8 o más, atención</p>
                  </div>
                </div>
                <StackedBar className="mt-3" segments={healthComposition(health)} emptyLabel="Sin señales en 30 días: ninguna incidencia, justificante ni inasistencia." />
                <p className="mt-2 text-xs text-on-surface-variant">Indicador orientativo para priorizar seguimiento; revisa el contexto individual antes de intervenir.</p>
              </div> : null}
              <div className="mt-4 space-y-2">
                {(team.tutor_team_members ?? []).filter((member) => member.status === "active").length === 0 ? (
                  <p className="rounded border border-outline-variant bg-surface-container p-3 text-xs text-on-surface-variant">
                    Sin alumnos activos en este equipo.
                  </p>
                ) : null}
                {(team.tutor_team_members ?? []).map((member) => (
                  <div key={member.id} className="rounded border border-outline-variant bg-surface-container p-3">
                    <p className="text-sm font-semibold text-on-surface">
                      {member.student?.profile?.full_name ?? member.student?.profile?.email ?? member.student_id}
                    </p>
                    <p className="mt-1 text-xs text-on-surface-variant">
                      Matrícula {member.student?.student_code ?? "pendiente"} · {member.status === "active" ? "Activo" : "Retirado del equipo"}
                    </p>
                  </div>
                ))}
              </div>
              <Link href={`/equipo?team=${team.id}`} aria-label={`Abrir espacio de trabajo de ${teamLabel(team)}`} className="mt-4 flex w-full items-center justify-center gap-2 rounded border border-primary px-4 py-2.5 text-sm font-bold text-primary transition hover:bg-primary-container hover:text-on-primary-container">
                <span className="material-symbols-outlined text-[18px]">groups</span>
                Abrir espacio de trabajo
              </Link>
            </article>
            );
          })}
        </div>
      </section>
      </>}

      {activeTeam ? (
        <section id="panel-equipo" className="scroll-mt-20 rounded-lg border border-primary/40 bg-surface-container p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-xs font-semibold uppercase text-primary">Panel del equipo · Canal</p><h2 className="mt-1 text-xl font-bold text-on-surface">General · {teamLabel(activeTeam)}</h2><p className="mt-1 text-xs text-on-surface-variant">Publica comentarios, asignaciones y recordatorios para este grupo.</p></div>
            <span className="rounded-full bg-primary-container px-3 py-1 text-xs text-on-primary-container">{channelItems.length} publicaciones</span>
          </div>
          <nav className="mt-5 flex flex-wrap gap-2 border-b border-outline-variant pb-3">
            {[['Inicio','#panel-equipo'],['General','#general'],['Asignaciones','#asignaciones'],['Integrantes','#integrantes']].map(([label, href]) => <a key={label} href={href} className="inline-flex min-h-11 items-center rounded-full bg-surface px-4 text-xs font-semibold text-on-surface-variant hover:bg-primary-container hover:text-on-primary-container">{label}</a>)}
          </nav>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <div className="rounded border border-outline-variant bg-surface p-3"><p className="text-xs uppercase text-on-surface-variant">Integrantes activos</p><p className="mt-1 text-2xl font-black text-on-surface">{(activeTeam.tutor_team_members ?? []).filter((member) => member.status === 'active').length}</p></div>
            <div className="rounded border border-outline-variant bg-surface p-3"><p className="text-xs uppercase text-on-surface-variant">Asignaciones</p><p className="mt-1 text-2xl font-black text-primary">{assignmentsItems.length}</p></div>
            <div className="rounded border border-outline-variant bg-surface p-3"><p className="text-xs uppercase text-on-surface-variant">Próximas entregas</p><p className="mt-1 text-2xl font-black text-on-surface">{assignmentsItems.filter((item) => item.due_at && new Date(item.due_at) >= new Date()).length}</p></div>
          </div>
          {canManageTeam ? (
            <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
              <div className="min-w-0 rounded border border-outline-variant bg-surface p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div><p className="text-xs font-semibold uppercase tracking-wide text-primary">Señales del grupo</p><h3 className="text-sm font-bold text-on-surface">Últimos 30 días por tramo</h3></div>
                  <ul className="flex flex-wrap gap-3 text-xs text-on-surface-variant">
                    {[['Incidencias', 'var(--error)'], ['Justificantes', 'var(--primary)'], ['Inasistencias', 'var(--chart-sky)']].map(([label, color]) => <li key={label} className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />{label}</li>)}
                  </ul>
                </div>
                <div className="mt-3">
                  <SignalTrend
                    data={activeHealth.weekly}
                    emptyLabel="Sin señales registradas en los últimos 30 días."
                    series={[
                      { key: 'incidencias', label: 'Incidencias', color: 'var(--error)' },
                      { key: 'justificantes', label: 'Justificantes', color: 'var(--primary)' },
                      { key: 'inasistencias', label: 'Inasistencias', color: 'var(--chart-sky)' },
                    ]}
                  />
                </div>
              </div>
              <div className="min-w-0 rounded border border-outline-variant bg-surface p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">Seguimiento individual</p>
                <h3 className="text-sm font-bold text-on-surface">Integrantes con más señales</h3>
                {activeHealth.byStudent.length === 0 ? (
                  <p className="mt-3 rounded border border-dashed border-outline-variant p-3 text-xs text-on-surface-variant">Ningún integrante acumula señales en el periodo.</p>
                ) : (
                  <ol className="mt-3 space-y-2.5">
                    {activeHealth.byStudent.map((entry) => (
                      <li key={entry.id}>
                        <div className="flex items-center justify-between gap-3 text-xs"><span className="min-w-0 truncate font-semibold text-on-surface">{entry.name}</span><span className="shrink-0 text-on-surface-variant">{entry.score} pts</span></div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-outline-variant/40"><div className="chart-grow h-full rounded-full bg-primary" style={{ width: `${Math.round((entry.score / Math.max(1, activeHealth.byStudent[0].score)) * 100)}%` }} /></div>
                      </li>
                    ))}
                  </ol>
                )}
                <p className="mt-3 text-xs text-on-surface-variant">Mismos puntos que la salud del grupo: cada incidencia o inasistencia suma 2 y cada justificante, 1.</p>
              </div>
            </div>
          ) : null}
          <form id="general" action={publishChannelItem} className="mt-5 scroll-mt-20 rounded border border-outline-variant bg-surface p-4">
            <input type="hidden" name="team_id" value={activeTeam.id} />
            <label className="block text-xs font-medium text-on-surface-variant">
              Tipo de publicación
              <select name="kind" className="mt-1 block rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface">
                <option value="comment">Comentario</option>
                {canManageTeam ? <><option value="assignment">Asignación</option><option value="reminder">Recordatorio</option></> : null}
              </select>
            </label>
            {canManageTeam ? <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="block min-w-0 text-xs font-medium text-on-surface-variant">Título (asignación o recordatorio)<input name="title" className="mt-1 w-full min-w-0 rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface" /></label><label className="block min-w-0 text-xs font-medium text-on-surface-variant">Fecha límite (opcional)<input name="due_at" type="datetime-local" className="date-input-dark mt-1 w-full min-w-0 rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface" /></label></div> : null}
            <textarea name="body" required minLength={2} rows={3} aria-label="Mensaje para el canal General" placeholder="Escribe en el canal General..." className="mt-3 w-full rounded border border-outline-variant bg-surface-container px-3 py-2 text-sm text-on-surface" />
            <SubmitButton className="mt-3 rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary" pendingLabel="Publicando...">Publicar y notificar</SubmitButton>
          </form>
          <div className="mt-5 space-y-3">
            {generalItems.length === 0 ? <p className="rounded border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant">Todavía no hay publicaciones en General.</p> : null}
            {generalItems.map((item) => <article key={item.id} className="rounded border border-outline-variant bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2"><span className="rounded-full bg-primary-container/40 px-2 py-1 text-xs font-bold uppercase text-primary">{item.kind === "assignment" ? "Asignación" : item.kind === "reminder" ? "Recordatorio" : "Comentario"}</span><span className="text-xs text-on-surface-variant">{item.author?.full_name ?? item.author?.email ?? "Integrante"} · {new Date(item.created_at).toLocaleString("es-MX")}</span></div>
              {item.title ? <h3 className="mt-3 font-bold text-on-surface">{item.title}</h3> : null}<p className="mt-2 whitespace-pre-wrap text-sm text-on-surface">{item.body}</p>
              {item.due_at ? <p className="mt-3 text-xs font-semibold text-primary">Fecha límite: {new Date(item.due_at).toLocaleString("es-MX")}</p> : null}
            </article>)}
          </div>
          <div id="asignaciones" className="mt-8 scroll-mt-20 border-t border-outline-variant pt-5">
            <div className="flex items-center justify-between"><div><p className="text-xs font-semibold uppercase text-primary">Trabajo tutorial</p><h3 className="mt-1 text-lg font-bold text-on-surface">Asignaciones</h3></div><span className="text-xs text-on-surface-variant">{assignmentsItems.length} registradas</span></div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">{assignmentsItems.length === 0 ? <p className="text-sm text-on-surface-variant">No hay asignaciones publicadas.</p> : assignmentsItems.map((item) => {
              const completedByMe = itemProgress.some((progress) => progress.item_id === item.id && progress.student_id === profile.id);
              const completedCount = itemProgress.filter((progress) => progress.item_id === item.id).length;
              const overdue = item.due_at && new Date(item.due_at) < new Date();
              return <article key={item.id} className="rounded border border-outline-variant bg-surface p-4"><div className="flex items-start justify-between gap-2"><h4 className="font-bold text-on-surface">{item.title}</h4>{overdue ? <span className="rounded bg-error-container px-2 py-1 text-xs font-bold text-on-error-container">Vencida</span> : null}</div><p className="mt-2 text-sm text-on-surface-variant">{item.body}</p>{item.due_at ? <p className="mt-3 text-xs font-semibold text-primary">Entrega: {new Date(item.due_at).toLocaleString('es-MX')}</p> : null}{canManageTeam ? <div className="mt-3 flex items-center gap-3"><ProgressRing value={completedCount} total={activeMembersCount} size={48} color={completedCount >= activeMembersCount && activeMembersCount > 0 ? 'var(--tertiary)' : 'var(--primary)'} label={`${completedCount} de ${activeMembersCount} integrantes completaron`} /><p className="text-xs text-on-surface-variant">Completada por <span className="font-semibold text-on-surface">{completedCount}</span> de {activeMembersCount} integrante(s).</p></div> : <form action={updateAssignmentProgress} className="mt-3"><input type="hidden" name="item_id" value={item.id}/><input type="hidden" name="team_id" value={activeTeam.id}/><input type="hidden" name="completed" value={String(!completedByMe)}/><SubmitButton className={`rounded px-3 py-2 text-xs font-bold ${completedByMe ? 'border border-tertiary text-tertiary' : 'bg-primary-container text-on-primary-container'}`} pendingLabel="Guardando...">{completedByMe ? 'Marcar como pendiente' : 'Marcar como completada'}</SubmitButton></form>}</article>;
            })}</div>
          </div>
          <div id="integrantes" className="mt-8 scroll-mt-20 border-t border-outline-variant pt-5"><p className="text-xs font-semibold uppercase text-primary">Directorio</p><h3 className="mt-1 text-lg font-bold text-on-surface">Integrantes</h3><div className="mt-4 grid gap-2 sm:grid-cols-2"><div className="rounded border border-outline-variant bg-surface p-3"><p className="text-sm font-bold text-on-surface">{activeTeam.tutor?.full_name ?? activeTeam.tutor?.email}</p><p className="text-xs text-on-surface-variant">Tutor · Responsable del equipo</p></div>{(activeTeam.tutor_team_members ?? []).map((member) => <div key={member.id} className={`rounded border p-3 ${member.status === 'active' ? 'border-outline-variant bg-surface' : 'border-outline-variant bg-surface-container-high opacity-60'}`}><p className="text-sm font-bold text-on-surface">{member.student?.profile?.full_name ?? member.student?.profile?.email}</p><p className="text-xs text-on-surface-variant">Alumno · {member.student?.student_code ?? 'Sin matrícula'} · {member.status === 'active' ? 'Activo' : 'Retirado'}</p></div>)}</div></div>
        </section>
      ) : null}

      {canManageTeam && activeTeam ? (
        <section className="grid gap-6 lg:grid-cols-2">
          <form action={sendTeamAnnouncement} className="rounded-lg border border-outline-variant bg-surface-container p-5">
            <input type="hidden" name="team_id" value={activeTeam.id} />
            <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Aviso al grupo</h2>
            <p className="mt-2 text-xs text-on-surface-variant">Se entrega dentro de SyncUT y se agrega a la cola de correo de cada alumno, respetando sus preferencias.</p>
            <input name="title" required minLength={3} maxLength={120} aria-label="Asunto del aviso" placeholder="Asunto del aviso" className="mt-4 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            <textarea name="body" required minLength={5} rows={4} aria-label="Mensaje para todo el equipo" placeholder="Mensaje para todo el equipo" className="mt-3 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            <SubmitButton className="mt-3 rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary" pendingLabel="Enviando...">Enviar al grupo</SubmitButton>
          </form>

          <form action={scheduleStudentAppointment} className="rounded-lg border border-outline-variant bg-surface-container p-5">
            <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Agendar cita con alumno</h2>
            <label className="mt-4 block text-xs font-medium text-on-surface-variant">
              Alumno
            <select name="student_id" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">
              <option value="">Selecciona alumno</option>
              {(activeTeam.tutor_team_members ?? []).filter((member) => member.status === 'active').map((member) => (
                <option key={member.id} value={member.student_id}>{member.student?.profile?.full_name ?? member.student?.profile?.email ?? member.student_id}</option>
              ))}
              {(activeTeam.tutor_team_members ?? []).filter((member) => member.status !== 'active').map((member) => (
                <option key={member.id} value="" disabled>{member.student?.profile?.full_name ?? member.student?.profile?.email ?? member.student_id} · retirado</option>
              ))}
            </select>
            </label>
            {(activeTeam.tutor_team_members ?? []).some((member) => member.status !== 'active') ? <p className="mt-2 text-xs text-on-surface-variant">Los alumnos retirados se muestran como referencia, pero no se puede agendar una cita hasta que vuelvan a unirse a este equipo.</p> : null}
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
              <label className="block text-xs font-medium text-on-surface-variant">Fecha<input name="scheduled_date" type="date" min={new Date().toISOString().slice(0,10)} required className="mt-1 w-full rounded border border-outline-variant bg-surface px-2 py-2 text-sm text-on-surface" /></label>
              <label className="block text-xs font-medium text-on-surface-variant">Inicio<input name="starts_at" type="time" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-2 py-2 text-sm text-on-surface" /></label>
              <label className="block text-xs font-medium text-on-surface-variant">Fin<input name="ends_at" type="time" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-2 py-2 text-sm text-on-surface" /></label>
            </div>
            <textarea name="reason" required minLength={5} rows={3} aria-label="Motivo y objetivo de la cita" placeholder="Motivo y objetivo de la cita" className="mt-3 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            <SubmitButton className="mt-3 rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary" pendingLabel="Agendando...">Agendar y notificar</SubmitButton>
          </form>
        </section>
      ) : null}

      {canSendTeacherMessages && activeTeam ? (
        <section className="grid gap-6 lg:grid-cols-2">
          <form action={linkTeacher} className="rounded-lg border border-outline-variant bg-surface-container p-5"><input type="hidden" name="team_id" value={activeTeam.id}/><h2 className="text-sm font-semibold uppercase text-on-surface-variant">Docentes del grupo</h2><p className="mt-2 text-xs text-on-surface-variant">Relaciona únicamente a docentes que atienden este grupo.</p><label className="mt-4 block text-xs font-medium text-on-surface-variant">Docente a vincular<select name="teacher_id" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"><option value="">Selecciona docente</option>{teacherDirectory.filter((teacher)=>!linkedTeachers.some((linked)=>linked.teacher_id===teacher.id)).map((teacher)=><option key={teacher.id} value={teacher.id}>{teacher.full_name} · {teacher.department}</option>)}</select></label><SubmitButton className="mt-3 rounded bg-primary-container px-4 py-2 text-sm font-bold text-on-primary-container" pendingLabel="Vinculando...">Vincular al grupo</SubmitButton><div className="mt-4 flex flex-wrap gap-2">{linkedTeachers.map((linked)=><span key={linked.teacher_id} className="rounded-full bg-surface px-3 py-1 text-xs text-on-surface">{linked.teacher?.full_name??linked.teacher?.email}</span>)}</div></form>
          <form id="enviar-justificante" action={deliverJustification} className="scroll-mt-20 rounded-lg border border-outline-variant bg-surface-container p-5"><input type="hidden" name="team_id" value={activeTeam.id}/><h2 className="text-sm font-semibold uppercase text-on-surface-variant">Enviar justificante aprobado</h2><p className="mt-2 text-xs text-on-surface-variant">El docente deberá confirmar recepción para cerrar la entrega.</p><DeliveryPicker options={deliveryOptions}/><label className="mt-3 block text-xs font-medium text-on-surface-variant">Docente que lo recibe<select name="teacher_id" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"><option value="">Selecciona docente vinculado</option>{linkedTeachers.map((linked)=><option key={linked.teacher_id} value={linked.teacher_id}>{linked.teacher?.full_name??linked.teacher?.email}</option>)}</select></label><SubmitButton className="mt-3 rounded bg-primary-container px-4 py-2 text-sm font-bold text-on-primary-container" pendingLabel="Enviando...">Enviar para recepción</SubmitButton></form>
        </section>
      ) : null}

      {canSendTeacherMessages && activeTeam ? (
        <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Aviso tutor-docente</h2>
          <form action={sendTeacherMessage} className="mt-4 grid gap-4 md:grid-cols-2">
            <input type="hidden" name="team_id" value={activeTeam.id} />
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-on-surface-variant" htmlFor="teacher_id">
                Docente
              </label>
              <select id="teacher_id" name="teacher_id" className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" required>
                <option value="">Selecciona docente</option>
                {teacherDirectory.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>
                    {teacher.full_name} · {teacher.department}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-on-surface-variant" htmlFor="title">
                Asunto
              </label>
              <input id="title" name="title" className="w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" required />
            </div>
            <div className="md:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold uppercase text-on-surface-variant" htmlFor="body">
                Mensaje
              </label>
              <textarea
                id="body"
                name="body"
                className="min-h-28 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
                required
              />
            </div>
            <div className="md:col-span-2">
              <SubmitButton className="rounded bg-primary px-4 py-2 text-sm font-bold text-on-primary disabled:opacity-60" pendingLabel="Enviando...">
                Enviar notificación
              </SubmitButton>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
