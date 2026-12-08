import type { ReactNode } from "react";

/**
 * Bajos (auditoria UX 2026-12-06): Lumi responde con Markdown y la
 * conversacion lo mostraba crudo (`**Revisa tu SISE**`). Este renderizador
 * cubre lo que el modelo usa: parrafos, listas, negritas, cursivas, codigo
 * en linea y enlaces. Construye nodos de React (nunca HTML), asi que el texto
 * del modelo no puede inyectar marcado; los enlaces solo aceptan http(s).
 */

const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\s][^*\n]*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+)/g;

function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(INLINE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const key = `${keyPrefix}-${index++}`;
    if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key} className="font-semibold">{inline(token.slice(2, -2), key)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(<code key={key} className="rounded bg-surface-container-highest px-1 py-0.5 text-[0.95em]">{token.slice(1, -1)}</code>);
    } else if (token.startsWith("[")) {
      const [, label, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token) ?? [];
      nodes.push(
        <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline underline-offset-2">
          {label}
        </a>,
      );
    } else if (token.startsWith("http")) {
      // Un punto o coma final es de la oracion, no del enlace.
      const trailing = /[.,;:]+$/.exec(token)?.[0] ?? "";
      const href = trailing ? token.slice(0, -trailing.length) : token;
      nodes.push(
        <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="break-all font-semibold text-primary underline underline-offset-2">
          {href}
        </a>,
      );
      if (trailing) nodes.push(trailing);
    } else {
      nodes.push(<em key={key}>{inline(token.slice(1, -1), key)}</em>);
    }
    last = start + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

type Block = { kind: "p"; lines: string[] } | { kind: "ul" | "ol"; items: string[] } | { kind: "h"; text: string };

function blocks(source: string): Block[] {
  const result: Block[] = [];
  for (const raw of source.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    const last = result[result.length - 1];
    const bullet = /^[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (!line) {
      result.push({ kind: "p", lines: [] });
    } else if (bullet) {
      if (last?.kind === "ul") last.items.push(bullet[1]);
      else result.push({ kind: "ul", items: [bullet[1]] });
    } else if (numbered) {
      if (last?.kind === "ol") last.items.push(numbered[1]);
      else result.push({ kind: "ol", items: [numbered[1]] });
    } else if (heading) {
      result.push({ kind: "h", text: heading[1] });
    } else if (last?.kind === "p") {
      last.lines.push(line);
    } else {
      result.push({ kind: "p", lines: [line] });
    }
  }
  return result.filter((block) => block.kind !== "p" || block.lines.length > 0);
}

export function LumiMarkdown({ content }: { content: string }) {
  return (
    <div className="mt-1 space-y-2 text-sm leading-relaxed">
      {blocks(content).map((block, blockIndex) => {
        const key = `b${blockIndex}`;
        if (block.kind === "ul" || block.kind === "ol") {
          const List = block.kind;
          return (
            <List key={key} className={`space-y-1 pl-5 ${block.kind === "ul" ? "list-disc" : "list-decimal"}`}>
              {block.items.map((item, itemIndex) => (
                <li key={`${key}-${itemIndex}`}>{inline(item, `${key}-${itemIndex}`)}</li>
              ))}
            </List>
          );
        }
        if (block.kind === "h") {
          return <p key={key} className="font-semibold">{inline(block.text, key)}</p>;
        }
        if (block.kind !== "p") return null;
        return (
          <p key={key}>
            {block.lines.flatMap((line, lineIndex) => (lineIndex === 0 ? inline(line, `${key}-${lineIndex}`) : [<br key={`${key}-br${lineIndex}`} />, ...inline(line, `${key}-${lineIndex}`)]))}
          </p>
        );
      })}
    </div>
  );
}
