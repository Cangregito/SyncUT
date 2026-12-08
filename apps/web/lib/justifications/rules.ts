/**
 * Reglas de las justificaciones. Las usan el formulario del alumno y las
 * instrucciones de Lumi (C4, auditoria UX 2026-12-06): si cambian aqui, cambian
 * en los dos lugares. La base aplica el mismo tope con el CHECK
 * `justifications_max_three_calendar_days`.
 */

/** Dias antes y despues de hoy que puede abarcar una solicitud. */
export const JUSTIFICATION_WINDOW_DAYS = 3;

/** Dias naturales que puede cubrir una sola solicitud. */
export const JUSTIFICATION_MAX_DAYS = 3;

export const JUSTIFICATION_EVIDENCE_TYPES = "PDF, JPG o PNG";
export const JUSTIFICATION_EVIDENCE_MAX_MB = 10;

export const JUSTIFICATION_RULES_TEXT =
  `Puedes elegir fechas desde ${JUSTIFICATION_WINDOW_DAYS} días antes hasta ` +
  `${JUSTIFICATION_WINDOW_DAYS} días después de hoy. Cada solicitud cubre como máximo ` +
  `${JUSTIFICATION_MAX_DAYS} días naturales.`;
