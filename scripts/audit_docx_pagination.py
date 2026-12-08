"""Audita la paginacion del documento de infraestructura ya renderizado a PDF.

Detecta el tipo de defecto que solo aparece al maquetar: encabezados que quedan
solos al pie de pagina, encabezados de tabla sin filas debajo, cajas de codigo o
avisos partidos entre dos paginas, texto que se sale de los margenes y paginas
casi vacias.

Uso:  python scripts/audit_docx_pagination.py <ruta.pdf>
"""

from pathlib import Path
import sys

import pymupdf


# Colores de la paleta, tal como los escribe Word en el PDF.
NAVY = 0x1F3864
BLUE = 0x2E5C8A
STEEL = 0x4472C4
WHITE = 0xFFFFFF
HEADING_COLORS = {NAVY: "Titulo 1", BLUE: "Titulo 2", STEEL: "Titulo 3"}

# La casilla de verificacion usa el mismo azul que un titulo; no es un titulo.
CHECKBOX = "☐"

# Caja de texto util en una hoja carta con los margenes del documento.
LEFT_LIMIT = 46.0
RIGHT_LIMIT = 566.0
TOP_LIMIT = 54.0
BODY_BOTTOM = 742.0
FOOTER_TOP = 748.0

BOX_FILLS = {
    (0.956, 0.964, 0.976): "bloque de codigo",
    (0.984, 0.956, 0.910): "aviso",
    (0.933, 0.956, 0.984): "nota",
    (0.984, 0.937, 0.937): "critico",
}


def spans_of(page):
    out = []
    for block in page.get_text("dict")["blocks"]:
        if block.get("type") != 0:
            continue
        for line in block["lines"]:
            for span in line["spans"]:
                if span["text"].strip():
                    out.append(span)
    return out


def body_spans(page):
    return [s for s in spans_of(page) if s["bbox"][1] < FOOTER_TOP and s["bbox"][3] > TOP_LIMIT - 20]


def classify_fill(color):
    if color is None:
        return None
    key = tuple(round(channel, 3) for channel in color[:3])
    if key in BOX_FILLS:
        return BOX_FILLS[key]
    for reference, name in BOX_FILLS.items():
        if all(abs(a - b) < 0.02 for a, b in zip(key, reference)):
            return name
    return None


def filled_boxes(page):
    boxes = []
    for drawing in page.get_drawings():
        name = classify_fill(drawing.get("fill"))
        if not name:
            continue
        rect = drawing["rect"]
        if rect.height < 6 or rect.width < 120:
            continue
        # La banda de clasificacion vive en el pie de la portada, no es un bloque.
        if rect.y0 > FOOTER_TOP or rect.y1 < TOP_LIMIT:
            continue
        boxes.append((name, rect))
    return boxes


