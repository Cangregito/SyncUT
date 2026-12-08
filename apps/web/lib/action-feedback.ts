import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

export type FeedbackKind = "exito" | "error";

/**
 * Termina una server action mostrando su resultado (A7, auditoria UX 2026-12-06).
 *
 * Antes varias acciones terminaban con `return` o solo con `revalidatePath`, y
 * nadie sabia si algo se habia guardado. Esta funcion vuelve a la misma vista
 * conservando sus filtros (los lee del Referer si es la misma ruta) y agrega
 * `?exito=` o `?error=`, que <ActionFeedback> muestra como aviso flotante.
 *
 * Lanza el redirect de Next: no la llames dentro de try/catch.
 */
export async function finishAction(
  basePath: string,
  kind: FeedbackKind,
  message: string,
): Promise<never> {
  const params = new URLSearchParams();
  const referer = (await headers()).get("referer");

  if (referer) {
    try {
      const previous = new URL(referer);
      if (previous.pathname === basePath) {
        previous.searchParams.forEach((value, key) => {
          if (key !== "exito" && key !== "error" && key !== "aviso") params.append(key, value);
        });
      }
    } catch {
      // Referer invalido: se vuelve a la vista sin filtros.
    }
  }

  redirect(feedbackUrl(basePath, kind, message, params));
}

/**
 * Version sincrona para vistas sin filtros: `redirect(feedbackUrl(...))` deja
 * a TypeScript ver que la accion termina ahi (tipo `never`).
 */
export function feedbackUrl(
  basePath: string,
  kind: FeedbackKind,
  message: string,
  keep: URLSearchParams = new URLSearchParams(),
): string {
  const params = new URLSearchParams(keep);
  params.set(kind, message);
  // Distingue dos avisos iguales seguidos para que el segundo tambien se vea.
  params.set("aviso", Date.now().toString(36));
  return `${basePath}?${params.toString()}`;
}
