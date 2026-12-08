import { describe, expect, it } from "vitest";

import { JUSTIFICATION_MAX_DAYS, JUSTIFICATION_WINDOW_DAYS } from "../justifications/rules";

import { CONTACT_FALLBACK, PLATFORM_RULES, rankKnowledge, stripUngroundedContacts } from "./grounding";

// Fragmentos reales de las preguntas frecuentes publicadas.
const reference = [
  "El Departamento de Becas publica el correo becas@utcj.edu.mx, Edificio F y telefono 656 649 0600 ext. 3926.",
  "El acceso a SISE apunta al portal de alumnos: https://alumnos.utcj.edu.mx.",
  "Servicios Escolares indica contactar a escolares@utcj.edu.mx.",
].join("\n");

describe("C4 - Lumi no da contactos que no estan en su conocimiento", () => {
  it("retira el telefono inventado de la auditoria", () => {
    const answer = [
      "Puedes hacer lo siguiente:",
      "- Escribe a tu tutor desde SyncUT.",
      "- Llama a Servicios Escolares al (614) 123-4567.",
    ].join("\n");
    const { content, removed } = stripUngroundedContacts(answer, reference);
    expect(removed).toEqual(["614) 123-4567"]);
    expect(content).not.toContain("123-4567");
    expect(content).toContain("Escribe a tu tutor desde SyncUT.");
    expect(content).toContain(CONTACT_FALLBACK);
  });

  it("retira correos y dominios que no aparecen en el material", () => {
    const answer = "Escribe a tutorias@utcj.edu.mx o entra a https://sise.utcj.mx/login.";
    const { content, removed } = stripUngroundedContacts(answer, reference);
    expect(removed).toEqual(["tutorias@utcj.edu.mx", "https://sise.utcj.mx/login."]);
    // Era la unica linea: no queda respuesta y Lumi usa su respaldo (FAQ o tutor).
    expect(content).toBe("");
  });

  it("conserva los contactos publicados, aunque cambie el formato", () => {
    const answer = [
      "Becas: becas@utcj.edu.mx, tel. 656-649-0600 ext. 3926.",
      "Escolares: escolares@utcj.edu.mx",
      "Portal: [alumnos](https://alumnos.utcj.edu.mx/menu)",
    ].join("\n");
    expect(stripUngroundedContacts(answer, reference)).toEqual({ content: answer, removed: [] });
  });

  it("no confunde fechas ni ciclos con telefonos", () => {
    const answer = "El ciclo 2025-2026 inicia el 2026-01-08; registra tu falta antes del 12/01.";
    expect(stripUngroundedContacts(answer, reference).removed).toEqual([]);
  });

  it("si toda la respuesta era un contacto inventado, no responde con ella", () => {
    const { content } = stripUngroundedContacts("Llama al 614 555 0101.", reference);
    expect(content).toBe("");
  });
});

describe("C4 - Lumi recibe el conocimiento relacionado con la pregunta", () => {
  const entries = Array.from({ length: 40 }, (_, index) => ({
    category: "becas",
    question: `Requisito de beca ${index}`,
    answer: "Consulta la convocatoria vigente.",
    keywords: ["beca"],
  }));
  const deadline = {
    category: "Justificaciones",
    question: "¿Cuántos días tengo para justificar una falta?",
    answer: "Hasta 3 días antes o después.",
    keywords: ["dias para justificar", "plazo para justificar"],
  };

  it("pone primero la entrada relevante aunque la base la devuelva al final", () => {
    const ranked = rankKnowledge("¿Cuántos días tengo para justificar mi falta?", [...entries, deadline]);
    expect(ranked[0]).toBe(deadline);
    expect(ranked).toHaveLength(20);
  });

  it("las reglas de la plataforma salen de las mismas constantes que el formulario", () => {
    const rules = PLATFORM_RULES.join(" ");
    expect(rules).toContain(`desde ${JUSTIFICATION_WINDOW_DAYS} días antes`);
    expect(rules).toContain(`máximo ${JUSTIFICATION_MAX_DAYS} días naturales`);
  });
});
