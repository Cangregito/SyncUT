"use client";

import { useEffect, useState } from "react";

type ActionFeedbackProps = {
  exito?: string;
  error?: string;
  /** Valor de `?aviso=`: cambia en cada accion aunque el mensaje se repita. */
  aviso?: string;
};

const SUCCESS_TIMEOUT_MS = 8000;
const SCROLL_KEY = "syncut:action-scroll";

/**
 * Aviso flotante con el resultado de una server action (A7, auditoria UX
 * 2026-12-06). Va fijo abajo para verse aunque la accion se haya hecho muy
 * abajo de la pagina. Quita los parametros de la URL para que recargar o
 * compartir el enlace no repita el aviso.
 */
export function ActionFeedback({ exito, error, aviso }: ActionFeedbackProps) {
  const message = error ?? exito;
  const isError = Boolean(error);
  const [hiddenFor, setHiddenFor] = useState<string | null>(null);
  const instance = `${aviso ?? ""}|${message ?? ""}`;
  const visible = Boolean(message) && hiddenFor !== instance;

  // El redirect de la server action lleva al inicio de la página; quien
  // actuaba en la tarjeta 40 perdía su lugar. Se guarda la posición al enviar
  // cualquier formulario y se restaura cuando llega el aviso.
  useEffect(() => {
    const remember = () =>
      window.sessionStorage.setItem(
        SCROLL_KEY,
        JSON.stringify({ path: window.location.pathname, y: window.scrollY }),
      );
    document.addEventListener("submit", remember, true);
    return () => document.removeEventListener("submit", remember, true);
  }, []);

  useEffect(() => {
    if (!message) return;
    const saved = window.sessionStorage.getItem(SCROLL_KEY);
    window.sessionStorage.removeItem(SCROLL_KEY);
    if (saved) {
      try {
        const { path, y } = JSON.parse(saved) as { path: string; y: number };
        if (path === window.location.pathname && y > 0) {
          window.requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "instant" }));
        }
      } catch {
        // Valor corrupto: se queda arriba.
      }
    }
    const url = new URL(window.location.href);
    if (url.searchParams.has("exito") || url.searchParams.has("error") || url.searchParams.has("aviso")) {
      url.searchParams.delete("exito");
      url.searchParams.delete("error");
      url.searchParams.delete("aviso");
      window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    }
    // Al enviar otro formulario el aviso anterior se retira: si siguiera
    // visible parecería la respuesta a la acción nueva.
    const hide = () => setHiddenFor(instance);
    document.addEventListener("submit", hide, true);
    const timer = isError ? undefined : window.setTimeout(hide, SUCCESS_TIMEOUT_MS);
    return () => {
      document.removeEventListener("submit", hide, true);
      window.clearTimeout(timer);
    };
  }, [instance, isError, message]);

  if (!visible) return null;

  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-center md:left-[17rem]">
      <div
        role={isError ? "alert" : "status"}
        className={`pointer-events-auto flex w-full max-w-lg items-start gap-3 rounded-lg border p-4 text-sm font-semibold shadow-xl ${
          isError
            ? "border-error/40 bg-error-container text-on-error-container"
            : "border-tertiary/40 bg-tertiary-container text-on-tertiary-container"
        }`}
      >
        <span aria-hidden="true" className="material-symbols-outlined text-[20px]">
          {isError ? "error" : "check_circle"}
        </span>
        <p className="min-w-0 flex-1 [overflow-wrap:anywhere]">{message}</p>
        <button
          type="button"
          onClick={() => setHiddenFor(instance)}
          aria-label="Cerrar aviso"
          className="-m-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-black/10"
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[20px]">close</span>
        </button>
      </div>
    </div>
  );
}
