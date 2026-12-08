/**
 * Lo que Lumi puede afirmar (C4, auditoria UX 2026-12-06).
 *
 * Lumi inventó el teléfono "(614) 123-4567" aunque las instrucciones lo
 * prohibían, y no conocía el plazo de las justificaciones porque solo recibía
 * las 30 primeras preguntas frecuentes, en el orden en que la base las
 * devolvía, y ninguna trataba ese plazo. Este módulo:
 *
 * 1. elige las preguntas frecuentes más relacionadas con la pregunta;
 * 2. agrega las reglas que la plataforma aplica en código;
 * 3. quita de la respuesta cualquier correo, teléfono o enlace que no aparezca
 *    en ese material. Es una revisión determinista: no depende de que el
 *    modelo obedezca.
 */

import {
  JUSTIFICATION_EVIDENCE_MAX_MB,
  JUSTIFICATION_EVIDENCE_TYPES,
  JUSTIFICATION_RULES_TEXT,
} from "../justifications/rules";

export type KnowledgeEntry = {
  category: string;
  question: string;
  answer: string;
  keywords?: string[] | null;
};

export const PLATFORM_RULES = [
  `Justificaciones: ${JUSTIFICATION_RULES_TEXT} Se registran en la sección Justificaciones; la evidencia puede ser ${JUSTIFICATION_EVIDENCE_TYPES} de hasta ${JUSTIFICATION_EVIDENCE_MAX_MB} MB. Las revisa el tutor, que puede aprobar, rechazar o pedir más información; si pide información, el alumno responde sobre el mismo folio, sin crear otra solicitud.`,
  "Citas: el alumno solo puede pedir cita en los horarios que su tutor publicó en la sección Citas, y necesita una tutoría activa con ese tutor. El tutor confirma la cita y después registra la asistencia.",
  "Incidencias: el alumno las reporta en la sección Incidencias, dentro de su equipo tutorial, con una descripción de al menos 15 caracteres. La prioridad Alta es solo para riesgo o cuando impide continuar con las clases. El tutor asigna, da seguimiento y resuelve.",
  "Notificaciones: los avisos de cada trámite llegan a la campana de notificaciones de SyncUT.",
] as const;

export const CONTACT_FALLBACK =
  "Para datos de contacto oficiales, revisa las preguntas frecuentes de Lumi o pregunta a tu tutor.";

function normalize(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "");
}

const STOPWORDS = new Set([
  "como", "donde", "cuando", "cual", "cuales", "cuanto", "cuantos", "cuanta", "cuantas", "que", "quien",
  "para", "por", "con", "sin", "una", "uno", "unos", "unas", "los", "las", "del", "mis", "tus", "sus",
  "esta", "este", "esto", "eso", "esa", "hay", "tengo", "puedo", "debo", "hago", "algo", "mas", "muy",
]);

function terms(value: string): Set<string> {
  return new Set(
    normalize(value)
      .split(/[^a-z0-9]+/)
      .filter((word) => word.length >= 3 && !STOPWORDS.has(word)),
  );
}

/** Ordena el conocimiento por parecido con la pregunta y devuelve los primeros. */
export function rankKnowledge<T extends KnowledgeEntry>(question: string, entries: T[], limit = 20): T[] {
  const asked = terms(question);
  const scored = entries.map((entry, index) => {
    const questionTerms = terms(entry.question);
    const keywordTerms = terms((entry.keywords ?? []).join(" "));
    const answerTerms = terms(entry.answer);
    let score = 0;
    for (const word of asked) {
      if (keywordTerms.has(word)) score += 3;
      if (questionTerms.has(word)) score += 2;
      if (answerTerms.has(word)) score += 1;
    }
    return { entry, index, score };
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((item) => item.entry);
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi;
const URL_OR_DOMAIN = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:mx|com|org|net|edu|gob|io|app|click)\b(?:\/[^\s)\]>"']*)?/gi;
const PHONE = /(?:\+?\d[\d\s().-]{5,}\d)/g;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RANGE = /^\d{4}\s*-\s*\d{4}$/;

function hostOf(value: string) {
  return value.toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "");
}

/**
 * Quita las líneas que dan un correo, enlace o teléfono que no está en el
 * material de referencia. Devuelve el texto limpio y lo que se quitó.
 */
export function stripUngroundedContacts(answer: string, reference: string) {
  const refLower = reference.toLowerCase();
  const refDigits = reference.replace(/\D/g, "");
  const refHosts = new Set((reference.match(URL_OR_DOMAIN) ?? []).map(hostOf));
  const removed: string[] = [];

  const isGrounded = (line: string) => {
    const unknown: string[] = [];
    const emails = line.match(EMAIL) ?? [];
    for (const email of emails) {
      if (!refLower.includes(email.toLowerCase())) unknown.push(email);
    }
    const withoutEmails = line.replace(EMAIL, " ");
    for (const link of withoutEmails.match(URL_OR_DOMAIN) ?? []) {
      if (!refHosts.has(hostOf(link))) unknown.push(link);
    }
    for (const phone of withoutEmails.match(PHONE) ?? []) {
      const trimmed = phone.trim();
      const digits = trimmed.replace(/\D/g, "");
      if (digits.length < 7 || ISO_DATE.test(trimmed) || YEAR_RANGE.test(trimmed)) continue;
      if (!refDigits.includes(digits)) unknown.push(trimmed);
    }
    removed.push(...unknown);
    return unknown.length === 0;
  };

  const lines = answer.split("\n");
  const kept = lines.filter(isGrounded);
  if (removed.length === 0) return { content: answer, removed };

  const content = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  return {
    content: content ? `${content}\n\n${CONTACT_FALLBACK}` : "",
    removed,
  };
}
