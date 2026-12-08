import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { Tables } from "@plataforma/types";

import { ModalityDetailsFields } from "@/components/appointments/modality-details-fields";
import { AppointmentSlotPicker } from "@/components/appointments/appointment-slot-picker";
import { SubmitButton } from "@/components/forms/submit-button";
import { DonutChart } from "@/components/charts/donut-chart";
import { SignalTrend } from "@/components/charts/signal-trend";
import { StackedBar } from "@/components/charts/stacked-bar";
import { ActionFeedback } from "@/components/ui/action-feedback";
import { feedbackUrl } from "@/lib/action-feedback";
import { requireProfile } from "@/lib/auth/session";
import { hasPermission, type UserRole } from "@/lib/auth/roles";
import { createSupabaseServerClient } from "@/lib/supabase/server";

type AppointmentStatus = Tables<"appointments">["status"];
type AppointmentModality = Tables<"appointments">["modality"];

type ProfileSummary = {
  full_name: string | null;
  email: string;
};

type AppointmentRow = Tables<"appointments"> & {
  student: ProfileSummary | null;
  tutor: ProfileSummary | null;
};

type AssignmentRow = Pick<Tables<"tutorship_assignments">, "tutor_id" | "student_id"> & {
  tutor: ProfileSummary | null;
};

type SessionNoteRow = Tables<"tutoring_session_notes"> & {
  author: ProfileSummary | null;
};

type AvailabilityRow = Tables<"tutor_availability"> & {
  tutor: ProfileSummary | null;
};

type AuditEventRow = Tables<"appointment_audit_events"> & {
  actor: ProfileSummary | null;
};

type AttendanceStatus = Tables<"appointment_attendance">["status"];

type AttendanceRow = Tables<"appointment_attendance"> & {
  recorder: ProfileSummary | null;
};

const dayLabels = ["Domingo", "Lunes", "Martes", "Miercoles", "Jueves", "Viernes", "Sabado"];

const statusLabels: Record<AppointmentStatus, string> = {
  pendiente: "Pendiente",
  confirmada: "Confirmada",
  cancelada: "Cancelada",
  completada: "Completada",
  no_asistio: "No asistio",
};

// A2/A4 (auditoria UX 2026-12-06): la agenda mostraba las 23 citas con todos
// sus formularios abiertos (25 pantallas en movil). Ahora va por pestañas y
// paginada, con los formularios secundarios plegados.
const APPOINTMENT_PAGE_SIZE = 10;
const ACTIVE_STATUSES: AppointmentStatus[] = ["pendiente", "confirmada"];

const auditEventLabels: Record<string, string> = {
  created: "Cita solicitada",
  status_changed: "Cambio de estado",
  attendance_recorded: "Asistencia registrada",
  note_added: "Seguimiento registrado",
};

const statusChipClass: Record<AppointmentStatus, string> = {
  pendiente: "border-[var(--chart-amber)] text-on-surface",
  confirmada: "border-primary text-primary",
  completada: "border-tertiary text-tertiary",
  cancelada: "border-outline-variant text-on-surface-variant",
  no_asistio: "border-error text-error",
};

const attendanceLabels: Record<AttendanceStatus, string> = {
  attended: "Asistio",
  no_show: "No asistio",
  excused_absence: "Ausencia justificada",
};

function isAppointmentModality(value: string): value is AppointmentModality {
  return value === "presencial" || value === "virtual";
}

function isAppointmentStatus(value: string): value is AppointmentStatus {
  return ["pendiente", "confirmada", "cancelada", "completada", "no_asistio"].includes(value);
}

function isAttendanceStatus(value: string): value is AttendanceStatus {
  return ["attended", "no_show", "excused_absence"].includes(value);
}

function isHttpUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function getAppointmentModalityDetails(
  modality: AppointmentModality,
  location: string,
  meetingUrl: string,
) {
  if (modality === "presencial") {
    if (location.length < 3 || meetingUrl) return null;
    return { location, meetingUrl: null };
  }

  if (!isHttpUrl(meetingUrl) || location) return null;
  return { location: null, meetingUrl };
}

function getAvailabilityLocation(modality: AppointmentModality, location: string) {
  if (modality === "presencial") {
    return location.length >= 3 ? location : null;
  }

  return isHttpUrl(location) ? location : null;
}

function toMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

function getDayOfWeek(date: string) {
  return new Date(`${date}T00:00:00`).getDay();
}

function isAllowedTransition(current: AppointmentStatus, next: AppointmentStatus) {
  const allowed: Record<AppointmentStatus, AppointmentStatus[]> = {
    pendiente: ["confirmada", "cancelada"],
    confirmada: ["completada", "cancelada", "no_asistio"],
    cancelada: [],
    completada: [],
    no_asistio: [],
  };

  return allowed[current].includes(next);
}

function canControlAppointment(
  role: UserRole,
  profileId: string,
  appointment: Pick<Tables<"appointments">, "student_id" | "tutor_id">,
  nextStatus: AppointmentStatus,
) {
  if (hasPermission(role, "appointments:oversight")) {
    return true;
  }

  if (hasPermission(role, "appointments:confirm") && appointment.tutor_id === profileId) {
    return ["confirmada", "completada", "cancelada", "no_asistio"].includes(nextStatus);
  }

  return nextStatus === "cancelada" && appointment.student_id === profileId;
}

// A7 (auditoria UX 2026-12-06): confirmar, publicar horario, registrar
// asistencia y seguimiento terminaban en silencio. Todas las salidas avisan.
function citasError(message: string): never {
  redirect(feedbackUrl("/citas", "error", message));
}

function citasExito(message: string): never {
  redirect(feedbackUrl("/citas", "exito", message));
}

const statusChangeSuccess: Record<AppointmentStatus, string> = {
  pendiente: "La cita volvió a pendiente.",
  confirmada: "Cita confirmada. El alumno recibirá el aviso.",
  cancelada: "Cita cancelada. La otra persona recibirá el aviso.",
  completada: "Cita marcada como completada.",
  no_asistio: "Cita marcada como no asistió.",
};

