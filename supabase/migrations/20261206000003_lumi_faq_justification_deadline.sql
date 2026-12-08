-- C4 (auditoria UX 2026-12-06): a "¿Cuántos días tengo para justificar una
-- falta?" Lumi respondía "No dispongo de la cifra exacta". Ninguna de las 65
-- preguntas frecuentes trataba el plazo, que la plataforma sí aplica
-- (apps/web/lib/justifications/rules.ts y el CHECK
-- justifications_max_three_calendar_days). Con esta entrada la respuesta
-- existe aun cuando el proveedor de IA no está disponible.
--
-- Si cambian JUSTIFICATION_WINDOW_DAYS o JUSTIFICATION_MAX_DAYS, actualiza
-- también este texto con una migración nueva.

INSERT INTO public.chatbot_faq_entries (category, question, answer, keywords, priority, status, source)
SELECT
  'Justificaciones',
  '¿Cuántos días tengo para justificar una falta?',
  'En SyncUT puedes registrar una justificación con fechas desde 3 días antes hasta 3 días después de hoy. '
    || 'Cada solicitud cubre como máximo 3 días naturales; si faltaste más días, crea otra solicitud para los restantes. '
    || 'Adjunta tu evidencia en PDF, JPG o PNG de hasta 10 MB. Si la falta tiene más de 3 días, habla con tu tutor.',
  ARRAY[
    'dias para justificar',
    'dias tengo para justificar',
    'plazo para justificar',
    'plazo de justificacion',
    'fecha limite para justificar',
    'tiempo para justificar',
    'cuanto tiempo tengo para justificar'
  ],
  5,
  'published',
  'Reglas de la plataforma SyncUT'
WHERE NOT EXISTS (
  SELECT 1
  FROM public.chatbot_faq_entries
  WHERE question = '¿Cuántos días tengo para justificar una falta?'
);