def audit(pdf_path):
    document = pymupdf.open(pdf_path)
    findings = []

    for number in range(document.page_count):
        page = document[number]
        label = number + 1
        spans = body_spans(page)
        if not spans:
            findings.append((label, "pagina-vacia", "La pagina no tiene contenido"))
            continue

        text_length = sum(len(s["text"].strip()) for s in spans)
        if text_length < 120 and label > 2:
            findings.append(
                (label, "pagina-casi-vacia", f"Solo {text_length} caracteres de contenido")
            )

        # 1. Encabezado solo al pie de pagina.
        ordered = sorted(
            (s for s in spans if s["text"].strip() != CHECKBOX),
            key=lambda s: (s["bbox"][3], s["bbox"][0]),
        )
        last = ordered[-1] if ordered else spans[-1]
        if last["color"] in HEADING_COLORS and last["size"] >= 10.4:
            findings.append(
                (
                    label,
                    "encabezado-huerfano",
                    f"{HEADING_COLORS[last['color']]} al pie sin texto debajo: "
                    f"{last['text'].strip()[:60]!r}",
                )
            )

        # 1b. Encabezado con muy poco contenido debajo: no queda "cortado",
        # pero se lee como un titulo abandonado al final de la hoja.
        for span in ordered:
            if span["color"] not in HEADING_COLORS or span["size"] < 11.5:
                continue
            baseline = span["bbox"][3]
            below = {
                round(other["bbox"][3], 1)
                for other in ordered
                if other["bbox"][1] > baseline + 1
            }
            minimum = 3 if span["size"] >= 14 else 2
            if len(below) < minimum:
                findings.append(
                    (
                        label,
                        "encabezado-al-pie",
                        f"{HEADING_COLORS[span['color']]} {span['text'].strip()[:48]!r} "
                        f"con {len(below)} lineas debajo",
                    )
                )

        # 2. Encabezado de tabla sin ninguna fila debajo.
        white = [s for s in spans if s["color"] == WHITE]
        if white:
            lowest_white = max(s["bbox"][3] for s in white)
            below = [s for s in spans if s["bbox"][1] > lowest_white + 1 and s["color"] != WHITE]
            if not below:
                findings.append(
                    (
                        label,
                        "encabezado-tabla-solo",
                        "El encabezado de tabla queda al final de la pagina sin filas",
                    )
                )

        # 3. Texto fuera de los margenes.
        for span in spans:
            x0, y0, x1, y1 = span["bbox"]
            if x1 > RIGHT_LIMIT + 1.5:
                findings.append(
                    (
                        label,
                        "desborde-derecho",
                        f"{span['text'].strip()[:45]!r} termina en x={x1:.0f}",
                    )
                )
            if x0 < LEFT_LIMIT - 1.5:
                findings.append(
                    (
                        label,
                        "desborde-izquierdo",
                        f"{span['text'].strip()[:45]!r} inicia en x={x0:.0f}",
                    )
                )
            if y1 > BODY_BOTTOM + 1.5 and y0 < FOOTER_TOP:
                findings.append(
                    (
                        label,
                        "desborde-inferior",
                        f"{span['text'].strip()[:45]!r} termina en y={y1:.0f}",
                    )
                )

        # 4. Caja de codigo o aviso tocando el limite de la caja de texto.
        for name, rect in filled_boxes(page):
            if rect.y1 > BODY_BOTTOM - 2:
                findings.append(
                    (label, "caja-partida", f"Un {name} llega al borde inferior (y={rect.y1:.0f})")
                )
            if rect.y0 < TOP_LIMIT + 2:
                findings.append(
                    (
                        label,
                        "caja-continuada",
                        f"Un {name} arranca pegado al borde superior (y={rect.y0:.0f})",
                    )
                )

    # 5. Listas partidas dejando una sola vineta, y paginas con hueco.
    for number in range(document.page_count - 1):
        page = document[number]
        following = document[number + 1]
        tail = [
            span
            for span in body_spans(page)
            if span["text"].strip().startswith(("•", "-", "1.", "2.", "3."))
        ]
        head = [
            span
            for span in body_spans(following)
            if span["text"].strip().startswith("•")
        ]
        if len(tail) == 1 and head and tail[0]["bbox"][1] > BODY_BOTTOM - 90:
            findings.append(
                (number + 1, "lista-partida", "Una sola vineta queda al pie y el resto pasa")
            )

        spans = body_spans(page)
        if not spans or number < 1:
            continue
        used = max(span["bbox"][3] for span in spans)
        fill = (used - TOP_LIMIT) / (BODY_BOTTOM - TOP_LIMIT)
        # Un bloque indivisible que no cabe deja hueco antes de la siguiente
        # pagina. Se tolera hasta cierto punto: mover un titulo con su lista
        # completa vale mas que rellenar la hoja.
        if fill < 0.60 and number < document.page_count - 1:
            findings.append(
                (number + 1, "pagina-con-hueco", f"Solo {int(fill * 100)}% de la caja usada")
            )

    # 6. El indice debe traer numeros de pagina.
    toc_page = document[1]
    toc_text = toc_page.get_text()
    numbered = sum(1 for line in toc_text.splitlines() if line.strip().rstrip().split(" ")[-1].isdigit())
    if numbered < 10:
        findings.append((2, "indice-sin-numeros", f"Solo {numbered} entradas con numero de pagina"))

    print(f"Paginas: {document.page_count}")
    print(f"Entradas de indice con numero de pagina: {numbered}")
    if not findings:
        print("\nSin hallazgos de paginacion.")
        return 0

    print(f"\nHallazgos: {len(findings)}")
    by_kind = {}
    for label, kind, detail in findings:
        by_kind.setdefault(kind, []).append((label, detail))
    for kind, items in sorted(by_kind.items(), key=lambda item: -len(item[1])):
        print(f"\n[{kind}] {len(items)}")
        for label, detail in items[:12]:
            print(f"  pagina {label}: {detail}")
        if len(items) > 12:
            print(f"  ... y {len(items) - 12} mas")
    return len(findings)


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    if not target or not target.exists():
        print("Indica la ruta del PDF renderizado.")
        raise SystemExit(2)
    audit(target)