async function createAppointment(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  if (profile.role !== "student") {
    citasError("Solo un estudiante puede solicitar una cita.");
  }

  const supabase = await createSupabaseServerClient();

  const tutorId = String(formData.get("tutor_id") ?? "");
  const scheduledDate = String(formData.get("scheduled_date") ?? "");
  const startsAt = String(formData.get("starts_at") ?? "");
  const endsAt = String(formData.get("ends_at") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();

  if (!tutorId || !scheduledDate || !startsAt || !endsAt) {
    citasError("Elige tutor, día y horario antes de enviar la solicitud.");
  }

  if (reason.length < 10) {
    citasError("Describe el motivo de la tutoría con al menos 10 caracteres.");
  }

  const today = new Date().toISOString().slice(0, 10);
  if (scheduledDate < today) {
    citasError("No puedes agendar una cita en una fecha que ya paso.");
  }

  if (toMinutes(startsAt) >= toMinutes(endsAt)) {
    citasError("El horario seleccionado no es valido.");
  }

  const { data: assignment } = await supabase
    .from("tutorship_assignments")
    .select("id")
    .eq("student_id", profile.id)
    .eq("tutor_id", tutorId)
    .eq("status", "active")
    .maybeSingle();

  if (!assignment) {
    citasError("No tienes una tutoría activa con ese tutor.");
  }

  const { data: availability } = await supabase
    .from("tutor_availability")
    .select("id, starts_at, ends_at, modality, location")
    .eq("tutor_id", tutorId)
    .eq("day_of_week", getDayOfWeek(scheduledDate))
    .eq("active", true);

  // El bloque publicado manda: la modalidad y el lugar se heredan de aqui en
  // lugar de pedirse aparte, que era lo que producia combinaciones imposibles
  // y un rechazo sin explicacion.
  const slot =
    (availability ?? []).find((item) => item.starts_at === startsAt && item.ends_at === endsAt) ??
    (availability ?? []).find(
      (item) =>
        toMinutes(startsAt) >= toMinutes(item.starts_at) &&
        toMinutes(endsAt) <= toMinutes(item.ends_at),
    );

  if (!slot) {
    citasError("Ese horario ya no está publicado por tu tutor. Actualiza la página y elige otro.");
  }

  const modality = isAppointmentModality(slot.modality) ? slot.modality : "presencial";
  const slotLocation = (slot.location ?? "").trim();
  const modalityDetails = getAppointmentModalityDetails(
    modality,
    modality === "presencial" ? slotLocation : "",
    modality === "virtual" ? slotLocation : "",
  );

  if (!modalityDetails) {
    citasError("Ese bloque de disponibilidad esta incompleto. Avisa a tu tutor para que lo corrija.");
  }

  const { data: existingAppointment } = await supabase
    .from("appointments")
    .select("id")
    .eq("tutor_id", tutorId)
    .eq("scheduled_date", scheduledDate)
    .eq("starts_at", startsAt)
    .eq("ends_at", endsAt)
    .in("status", ["pendiente", "confirmada"])
    .limit(1)
    .maybeSingle();

  if (existingAppointment) {
    citasError("Ese horario acaba de ocuparse. Elige otro bloque disponible.");
  }

  const { data: appointment, error: appointmentError } = await supabase
    .from("appointments")
    .insert({
      student_id: profile.id,
      tutor_id: tutorId,
      scheduled_date: scheduledDate,
      starts_at: startsAt,
      ends_at: endsAt,
      modality,
      reason,
      location: modalityDetails.location,
      meeting_url: modalityDetails.meetingUrl,
    })
    .select("id")
    .single();

  if (appointmentError || !appointment) {
    // Sin esta rama un rechazo de RLS era indistinguible de un exito.
    console.error("createAppointment", appointmentError);
    citasError("No pudimos registrar la solicitud. Intenta de nuevo en un momento.");
  }

  await supabase.from("appointment_audit_events").insert({
    appointment_id: appointment.id,
    actor_id: profile.id,
    event_type: "created",
    to_status: "pendiente",
    note: "Solicitud de cita creada desde el portal.",
  });

  await supabase.rpc("emit_notification", {
    p_user_id: tutorId,
    p_event_type: "appointment.created",
    p_title: "Nueva solicitud de tutoría",
    p_body: `${profile.fullName} solicitó una cita para el ${scheduledDate} de ${startsAt} a ${endsAt}.`,
    p_metadata: {
      appointment_id: appointment.id,
      student_id: profile.id,
      tutor_id: tutorId,
    },
    p_triggered_by: profile.id,
  });

  revalidatePath("/citas");
  revalidatePath("/dashboard");
  citasExito("Solicitud enviada. Tu tutor recibirá el aviso.");
}

async function updateAppointmentStatus(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");
  const status = String(formData.get("status") ?? "");

  if (!id || !isAppointmentStatus(status)) {
    citasError("Acción no válida para esta cita.");
  }

  const { data: current } = await supabase
    .from("appointments")
    .select("student_id, tutor_id, status")
    .eq("id", id)
    .maybeSingle();

  if (!current) {
    citasError("No encontramos la cita o ya no tienes acceso a ella.");
  }

  if (!isAllowedTransition(current.status, status)) {
    citasError(`La cita está ${statusLabels[current.status].toLowerCase()} y no puede pasar a ${statusLabels[status].toLowerCase()}.`);
  }

  if (!canControlAppointment(profile.role, profile.id, current, status)) {
    citasError("Tu rol no puede hacer ese cambio en la cita.");
  }

  const { error } = await supabase.rpc("change_appointment_status", {
    p_appointment_id: id,
    p_status: status,
  });

  if (error) {
    console.error("Unable to change appointment status", error);
    citasError("No pudimos actualizar la cita. Intenta de nuevo.");
  }

  {
    await supabase.from("appointment_audit_events").insert({
      appointment_id: id,
      actor_id: profile.id,
      event_type: "status_changed",
      from_status: current.status,
      to_status: status,
      note: `Cambio de estado: ${statusLabels[current.status]} a ${statusLabels[status]}.`,
    });
    const { data: appointment } = await supabase
      .from("appointments")
      .select("student_id, tutor_id, scheduled_date, starts_at, ends_at")
      .eq("id", id)
      .maybeSingle();

    if (appointment) {
      const targetUserId = profile.id === appointment.student_id ? appointment.tutor_id : appointment.student_id;
      await supabase.rpc("emit_notification", {
        p_user_id: targetUserId,
        p_event_type: status === "completada" ? "appointment.completed" : "appointment.status_changed",
        p_title: `Cita ${statusLabels[status].toLowerCase()}`,
        p_body: `La cita del ${appointment.scheduled_date} de ${appointment.starts_at.slice(0, 5)} a ${appointment.ends_at.slice(0, 5)} cambió a ${statusLabels[status]}.`,
        p_metadata: {
          appointment_id: id,
          status,
        },
        p_triggered_by: profile.id,
      });
    }
  }

  revalidatePath("/citas");
  revalidatePath("/dashboard");
  citasExito(statusChangeSuccess[status]);
}

async function createAvailability(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();

  if (!hasPermission(profile.role, "appointments:availability") || profile.role !== "tutor") {
    citasError("Solo el tutor puede publicar horarios.");
  }

  const dayOfWeek = Number(formData.get("day_of_week") ?? -1);
  const startsAt = String(formData.get("starts_at") ?? "");
  const endsAt = String(formData.get("ends_at") ?? "");
  const modalityValue = String(formData.get("modality") ?? "presencial");
  const modality = isAppointmentModality(modalityValue) ? modalityValue : "presencial";
  const location = String(formData.get("location") ?? "").trim();
  const availabilityLocation = getAvailabilityLocation(modality, location);

  if (dayOfWeek < 0 || dayOfWeek > 6 || !startsAt || !endsAt) {
    citasError("Elige el día y las horas de inicio y fin.");
  }
  if (toMinutes(startsAt) >= toMinutes(endsAt)) {
    citasError("La hora de inicio debe ser antes de la hora de fin.");
  }
  if (!availabilityLocation) {
    citasError(
      modality === "presencial"
        ? "Indica el lugar de la sesión (al menos 3 caracteres)."
        : "Pega el enlace de la sesión virtual; debe empezar con http:// o https://.",
    );
  }

  const { error: availabilityError } = await supabase.from("tutor_availability").insert({
    tutor_id: profile.id,
    day_of_week: dayOfWeek,
    starts_at: startsAt,
    ends_at: endsAt,
    modality,
    location: availabilityLocation,
  });

  if (availabilityError) {
    console.error("createAvailability", availabilityError);
    citasError("No pudimos publicar el horario. Revisa que no se empalme con otro e intenta de nuevo.");
  }

  revalidatePath("/citas");
  citasExito("Horario publicado. Tus alumnos ya pueden solicitarlo.");
}

async function deactivateAvailability(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const id = String(formData.get("id") ?? "");

  if (!id) {
    citasError("No encontramos el horario.");
  }

  const { data: slot } = await supabase
    .from("tutor_availability")
    .select("tutor_id")
    .eq("id", id)
    .maybeSingle();

  if (!slot) {
    citasError("No encontramos el horario o ya fue retirado.");
  }

  const canDeactivate =
    slot.tutor_id === profile.id || hasPermission(profile.role, "appointments:oversight");

  if (!canDeactivate) {
    citasError("Solo el tutor dueño del horario puede retirarlo.");
  }

  const { error } = await supabase.from("tutor_availability").update({ active: false }).eq("id", id);
  if (error) {
    console.error("deactivateAvailability", error);
    citasError("No pudimos retirar el horario. Intenta de nuevo.");
  }
  revalidatePath("/citas");
  citasExito("Horario retirado. Ya no aparece para tus alumnos.");
}

async function createSessionNote(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();
  const appointmentId = String(formData.get("appointment_id") ?? "");
  const observations = String(formData.get("observations") ?? "").trim();
  const agreements = String(formData.get("agreements") ?? "").trim();
  const recommendations = String(formData.get("recommendations") ?? "").trim();

  if (!appointmentId) {
    citasError("No encontramos la cita.");
  }
  if (!observations) {
    citasError("Escribe las observaciones de la sesión antes de guardar.");
  }

  const { data: appointment } = await supabase
    .from("appointments")
    .select("student_id, tutor_id")
    .eq("id", appointmentId)
    .maybeSingle();

  const canWriteNote =
    appointment &&
    (
      hasPermission(profile.role, "appointments:oversight") ||
      (hasPermission(profile.role, "appointments:session_note") && appointment.tutor_id === profile.id)
    );

  if (!canWriteNote) {
    citasError("Solo el tutor de la cita puede registrar su seguimiento.");
  }

  const { error } = await supabase.from("tutoring_session_notes").insert({
    appointment_id: appointmentId,
    author_id: profile.id,
    observations,
    agreements: agreements || null,
    recommendations: recommendations || null,
  });

  if (error) {
    console.error("createSessionNote", error);
    citasError("No pudimos guardar el seguimiento. Intenta de nuevo.");
  }

  {
    await supabase.from("appointment_audit_events").insert({
      appointment_id: appointmentId,
      actor_id: profile.id,
      event_type: "note_added",
      note: "Seguimiento de tutoría registrado.",
    });
    if (appointment) {
      const targetUserId = profile.id === appointment.student_id ? appointment.tutor_id : appointment.student_id;
      await supabase.rpc("emit_notification", {
        p_user_id: targetUserId,
        p_event_type: "appointment.note_added",
        p_title: "Seguimiento de tutoría registrado",
        p_body: "Se agregó seguimiento a una cita de tutoría.",
        p_metadata: {
          appointment_id: appointmentId,
        },
        p_triggered_by: profile.id,
      });
    }
  }

  revalidatePath("/citas");
  citasExito("Seguimiento de la sesión guardado.");
}

async function recordAttendance(formData: FormData) {
  "use server";

  const profile = await requireProfile();
  const supabase = await createSupabaseServerClient();

  const appointmentId = String(formData.get("appointment_id") ?? "");
  const statusValue = String(formData.get("attendance_status") ?? "");
  const notes = String(formData.get("notes") ?? "").trim();

  if (!appointmentId || !isAttendanceStatus(statusValue)) {
    citasError("Elige cómo quedó la asistencia.");
  }

  const { data: appointment } = await supabase
    .from("appointments")
    .select("student_id, tutor_id, status, scheduled_date, starts_at, ends_at")
    .eq("id", appointmentId)
    .maybeSingle();

  if (!appointment) {
    citasError("No encontramos la cita o ya no tienes acceso a ella.");
  }

  const canRecord =
    hasPermission(profile.role, "appointments:oversight") ||
    (hasPermission(profile.role, "appointments:attendance") && appointment.tutor_id === profile.id);

  if (!canRecord) {
    citasError("Solo el tutor de la cita puede registrar la asistencia.");
  }

  const nextAppointmentStatus: AppointmentStatus =
    statusValue === "attended" ? "completada" : statusValue === "no_show" ? "no_asistio" : "cancelada";

  const { data: savedStatus, error } = await supabase.rpc("record_appointment_attendance", {
    p_appointment_id: appointmentId,
    p_status: statusValue,
    p_notes: notes || undefined,
  });

  if (error) {
    console.error("Unable to record appointment attendance", error);
    citasError(
      error.message.includes("confirmed appointment")
        ? "Primero confirma la cita: la asistencia solo se registra en citas confirmadas."
        : "No pudimos registrar la asistencia. Intenta de nuevo.",
    );
  }

  if (savedStatus) {

    await supabase.from("appointment_audit_events").insert({
      appointment_id: appointmentId,
      actor_id: profile.id,
      event_type: "attendance_recorded",
      from_status: appointment.status,
      to_status: nextAppointmentStatus,
      note: `Asistencia registrada: ${attendanceLabels[statusValue]}.${notes ? ` ${notes}` : ""}`,
    });

    const targetUserId = profile.id === appointment.student_id ? appointment.tutor_id : appointment.student_id;
    await supabase.rpc("emit_notification", {
      p_user_id: targetUserId,
      p_event_type: "appointment.attendance_recorded",
      p_title: "Asistencia de tutoría registrada",
      p_body: `La cita del ${appointment.scheduled_date} de ${appointment.starts_at.slice(0, 5)} a ${appointment.ends_at.slice(0, 5)} quedó como: ${attendanceLabels[statusValue]}.`,
      p_metadata: {
        appointment_id: appointmentId,
        attendance_status: statusValue,
      },
      p_triggered_by: profile.id,
    });
  }

  revalidatePath("/citas");
  revalidatePath("/dashboard");
  citasExito(`Asistencia registrada: ${attendanceLabels[statusValue].toLowerCase()}.`);
}

export default async function CitasPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; exito?: string; aviso?: string; vista?: string; pagina?: string }>;
}) {
  const params = await searchParams;
  const profile = await requireProfile();
  if (profile.role === "teacher") redirect("/docente");
  const supabase = await createSupabaseServerClient();
  const canCreateAppointments = profile.role === "student";
  const canManageOwnAvailability = profile.role === "tutor" && hasPermission(profile.role, "appointments:availability");
  const canOverseeAppointments = hasPermission(profile.role, "appointments:oversight");

  const [
    { data: appointmentsData, error: appointmentsError },
    { data: assignmentsData },
    { data: notesData },
    { data: availabilityData },
    { data: auditData },
    { data: attendanceData },
  ] =
    await Promise.all([
      supabase
        .from("appointments")
        .select(`
          id,
          student_id,
          tutor_id,
          scheduled_date,
          starts_at,
          ends_at,
          modality,
          reason,
          status,
          location,
          meeting_url,
          created_at,
          updated_at,
          student:profiles!appointments_student_id_fkey(full_name,email),
          tutor:profiles!appointments_tutor_id_fkey(full_name,email)
        `)
        .order("scheduled_date", { ascending: true })
        .order("starts_at", { ascending: true }),
      supabase
        .from("tutorship_assignments")
        .select("tutor_id, student_id, tutor:profiles!tutorship_assignments_tutor_id_fkey(full_name,email)")
        .eq("student_id", profile.id)
        .eq("status", "active"),
      supabase
        .from("tutoring_session_notes")
        .select(`
          id,
          appointment_id,
          author_id,
          observations,
          agreements,
          recommendations,
          created_at,
          author:profiles!tutoring_session_notes_author_id_fkey(full_name,email)
        `)
        .order("created_at", { ascending: false }),
      supabase
        .from("tutor_availability")
        .select(`
          id,
          tutor_id,
          day_of_week,
          starts_at,
          ends_at,
          modality,
          location,
          active,
          created_at,
          updated_at,
          tutor:profiles!tutor_availability_tutor_id_fkey(full_name,email)
        `)
        .eq("active", true)
        .order("day_of_week", { ascending: true })
        .order("starts_at", { ascending: true }),
      supabase
        .from("appointment_audit_events")
        .select(`
          id,
          appointment_id,
          actor_id,
          event_type,
          from_status,
          to_status,
          note,
          created_at,
          actor:profiles!appointment_audit_events_actor_id_fkey(full_name,email)
        `)
        .order("created_at", { ascending: false }),
      supabase
        .from("appointment_attendance")
        .select(`
          id,
          appointment_id,
          status,
          recorded_by,
          notes,
          recorded_at,
          updated_at,
          recorder:profiles!appointment_attendance_recorded_by_fkey(full_name,email)
        `)
        .order("recorded_at", { ascending: false }),
    ]);

  const appointments = (appointmentsData ?? []) as unknown as AppointmentRow[];
  const assignments = (assignmentsData ?? []) as unknown as AssignmentRow[];
  const notes = (notesData ?? []) as unknown as SessionNoteRow[];
  const availability = (availabilityData ?? []) as unknown as AvailabilityRow[];
  const auditEvents = (auditData ?? []) as unknown as AuditEventRow[];
  const attendance = (attendanceData ?? []) as unknown as AttendanceRow[];
  const { data: privateBusySlotData } = profile.role === "student"
    ? await supabase.rpc("get_assigned_tutor_busy_dates" as "get_teacher_directory", { p_days_ahead: 93 } as never)
    : { data: [] };
  const privateBusySlots = (privateBusySlotData ?? []) as unknown as Array<{ tutor_id: string; scheduled_date: string; starts_at: string; ends_at: string }>;
  const notesByAppointment = new Map(notes.map((note) => [note.appointment_id, note]));
  const attendanceByAppointment = new Map(attendance.map((item) => [item.appointment_id, item]));
  const auditByAppointment = auditEvents.reduce<Map<string, AuditEventRow[]>>((acc, event) => {
    const current = acc.get(event.appointment_id) ?? [];
    current.push(event);
    acc.set(event.appointment_id, current);
    return acc;
  }, new Map());
  // Panorama sobre las citas y asistencias que RLS deja ver a este usuario.
  const attendanceSlices = [
    { label: attendanceLabels.attended, value: attendance.filter((item) => item.status === "attended").length, color: "var(--tertiary)" },
    { label: attendanceLabels.no_show, value: attendance.filter((item) => item.status === "no_show").length, color: "var(--error)" },
    { label: attendanceLabels.excused_absence, value: attendance.filter((item) => item.status === "excused_absence").length, color: "var(--chart-amber)" },
  ];
  const statusSegments = [
    { label: statusLabels.confirmada, value: appointments.filter((item) => item.status === "confirmada").length, color: "var(--primary)" },
    { label: statusLabels.pendiente, value: appointments.filter((item) => item.status === "pendiente").length, color: "var(--chart-amber)" },
    { label: statusLabels.completada, value: appointments.filter((item) => item.status === "completada").length, color: "var(--tertiary)" },
    { label: statusLabels.no_asistio, value: appointments.filter((item) => item.status === "no_asistio").length, color: "var(--error)" },
    { label: statusLabels.cancelada, value: appointments.filter((item) => item.status === "cancelada").length, color: "var(--secondary)" },
  ];
  const weekdayNames = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
  const weekdayDemand = [1, 2, 3, 4, 5, 6, 0].map((day) => ({
    label: weekdayNames[day],
    bloques: availability.filter((slot) => slot.day_of_week === day).length,
    citas: appointments.filter((item) => item.status !== "cancelada" && getDayOfWeek(item.scheduled_date) === day).length,
  }));

  const today = new Date().toISOString().slice(0, 10);
  const view = params.vista === "historial" ? "historial" : "activas";
  const activeAppointments = appointments.filter((item) => ACTIVE_STATUSES.includes(item.status));
  const pastAppointments = appointments
    .filter((item) => !ACTIVE_STATUSES.includes(item.status))
    .sort((a, b) => `${b.scheduled_date}${b.starts_at}`.localeCompare(`${a.scheduled_date}${a.starts_at}`));
  const viewAppointments = view === "historial" ? pastAppointments : activeAppointments;
  const totalPages = Math.max(1, Math.ceil(viewAppointments.length / APPOINTMENT_PAGE_SIZE));
  const requestedPage = Math.max(1, Number.parseInt(params.pagina ?? "1", 10) || 1);
  if (viewAppointments.length > 0 && requestedPage > totalPages) {
    redirect(`/citas?${new URLSearchParams({ ...(view === "historial" ? { vista: "historial" } : {}), pagina: String(totalPages) }).toString()}#citas-registradas`);
  }
  const currentPage = Math.min(requestedPage, totalPages);
  const pageStart = (currentPage - 1) * APPOINTMENT_PAGE_SIZE;
  const visibleAppointments = viewAppointments.slice(pageStart, pageStart + APPOINTMENT_PAGE_SIZE);
  const listHref = (nextView: string, page = 1) => {
    const query = new URLSearchParams();
    if (nextView === "historial") query.set("vista", "historial");
    if (page > 1) query.set("pagina", String(page));
    const text = query.toString();
    return `/citas${text ? `?${text}` : ""}#citas-registradas`;
  };
  const viewTabs = [
    { key: "activas", label: profile.role === "student" ? "Próximas y por confirmar" : "Por atender", count: activeAppointments.length },
    { key: "historial", label: "Historial", count: pastAppointments.length },
  ];
  const ownAvailabilityCount = availability.filter((slot) => slot.tutor_id === profile.id).length;
  const personName = (person: ProfileSummary | null, fallback: string) => person?.full_name ?? person?.email ?? fallback;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <header>
        <p className="text-xs font-semibold uppercase tracking-wider text-primary">Acompañamiento tutorial</p>
        <h1 className="mt-2 text-2xl md:text-3xl font-headline font-bold text-on-surface">
          Agenda de Citas
        </h1>
        <p className="mt-2 text-sm text-on-surface-variant">
          Solicita una tutoría en los horarios que publicó tu tutor y sigue el estado de cada cita.
        </p>
      </header>

      <ActionFeedback exito={params.exito} error={params.error} aviso={params.aviso} />

      {appointmentsError ? (
        <div className="rounded-lg border border-error/40 bg-error-container/20 p-4 text-sm text-on-error-container">
          No se pudo consultar `appointments`. Ejecuta la migracion de citas antes de usar este modulo. Detalle: {appointmentsError.message}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_1.6fr]">
        <div className="space-y-6">
        {canManageOwnAvailability ? (
          <details open={ownAvailabilityCount === 0} className="group rounded-lg border border-outline-variant bg-surface-container p-5">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-semibold text-on-surface">
              <span>Publicar horario de tutoría</span>
              <span className="text-xs font-normal text-on-surface-variant">{ownAvailabilityCount} bloques activos</span>
            </summary>
          <form action={createAvailability}>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-on-surface-variant">
                Día
                <select name="day_of_week" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">
                  {dayLabels.map((label, index) => (
                    <option key={label} value={index}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-medium text-on-surface-variant">
                Inicio
                <input name="starts_at" type="time" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
              </label>
              <label className="block text-xs font-medium text-on-surface-variant">
                Fin
                <input name="ends_at" type="time" required className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
              </label>
              <div className="sm:col-span-2">
                <ModalityDetailsFields mode="availability" />
              </div>
            </div>
            <SubmitButton className="mt-4 w-full rounded bg-primary-container px-4 py-2 text-sm font-semibold text-on-primary-container hover:bg-primary disabled:opacity-60" pendingLabel="Guardando...">
              Guardar disponibilidad
            </SubmitButton>
          </form>
          </details>
        ) : null}

        {canCreateAppointments ? (
        <form id="nueva-cita" action={createAppointment} className="scroll-mt-20 rounded-lg border border-outline-variant bg-surface-container p-5">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Nueva cita</h2>

          {assignments.length === 0 ? (
            <p className="mt-4 rounded border border-outline-variant bg-surface p-3 text-sm text-on-surface-variant">
              Aún no tienes un tutor asignado. Únete a tu equipo tutorial para poder agendar.
            </p>
          ) : null}

          <div className="mt-4 space-y-3">
            <AppointmentSlotPicker
              tutors={assignments.map((item) => ({ id: item.tutor_id, label: item.tutor?.full_name ?? item.tutor?.email ?? `Tutor ${item.tutor_id.slice(0, 8)}` }))}
              availability={availability.map((slot) => ({ tutorId: slot.tutor_id, dayOfWeek: slot.day_of_week, startsAt: slot.starts_at, endsAt: slot.ends_at, modality: slot.modality === "virtual" ? "virtual" : "presencial", location: slot.location }))}
              busySlots={privateBusySlots.map((item) => ({ tutorId: item.tutor_id, date: item.scheduled_date, startsAt: item.starts_at, endsAt: item.ends_at }))}
            />

            <label className="block text-xs font-medium text-on-surface-variant">
              Motivo
              <textarea name="reason" required minLength={10} rows={4} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
            </label>
          </div>
          <SubmitButton
            disabled={assignments.length === 0}
            pendingLabel="Solicitando..."
            className="mt-4 w-full rounded bg-primary-container px-4 py-2 text-sm font-semibold text-on-primary-container hover:bg-primary disabled:opacity-50"
          >
            Solicitar cita
          </SubmitButton>
        </form>
        ) : profile.role === "tutor" ? null : (
          <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
            <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Rol en agenda</h2>
            <p className="mt-3 text-sm text-on-surface-variant">
              El administrador conserva visibilidad operativa y auditoría de la agenda.
            </p>
          </section>
        )}
        </div>

        <section id="citas-registradas" className="min-w-0 scroll-mt-20 rounded-lg border border-outline-variant bg-surface-container p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase text-on-surface-variant">
              {profile.role === "student" ? "Mis citas" : "Agenda de citas"}
            </h2>
            <span className="text-xs text-on-surface-variant">
              {viewAppointments.length === 0
                ? "Sin citas"
                : `${pageStart + 1}-${pageStart + visibleAppointments.length} de ${viewAppointments.length}`}
            </span>
          </div>

          <nav aria-label="Vistas de la agenda" className="mt-3 flex flex-wrap gap-2">
            {viewTabs.map((tab) => (
              <a
                key={tab.key}
                href={listHref(tab.key)}
                aria-current={view === tab.key ? "page" : undefined}
                className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-xs font-semibold ${
                  view === tab.key
                    ? "border-primary bg-primary/10 text-primary"
                    : "border-outline-variant text-on-surface-variant hover:border-primary hover:text-primary"
                }`}
              >
                {tab.label}
                <span className="rounded-full bg-surface px-2 py-0.5 text-xs">{tab.count}</span>
              </a>
            ))}
          </nav>

          <div className="mt-4 space-y-3">
            {viewAppointments.length === 0 && !appointmentsError ? (
              <p className="rounded border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant">
                {view === "historial"
                  ? "Aún no hay citas completadas o canceladas."
                  : profile.role === "student"
                    ? "No tienes citas próximas. Pide una tutoría desde el formulario."
                    : "No hay citas por atender."}
              </p>
            ) : null}

            {visibleAppointments.map((item) => {
              const sessionNote = notesByAppointment.get(item.id);
              const attendanceRecord = attendanceByAppointment.get(item.id);
              const itemAudit = auditByAppointment.get(item.id) ?? [];
              const isStaffForItem = canOverseeAppointments || item.tutor_id === profile.id;
              const isParticipant = isStaffForItem || item.student_id === profile.id;
              const isPastDue = ACTIVE_STATUSES.includes(item.status) && item.scheduled_date < today;
              const counterpart = profile.role === "student"
                ? `Tutor: ${personName(item.tutor, `Tutor ${item.tutor_id.slice(0, 8)}`)}`
                : profile.id === item.tutor_id
                  ? `Alumno: ${personName(item.student, `Estudiante ${item.student_id.slice(0, 8)}`)}`
                  : `${personName(item.tutor, "Tutor")} con ${personName(item.student, "estudiante")}`;
              return (
                <article key={item.id} className="min-w-0 rounded border border-outline-variant bg-surface p-4">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    <span className={`rounded-full border px-2 py-0.5 uppercase ${statusChipClass[item.status]}`}>
                      {statusLabels[item.status]}
                    </span>
                    {isPastDue ? (
                      <span className="rounded-full border border-error px-2 py-0.5 uppercase text-error">Fecha pasada</span>
                    ) : null}
                    <span className="rounded-full border border-outline-variant px-2 py-0.5 text-on-surface-variant">
                      {item.modality === "virtual" ? "Virtual" : "Presencial"}
                    </span>
                  </div>
                  <h3 className="mt-2 text-sm font-semibold text-on-surface">
                    {item.scheduled_date} · {item.starts_at.slice(0, 5)}-{item.ends_at.slice(0, 5)}
                  </h3>
                  <p className="mt-1 text-xs text-on-surface-variant [overflow-wrap:anywhere]">{counterpart}</p>
                  <p className="mt-2 line-clamp-3 text-sm text-on-surface-variant [overflow-wrap:anywhere]">{item.reason}</p>
                  {item.location || item.meeting_url ? (
                    <p className="mt-1 text-xs text-on-surface-variant [overflow-wrap:anywhere]">
                      {item.location ?? ""}
                      {item.location && item.meeting_url ? " · " : ""}
                      {item.meeting_url && isHttpUrl(item.meeting_url) ? (
                        <a href={item.meeting_url} target="_blank" rel="noreferrer" className="text-primary underline">Enlace de la reunión</a>
                      ) : (item.meeting_url ?? "")}
                    </p>
                  ) : null}

                  {isParticipant && ACTIVE_STATUSES.includes(item.status) ? (
                    <form action={updateAppointmentStatus} className="mt-3 flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={item.id} />
                      {isStaffForItem && item.status === "pendiente" ? (
                        <SubmitButton name="status" value="confirmada" className="min-h-11 rounded bg-primary-container px-4 text-xs font-semibold text-on-primary-container disabled:opacity-60" pendingLabel="Confirmando...">
                          Confirmar
                        </SubmitButton>
                      ) : null}
                      {isStaffForItem && item.status === "confirmada" ? (
                        <SubmitButton name="status" value="completada" className="min-h-11 rounded border border-primary px-4 text-xs font-semibold text-primary disabled:opacity-60" pendingLabel="Guardando...">
                          Marcar completada
                        </SubmitButton>
                      ) : null}
                      <SubmitButton name="status" value="cancelada" className="min-h-11 rounded border border-error px-4 text-xs font-semibold text-error disabled:opacity-60" pendingLabel="Cancelando...">
                        Cancelar cita
                      </SubmitButton>
                    </form>
                  ) : null}

                  {!attendanceRecord && isStaffForItem && item.status === "confirmada" ? (
                    <details className="mt-3 rounded border border-outline-variant bg-surface-container px-3">
                      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-on-surface">
                        Registrar asistencia
                      </summary>
                      <form action={recordAttendance} className="pb-3">
                        <input type="hidden" name="appointment_id" value={item.id} />
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr]">
                          <label className="block text-xs font-medium text-on-surface-variant">
                            Asistencia
                            <select name="attendance_status" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface">
                              <option value="attended">Asistió</option>
                              <option value="no_show">No asistió</option>
                              <option value="excused_absence">Ausencia justificada</option>
                            </select>
                          </label>
                          <label className="block text-xs font-medium text-on-surface-variant">
                            Nota (opcional)
                            <input name="notes" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
                          </label>
                        </div>
                        <SubmitButton className="mt-3 min-h-11 rounded bg-primary-container px-4 text-xs font-semibold text-on-primary-container disabled:opacity-60" pendingLabel="Guardando...">
                          Guardar asistencia
                        </SubmitButton>
                      </form>
                    </details>
                  ) : null}

                  {!sessionNote && isStaffForItem && item.status === "completada" ? (
                    <details className="mt-3 rounded border border-outline-variant bg-surface-container px-3">
                      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-on-surface">
                        Registrar seguimiento de la sesión
                      </summary>
                      <form action={createSessionNote} className="space-y-2 pb-3">
                        <input type="hidden" name="appointment_id" value={item.id} />
                        <label className="block text-xs font-medium text-on-surface-variant">
                          Observaciones
                          <textarea name="observations" required rows={3} className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
                        </label>
                        <label className="block text-xs font-medium text-on-surface-variant">
                          Acuerdos (opcional)
                          <input name="agreements" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
                        </label>
                        <label className="block text-xs font-medium text-on-surface-variant">
                          Recomendaciones (opcional)
                          <input name="recommendations" className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface" />
                        </label>
                        <SubmitButton className="min-h-11 rounded bg-primary-container px-4 text-xs font-semibold text-on-primary-container disabled:opacity-60" pendingLabel="Guardando...">
                          Guardar seguimiento
                        </SubmitButton>
                      </form>
                    </details>
                  ) : null}

                  {attendanceRecord || sessionNote || itemAudit.length > 0 ? (
                    <details className="mt-3 rounded border border-outline-variant bg-surface-container px-3">
                      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-semibold text-on-surface">
                        Detalle e historial ({itemAudit.length})
                      </summary>
                      <div className="space-y-3 pb-3">
                        {attendanceRecord ? (
                          <div>
                            <p className="text-xs font-semibold uppercase text-on-surface-variant">Asistencia</p>
                            <p className="mt-1 text-sm font-semibold text-on-surface">{attendanceLabels[attendanceRecord.status]}</p>
                            {attendanceRecord.notes ? <p className="mt-1 text-xs text-on-surface-variant">{attendanceRecord.notes}</p> : null}
                            <p className="mt-1 text-xs text-on-surface-variant">
                              Registró: {personName(attendanceRecord.recorder, "Personal del equipo")}
                              {attendanceRecord.recorded_at ? ` · ${new Date(attendanceRecord.recorded_at).toLocaleString("es-MX")}` : ""}
                            </p>
                          </div>
                        ) : null}
                        {sessionNote ? (
                          <div>
                            <p className="text-xs font-semibold uppercase text-on-surface-variant">Seguimiento</p>
                            <p className="mt-1 text-sm text-on-surface-variant [overflow-wrap:anywhere]">{sessionNote.observations}</p>
                            {sessionNote.agreements ? <p className="mt-1 text-xs text-on-surface-variant">Acuerdos: {sessionNote.agreements}</p> : null}
                            {sessionNote.recommendations ? <p className="mt-1 text-xs text-on-surface-variant">Recomendaciones: {sessionNote.recommendations}</p> : null}
                            <p className="mt-1 text-xs text-on-surface-variant">Capturó: {personName(sessionNote.author, "Personal del equipo")}</p>
                          </div>
                        ) : null}
                        {itemAudit.length > 0 ? (
                          <ol className="space-y-2">
                            {itemAudit.map((event) => (
                              <li key={event.id} className="border-t border-outline-variant pt-2 first:border-t-0 first:pt-0">
                                <p className="text-xs text-on-surface">
                                  {auditEventLabels[event.event_type] ?? "Movimiento"}
                                  {event.from_status && event.to_status ? `: ${statusLabels[event.from_status]} → ${statusLabels[event.to_status]}` : ""}
                                </p>
                                {event.note ? <p className="mt-1 text-xs text-on-surface-variant [overflow-wrap:anywhere]">{event.note}</p> : null}
                                <p className="mt-1 text-xs text-on-surface-variant">
                                  {personName(event.actor, "Sistema")}
                                  {event.created_at ? ` · ${new Date(event.created_at).toLocaleString("es-MX")}` : ""}
                                </p>
                              </li>
                            ))}
                          </ol>
                        ) : null}
                      </div>
                    </details>
                  ) : null}
                </article>
              );
            })}
          </div>

          {totalPages > 1 ? (
            <nav aria-label="Páginas de citas" className="mt-4 flex items-center justify-between gap-2">
              {currentPage > 1 ? (
                <a href={listHref(view, currentPage - 1)} className="inline-flex min-h-11 items-center rounded border border-outline-variant px-4 text-xs font-semibold text-on-surface hover:border-primary">
                  Anteriores
                </a>
              ) : <span />}
              <span className="text-xs text-on-surface-variant">Página {currentPage} de {totalPages}</span>
              {currentPage < totalPages ? (
                <a href={listHref(view, currentPage + 1)} className="inline-flex min-h-11 items-center rounded border border-outline-variant px-4 text-xs font-semibold text-on-surface hover:border-primary">
                  Siguientes
                </a>
              ) : <span />}
            </nav>
          ) : null}
        </section>
      </div>

      <section className="rounded-lg border border-outline-variant bg-surface-container p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold uppercase text-on-surface-variant">Disponibilidad visible</h2>
          <span className="text-xs text-on-surface-variant">{availability.length} bloques activos</span>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {availability.length === 0 ? (
            <p className="rounded border border-outline-variant bg-surface p-4 text-sm text-on-surface-variant md:col-span-2 xl:col-span-3">
              No hay bloques de disponibilidad activos visibles. Un tutor debe registrar disponibilidad antes de recibir citas.
            </p>
          ) : null}
          {availability.map((slot) => (
            <article key={slot.id} className="rounded border border-outline-variant bg-surface p-4">
              <p className="text-sm font-semibold text-on-surface">
                {slot.tutor?.full_name ?? slot.tutor?.email ?? `Tutor ${slot.tutor_id.slice(0, 8)}`}
              </p>
              <p className="mt-1 text-xs text-on-surface-variant">
                {dayLabels[slot.day_of_week]} | {slot.starts_at.slice(0, 5)}-{slot.ends_at.slice(0, 5)} | {slot.modality}
              </p>
              {slot.location ? <p className="mt-1 text-xs text-on-surface-variant">{slot.location}</p> : null}
              {slot.tutor_id === profile.id || canOverseeAppointments ? (
                <form action={deactivateAvailability} className="mt-3">
                  <input type="hidden" name="id" value={slot.id} />
                  <SubmitButton className="rounded border border-error px-3 py-2 text-xs font-semibold text-error disabled:opacity-60" pendingLabel="Desactivando...">
                    Desactivar
                  </SubmitButton>
                </form>
              ) : null}
            </article>
          ))}
        </div>
      </section>

      {/* A5 (auditoria UX 2026-12-06): las graficas iban antes de "Nueva cita" y
          de la agenda; ahora van despues del trabajo. */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Asistencia</p>
          <h2 className="text-sm font-bold text-on-surface">Tutorías registradas</h2>
          <div className="mt-4">
            <DonutChart slices={attendanceSlices} centerLabel="registros" size={130} emptyLabel="Aún no hay asistencias registradas." />
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Estado</p>
          <h2 className="text-sm font-bold text-on-surface">Citas por estado</h2>
          <p className="mt-3 text-3xl font-black text-on-surface">{appointments.length}<span className="ml-1 text-sm font-semibold text-on-surface-variant">citas en total</span></p>
          <StackedBar className="mt-4" segments={statusSegments} emptyLabel="Sin citas registradas." />
        </div>
        <div className="min-w-0 rounded-lg border border-outline-variant bg-surface-container p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Demanda</p>
              <h2 className="text-sm font-bold text-on-surface">Por día de la semana</h2>
            </div>
            <ul className="flex flex-wrap gap-3 text-xs text-on-surface-variant">
              {[["Bloques", "var(--outline)"], ["Citas", "var(--primary)"]].map(([label, color]) => <li key={label} className="flex items-center gap-1.5"><span className="inline-block size-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />{label}</li>)}
            </ul>
          </div>
          <div className="mt-3">
            <SignalTrend
              data={weekdayDemand}
              height={150}
              stacked={false}
              emptyLabel="Sin bloques publicados ni citas agendadas."
              series={[
                { key: "bloques", label: "Bloques disponibles", color: "var(--outline)" },
                { key: "citas", label: "Citas agendadas", color: "var(--primary)" },
              ]}
            />
          </div>
        </div>
      </section>
    </div>
  );
}
