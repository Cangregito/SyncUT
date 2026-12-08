"use client";

import { useMemo, useState } from "react";

export type DeliveryOption = {
  id: string;
  folio: string;
  title: string;
  studentName: string;
  /** Docentes a los que ya se envio, con su estado. */
  sentTo: Array<{ name: string; received: boolean }>;
};

function normalize(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function optionLabel(item: DeliveryOption) {
  const base = `${item.folio} · ${item.studentName} · ${item.title}`;
  if (!item.sentTo.length) return base;
  const sent = item.sentTo.map((teacher) => `${teacher.name}${teacher.received ? " (recibido)" : " (pendiente)"}`).join(", ");
  return `${base} — enviado a ${sent}`;
}

/**
 * Bajos (auditoria UX 2026-12-06): el selector listaba los 26 justificantes
 * aprobados del equipo sin buscador y sin distinguir los ya enviados. Ahora se
 * filtra por folio, alumno o titulo, y separa "Sin enviar" de "Ya enviados".
 */
export function DeliveryPicker({ options }: { options: DeliveryOption[] }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");

  const { pending, sent } = useMemo(() => {
    const needle = normalize(query.trim());
    const visible = options.filter(
      (item) => item.id === selected || !needle || normalize(`${item.folio} ${item.studentName} ${item.title}`).includes(needle),
    );
    return {
      pending: visible.filter((item) => item.sentTo.length === 0),
      sent: visible.filter((item) => item.sentTo.length > 0),
    };
  }, [options, query, selected]);

  const pendingTotal = options.filter((item) => item.sentTo.length === 0).length;

  return (
    <div className="mt-4">
      <label className="block text-xs font-medium text-on-surface-variant">
        Buscar justificante
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Folio, alumno o título"
          className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        />
      </label>
      <label className="mt-3 block text-xs font-medium text-on-surface-variant">
        Justificante aprobado
        <select
          name="justification_id"
          required
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
          className="mt-1 w-full rounded border border-outline-variant bg-surface px-3 py-2 text-sm text-on-surface"
        >
          <option value="">
            {options.length === 0
              ? "No hay justificantes aprobados en este equipo"
              : pending.length + sent.length === 0
                ? "Ningún justificante coincide con la búsqueda"
                : "Selecciona justificante"}
          </option>
          {pending.length ? (
            <optgroup label={`Sin enviar (${pending.length})`}>
              {pending.map((item) => (
                <option key={item.id} value={item.id}>{optionLabel(item)}</option>
              ))}
            </optgroup>
          ) : null}
          {sent.length ? (
            <optgroup label={`Ya enviados (${sent.length})`}>
              {sent.map((item) => (
                <option key={item.id} value={item.id}>{optionLabel(item)}</option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
      <p className="mt-1 text-xs text-on-surface-variant" aria-live="polite">
        {pendingTotal} sin enviar de {options.length} aprobados.
      </p>
    </div>
  );
}
