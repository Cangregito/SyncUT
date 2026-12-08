import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LumiMarkdown } from "./lumi-markdown";

function html(content: string) {
  return renderToStaticMarkup(<LumiMarkdown content={content} />);
}

describe("LumiMarkdown - Lumi se lee con formato y sin marcado crudo", () => {
  it("convierte negritas, cursivas y codigo", () => {
    const out = html("**Revisa tu SISE** y *luego* entra a `Justificaciones`.");
    expect(out).toContain('<strong class="font-semibold">Revisa tu SISE</strong>');
    expect(out).toContain("<em>luego</em>");
    expect(out).toContain(">Justificaciones</code>");
    expect(out).not.toContain("**");
  });

  it("arma listas con viñetas y numeradas", () => {
    const out = html("Pasos:\n1. Entra a SISE\n2. Revisa tu estado\n\n- Lleva credencial\n- Llega temprano");
    expect(out).toMatch(/<ol[^>]*><li>Entra a SISE<\/li><li>Revisa tu estado<\/li><\/ol>/);
    expect(out).toMatch(/<ul[^>]*><li>Lleva credencial<\/li><li>Llega temprano<\/li><\/ul>/);
  });

  it("solo enlaza http(s) y deja fuera el punto final", () => {
    const out = html("Entra a https://alumnos.utcj.edu.mx. O [el calendario](https://www.utcj.edu.mx/calendario-escolar/).");
    expect(out).toContain('href="https://alumnos.utcj.edu.mx"');
    expect(out).toContain('href="https://www.utcj.edu.mx/calendario-escolar/"');
    expect(html("[clic](javascript:alert(1))")).not.toContain("href=");
  });

  it("no interpreta HTML del modelo", () => {
    const out = html('<img src=x onerror="alert(1)"> **hola**');
    expect(out).toContain("&lt;img");
    expect(out).not.toContain("<img");
  });
});
