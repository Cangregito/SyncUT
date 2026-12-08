import {
  PLATFORM_RULES,
  rankKnowledge,
  stripUngroundedContacts,
  type KnowledgeEntry,
} from "./grounding";

type ChatMessage = { sender_type: string; content: string };

type GroqResponse = {
  choices?: Array<{ message?: { content?: string } }>;
};

export type AiAnswer = { content: string; model: string } | null;
export type AiProviderStatus = {
  configured: boolean;
  ok: boolean;
  model: string;
  error?: string;
};

export async function checkAiProvider(): Promise<AiProviderStatus> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  const model = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b";
  if (!apiKey) return { configured: false, ok: false, model, error: "missing_api_key" };

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: "Responde solamente: OK" }],
        temperature: 0,
        max_completion_tokens: 16,
      }),
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      return { configured: true, ok: false, model, error: body?.error?.message || `groq_http_${response.status}` };
    }
    return { configured: true, ok: true, model };
  } catch (error) {
    return { configured: true, ok: false, model, error: error instanceof Error ? error.message : "groq_unreachable" };
  }
}

export async function generateAiAnswer({
  question,
  history,
  knowledge,
  userName,
}: {
  question: string;
  history: ChatMessage[];
  knowledge: KnowledgeEntry[];
  userName: string;
}): Promise<AiAnswer> {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GROQ_MODEL || "openai/gpt-oss-20b";
  // C4: antes iban las 30 primeras en el orden de la base; ahora, las mas
  // relacionadas con la pregunta, mas las reglas que la plataforma aplica.
  // 12 entradas: el plan gratuito de Groq da 8000 tokens por minuto y cada
  // consulta debe dejar lugar para varias personas a la vez.
  const institutionalContext = rankKnowledge(question, knowledge, 12)
    .map((entry) => `[${entry.category}] ${entry.question}\n${entry.answer}`)
    .join("\n\n");
  const platformRules = PLATFORM_RULES.map((rule) => `- ${rule}`).join("\n");

  const messages = [
    {
      role: "system",
      content: `Eres Lumi, asistente virtual de SyncUT. Ayudas a estudiantes y personal con tutorías, citas, justificaciones, incidencias y uso de la plataforma.
Responde siempre en español claro, amable y breve. Usa listas cuando ayuden.
Usa solo la información de REGLAS DE SYNCUT y CONOCIMIENTO INSTITUCIONAL. Correos, teléfonos, extensiones, enlaces, edificios, nombres de personas y nombres de sistemas solo puedes darlos si aparecen escritos ahí, copiados tal cual, y solo para el área o persona con la que aparecen (un número sin extensión de esa área no es su teléfono). No describas pasos ni funciones de otros sistemas (SISE, correo institucional) que no estén escritos ahí, ni inventes plazos. Si el dato no está, di que no lo tienes y recomienda preguntar al tutor; nunca lo completes ni des un ejemplo.
Si la pregunta implica una decisión humana (aprobar, cambiar una calificación, una excepción), explícalo y recomienda al tutor. No solicites contraseñas, datos médicos ni documentos sensibles.
Usuario: ${userName}.

REGLAS DE SYNCUT (las aplica la plataforma):
${platformRules}

CONOCIMIENTO INSTITUCIONAL:
${institutionalContext || "No hay respuestas institucionales publicadas."}`,
    },
    ...history.slice(-8).map((message) => ({
      role: message.sender_type === "user" ? "user" : "assistant",
      content: message.content,
    })),
    { role: "user", content: question },
  ];

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.2,
        // gpt-oss razona antes de contestar y ese razonamiento cuenta dentro del
        // tope: con 500 y esfuerzo normal habia respuestas cortadas o vacias.
        max_completion_tokens: 900,
        ...(model.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!response.ok) {
      // 429 = limite por minuto del plan; Lumi cae a sus preguntas frecuentes.
      console.warn("Lumi: Groq respondió", response.status);
      return null;
    }
    const data = (await response.json()) as GroqResponse;
    const raw = data.choices?.[0]?.message?.content?.trim();
    if (!raw) return null;
    // Revision determinista: ningun contacto que no este en el material.
    const reference = [platformRules, institutionalContext, question].join("\n");
    const { content, removed } = stripUngroundedContacts(raw, reference);
    if (removed.length > 0) console.warn("Lumi: contactos sin respaldo retirados", removed);
    return content ? { content, model } : null;
  } catch {
    return null;
  }
}
