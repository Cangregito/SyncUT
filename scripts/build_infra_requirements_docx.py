"""Genera el .docx de la especificacion de requerimientos de infraestructura.

Toma docs/REQUERIMIENTOS_INFRAESTRUCTURA_DESPLIEGUE_UTCJ.md y produce el
documento formal que se entrega al Departamento de Sistemas de la UTCJ.

Que hace ademas de convertir Markdown:

- Portada institucional y pagina de contenido con campo TOC automatico.
- Encabezado y pie corridos, con numeracion "Pagina X de Y".
- Sistema de estilos: escala tipografica, paleta y reglas de encabezado.
- Tablas con ancho de columna calculado, encabezado que se repite en cada
  pagina, filas que no se parten y sombreado alterno.
- Bloques de codigo en caja con barra lateral, que no se parten.
- Avisos con el bloque ::: aviso | nota | critico.
- Control de saltos de pagina: cada seccion inicia pagina, los encabezados no
  quedan huerfanos al pie y el encabezado de tabla nunca queda solo.

Uso:  python scripts/build_infra_requirements_docx.py
"""

from pathlib import Path
import re

from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Emu, Inches, Pt, RGBColor


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "REQUERIMIENTOS_INFRAESTRUCTURA_DESPLIEGUE_UTCJ.md"
TARGET = ROOT / "docs" / "REQUERIMIENTOS_INFRAESTRUCTURA_DESPLIEGUE_UTCJ.docx"

DOC_ID = "SYNCUT-INF-001 v1.0"
DOC_SHORT = "SyncUT · Requerimientos de infraestructura"
TITLE = (
    "Especificación de Requerimientos de Infraestructura "
    "para el Despliegue de SyncUT en Servidores de la UTCJ"
)
SUBJECT = "Arquitectura, red, seguridad, respaldos e instalación — SYNCUT-INF-001 v1.0"

# Paleta institucional.
NAVY = "1F3864"
BLUE = "2E5C8A"
STEEL = "4472C4"
RULE = "C7D3E3"
ZEBRA = "F2F6FB"
GREY = "5A6475"
CODE_FILL = "F4F6F9"
CALLOUTS = {
    "critico": ("FBEFEF", "A33A3A", "Punto crítico"),
    "aviso": ("FDF4E8", "B5792B", "Atención"),
    "nota": ("EEF4FB", "2E5C8A", "Nota"),
}

BODY_FONT = "Aptos"
HEAD_FONT = "Aptos Display"
MONO_FONT = "Consolas"
SYMBOL_FONT = "Segoe UI Symbol"

USABLE_WIDTH = Inches(7.1)

# Marca opcional en el Markdown para forzar un salto de pagina.
SALTO = "<!-- salto de pagina -->"

# A partir de este alto, un bloque de codigo puede repartirse entre dos paginas.
MAX_ATOMIC_CODE_LINES = 22

# Listas de hasta este tamano se mantienen completas en una pagina.
MAX_ATOMIC_LIST_ITEMS = 11

# Columnas que siempre deben ir angostas y centradas, por nombre de encabezado.
NARROW_COLUMNS = {
    "#": 0.32,
    "ok": 0.40,
    "fecha": 0.70,
    "ttl": 0.55,
    "tipo": 0.60,
    "puerto": 0.62,
    "protocolo": 0.72,
    "vcpu": 0.50,
    # Fijas para que las ocho tablas de la lista de verificacion se vean iguales.
    "rol": 1.35,
    "responsable": 1.15,
    "evidencia": 1.70,
}
CENTERED_COLUMNS = {"#", "ok", "puerto", "protocolo", "ttl", "vcpu"}
CHECKBOX = "☐"


# ---------------------------------------------------------------- utilidades


def _el(tag, **attrs):
    element = OxmlElement(tag)
    for key, value in attrs.items():
        element.set(qn(key), value)
    return element


def shade(cell, color):
    cell._tc.get_or_add_tcPr().append(_el("w:shd", **{"w:fill": color}))


def set_cell_margins(table, top=40, bottom=40, left=70, right=70):
    margins = _el("w:tblCellMar")
    for side, value in (("top", top), ("bottom", bottom), ("left", left), ("right", right)):
        margins.append(_el(f"w:{side}", **{"w:w": str(value), "w:type": "dxa"}))
    table._tbl.tblPr.append(margins)


def set_table_borders(table, color=RULE, size=4):
    borders = _el("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        borders.append(
            _el(
                f"w:{side}",
                **{"w:val": "single", "w:sz": str(size), "w:space": "0", "w:color": color},
            )
        )
    table._tbl.tblPr.append(borders)


def clear_table_borders(table, keep=()):
    borders = _el("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        value = "single" if side in keep else "none"
        borders.append(
            _el(
                f"w:{side}",
                **{"w:val": value, "w:sz": "4", "w:space": "0", "w:color": RULE},
            )
        )
    table._tbl.tblPr.append(borders)


def set_left_accent(cell, color, size=24):
    borders = _el("w:tcBorders")
    borders.append(
        _el("w:left", **{"w:val": "single", "w:sz": str(size), "w:space": "0", "w:color": color})
    )
    for side in ("top", "bottom", "right"):
        borders.append(
            _el(f"w:{side}", **{"w:val": "single", "w:sz": "4", "w:space": "0", "w:color": color})
        )
    cell._tc.get_or_add_tcPr().append(borders)


def repeat_header_row(row):
    """Marca la fila como encabezado: Word la repite en cada pagina."""
    row._tr.get_or_add_trPr().append(_el("w:tblHeader", **{"w:val": "true"}))


def no_split(row):
    """Impide que la fila se parta entre dos paginas."""
    row._tr.get_or_add_trPr().append(_el("w:cantSplit"))


def fixed_layout(table):
    table.autofit = False
    table._tbl.tblPr.append(_el("w:tblLayout", **{"w:type": "fixed"}))


def bottom_rule(paragraph, color=RULE, size=8, space=6):
    borders = _el("w:pBdr")
    borders.append(
        _el(
            "w:bottom",
            **{"w:val": "single", "w:sz": str(size), "w:space": str(space), "w:color": color},
        )
    )
    paragraph._p.get_or_add_pPr().append(borders)


def paragraph_shading(paragraph, color):
    paragraph._p.get_or_add_pPr().append(_el("w:shd", **{"w:fill": color}))


def letter_spaced(run, twentieths=30):
    run._r.get_or_add_rPr().append(_el("w:spacing", **{"w:val": str(twentieths)}))


def add_field(paragraph, instruction, size=None, color=None, bold=False):
    """Inserta un campo de Word (TOC, PAGE, NUMPAGES) con formato propio.

    El resultado del campo hereda el formato del run que lo contiene, asi que
    hay que darle tamano y color aqui o Word lo pinta con el estilo por omision.
    """
    run = paragraph.add_run()
    if size is not None:
        run.font.size = Pt(size)
    if color is not None:
        run.font.color.rgb = RGBColor.from_string(color)
    run.bold = bold
    run._r.append(_el("w:fldChar", **{"w:fldCharType": "begin"}))
    instr = _el("w:instrText", **{"xml:space": "preserve"})
    instr.text = instruction
    run._r.append(instr)
    run._r.append(_el("w:fldChar", **{"w:fldCharType": "separate"}))
    placeholder = _el("w:t")
    placeholder.text = " "
    run._r.append(placeholder)
    run._r.append(_el("w:fldChar", **{"w:fldCharType": "end"}))


def bind_to_next(paragraph):
    """Evita que un parrafo de entrada quede separado del bloque que presenta."""
    if paragraph is not None:
        paragraph.paragraph_format.keep_with_next = True


def close_list(items):
    """Mantiene unida una lista para que no quede una vineta sola al pie."""
    if 1 < len(items) <= MAX_ATOMIC_LIST_ITEMS:
        for paragraph in items[:-1]:
            paragraph.paragraph_format.keep_with_next = True
    items.clear()


def force_field_update(document):
    """Pide a Word que actualice todos los campos al abrir el documento."""
    settings = document.settings.element
    for existing in settings.findall(qn("w:updateFields")):
        settings.remove(existing)
    settings.append(_el("w:updateFields", **{"w:val": "true"}))


def tab_stops(paragraph, positions):
    tabs = _el("w:tabs")
    for position, align in positions:
        tabs.append(_el("w:tab", **{"w:val": align, "w:pos": str(int(position))}))
    paragraph._p.get_or_add_pPr().append(tabs)


# ------------------------------------------------------------------ inline


def add_inline(paragraph, text, size=None, color=None):
    """Reescribe `codigo` y **negritas** como runs con formato."""
    for part in re.split(r"(`[^`]+`|\*\*[^*]+\*\*)", text):
        if not part:
            continue
        if part.startswith("`") and part.endswith("`") and len(part) > 2:
            run = paragraph.add_run(part[1:-1])
            run.font.name = MONO_FONT
            run.font.size = Pt((size or 10) - 1)
            run.font.color.rgb = RGBColor.from_string(BLUE)
        elif part.startswith("**") and part.endswith("**") and len(part) > 4:
            run = paragraph.add_run(part[2:-2])
            run.bold = True
            if size:
                run.font.size = Pt(size)
            if color:
                run.font.color.rgb = RGBColor.from_string(color)
        else:
            run = paragraph.add_run(part)
            if size:
                run.font.size = Pt(size)
            if color:
                run.font.color.rgb = RGBColor.from_string(color)


def fill_cell(cell, text, size=8.5, bold=False, color=None, align=None, keep_next=False):
    cell.text = ""
    paragraph = cell.paragraphs[0]
    paragraph.paragraph_format.space_before = Pt(1)
    paragraph.paragraph_format.space_after = Pt(1)
    paragraph.paragraph_format.line_spacing = 1.0
    # Las celdas nunca van justificadas: en columnas estrechas el justificado
    # abre huecos enormes entre palabras.
    paragraph.alignment = align if align is not None else WD_ALIGN_PARAGRAPH.LEFT
    if keep_next:
        paragraph.paragraph_format.keep_with_next = True

    if text.strip() in ("[   ]", "[ ]", "[  ]"):
        run = paragraph.add_run(CHECKBOX)
        run.font.name = SYMBOL_FONT
        run.font.size = Pt(11)
        run.font.color.rgb = RGBColor.from_string(BLUE)
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        return

    add_inline(paragraph, text, size=size, color=color)
    for run in paragraph.runs:
        run.font.size = Pt(size)
        if bold:
            run.bold = True
        if color and run.font.color.rgb is None:
            run.font.color.rgb = RGBColor.from_string(color)


# ------------------------------------------------------------------ tablas


def column_weights(rows, width):
    """Ancho relativo por columna, a partir del contenido real."""
    weights = []
    for col in range(width):
        header = rows[0][col].strip().lower() if col < len(rows[0]) else ""
        if header in NARROW_COLUMNS:
            weights.append(("fixed", NARROW_COLUMNS[header]))
            continue
        lengths = [
            len(re.sub(r"[`*]", "", row[col])) for row in rows if col < len(row) and row[col].strip()
        ]
        if not lengths:
            weights.append(("fixed", 0.75))
            continue
        lengths.sort()
        typical = lengths[int(len(lengths) * 0.8)] if len(lengths) > 2 else max(lengths)
        weights.append(("flex", max(6.0, min(float(typical), 60.0))))
    return weights


def header_floor(header):
    """Ancho minimo para que la palabra mas larga del encabezado no se parta.

    Sin esto, una columna estrecha parte "Responsable" en "Responsa / ble".
    """
    words = re.sub(r"[`*]", "", header).split()
    longest = max((len(word) for word in words), default=1)
    return min(1.35, max(0.42, longest * 0.063 + 0.16))


def resolve_widths(weights, floors, total=USABLE_WIDTH):
    fixed = sum(Inches(value) for kind, value in weights if kind == "fixed")
    flex_total = sum(value for kind, value in weights if kind == "flex")
    remaining = max(Emu(0), total - fixed)

    widths = []
    for index, (kind, value) in enumerate(weights):
        if kind == "fixed":
            widths.append(Inches(value))
        else:
            share = value / flex_total if flex_total else 1 / max(1, len(weights))
            widths.append(Emu(int(remaining * share)))

    floors_emu = [Inches(value) for value in floors]
    widths = [max(width, floor) for width, floor in zip(widths, floors_emu)]

    # Si los minimos desbordan la caja, se recorta de quien tiene mas holgura.
    excess = sum(widths) - total
    if excess > 0:
        slack = [max(0, widths[i] - floors_emu[i]) for i in range(len(widths))]
        slack_total = sum(slack)
        if slack_total > 0:
            for index in range(len(widths)):
                widths[index] = Emu(
                    int(widths[index] - excess * (slack[index] / slack_total))
                )
        else:
            scale = total / sum(widths)
            widths = [Emu(int(width * scale)) for width in widths]

    # Reparte el sobrante para que la tabla ocupe el ancho completo.
    drift = total - sum(widths)
    if drift != 0:
        widest = max(range(len(widths)), key=lambda i: widths[i])
        widths[widest] = Emu(int(widths[widest] + drift))
    return widths


def apply_widths(table, widths):
    grid = table._tbl.find(qn("w:tblGrid"))
    if grid is not None:
        for index, column in enumerate(grid.findall(qn("w:gridCol"))):
            if index < len(widths):
                column.set(qn("w:w"), str(int(widths[index].twips)))
    for row in table.rows:
        for index, cell in enumerate(row.cells):
            if index < len(widths):
                cell.width = widths[index]


def parse_table(lines, start, document):
    """Convierte un bloque de tabla Markdown en una tabla de Word."""
    rows = []
    index = start
    while index < len(lines) and lines[index].strip().startswith("|"):
        cells = [cell.strip() for cell in lines[index].strip().strip("|").split("|")]
        if not all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
            rows.append(cells)
        index += 1
    if not rows:
        return index

    width = max(len(row) for row in rows)
    rows = [row + [""] * (width - len(row)) for row in rows]

    table = document.add_table(rows=1, cols=width)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    fixed_layout(table)
    set_table_borders(table)
    set_cell_margins(table)

    centered = {
        col
        for col in range(width)
        if rows[0][col].strip().lower() in CENTERED_COLUMNS
    }

    header = table.rows[0]
    for col in range(width):
        cell = header.cells[col]
        shade(cell, NAVY)
        fill_cell(
            cell,
            rows[0][col],
            size=8.5,
            bold=True,
            color="FFFFFF",
            align=WD_ALIGN_PARAGRAPH.CENTER if col in centered else None,
            keep_next=True,
        )
    repeat_header_row(header)
    no_split(header)

    for position, source_row in enumerate(rows[1:]):
        target = table.add_row()
        no_split(target)
        for col in range(width):
            cell = target.cells[col]
            if position % 2 == 1:
                shade(cell, ZEBRA)
            fill_cell(
                cell,
                source_row[col],
                size=8.5,
                align=WD_ALIGN_PARAGRAPH.CENTER if col in centered else None,
            )

    floors = [header_floor(rows[0][col]) for col in range(width)]
    apply_widths(table, resolve_widths(column_weights(rows, width), floors))

    spacer = document.add_paragraph()
    spacer.paragraph_format.space_after = Pt(6)
    spacer.paragraph_format.space_before = Pt(0)
    for run in spacer.runs:
        run.font.size = Pt(4)
    return index


# --------------------------------------------------------- bloques especiales


def add_code_block(document, code_lines):
    while code_lines and not code_lines[0].strip():
        code_lines.pop(0)
    while code_lines and not code_lines[-1].strip():
        code_lines.pop()
    if not code_lines:
        return

    table = document.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    fixed_layout(table)
    clear_table_borders(table)
    set_cell_margins(table, top=90, bottom=90, left=130, right=110)
    row = table.rows[0]
    # Un listado corto se mantiene entero. Uno largo, como la unidad de systemd
    # o la configuracion de NGINX, se deja fluir: forzarlo a una sola pagina
    # abria huecos de media hoja antes del bloque.
    if len(code_lines) <= MAX_ATOMIC_CODE_LINES:
        no_split(row)
    cell = row.cells[0]
    cell.width = USABLE_WIDTH
    shade(cell, CODE_FILL)
    set_left_accent(cell, BLUE, size=18)

    cell.text = ""
    for position, line in enumerate(code_lines):
        paragraph = cell.paragraphs[0] if position == 0 else cell.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(0)
        paragraph.paragraph_format.space_after = Pt(0)
        paragraph.paragraph_format.line_spacing = 1.0
        run = paragraph.add_run(line if line.strip() else " ")
        run.font.name = MONO_FONT
        run.font.size = Pt(8)
        run.font.color.rgb = RGBColor.from_string("21324B")

    apply_widths(table, [USABLE_WIDTH])
    spacer = document.add_paragraph()
    spacer.paragraph_format.space_after = Pt(6)
    spacer.paragraph_format.space_before = Pt(0)


def add_callout(document, kind, title, body_lines):
    fill, accent, default_title = CALLOUTS[kind]
    table = document.add_table(rows=1, cols=1)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    fixed_layout(table)
    clear_table_borders(table)
    set_cell_margins(table, top=110, bottom=110, left=140, right=120)
    row = table.rows[0]
    no_split(row)
    cell = row.cells[0]
    cell.width = USABLE_WIDTH
    shade(cell, fill)
    set_left_accent(cell, accent, size=28)

    cell.text = ""
    heading = cell.paragraphs[0]
    heading.paragraph_format.space_before = Pt(0)
    heading.paragraph_format.space_after = Pt(3)
    heading.paragraph_format.keep_with_next = True
    run = heading.add_run((title or default_title).upper())
    run.bold = True
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(accent)
    letter_spaced(run, 24)

    for position, line in enumerate(body_lines):
        paragraph = cell.add_paragraph()
        paragraph.paragraph_format.space_before = Pt(0)
        paragraph.paragraph_format.space_after = Pt(2 if position < len(body_lines) - 1 else 0)
        paragraph.paragraph_format.line_spacing = 1.08
        paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
        add_inline(paragraph, line, size=9.5)

    apply_widths(table, [USABLE_WIDTH])
    spacer = document.add_paragraph()
    spacer.paragraph_format.space_after = Pt(6)
    spacer.paragraph_format.space_before = Pt(0)


# -------------------------------------------------------------- portada/TOC


def build_cover(document, meta):
    banner = document.add_paragraph()
    banner.paragraph_format.space_before = Pt(0)
    banner.paragraph_format.space_after = Pt(26)
    paragraph_shading(banner, NAVY)
    banner.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = banner.add_run("UNIVERSIDAD TECNOLÓGICA DE CIUDAD JUÁREZ")
    run.bold = True
    run.font.size = Pt(10)
    run.font.color.rgb = RGBColor.from_string("FFFFFF")
    letter_spaced(run, 40)

    eyebrow = document.add_paragraph()
    eyebrow.alignment = WD_ALIGN_PARAGRAPH.CENTER
    eyebrow.paragraph_format.space_after = Pt(2)
    run = eyebrow.add_run("ESPECIFICACIÓN TÉCNICA PARA EL DEPARTAMENTO DE SISTEMAS")
    run.bold = True
    run.font.size = Pt(8.5)
    run.font.color.rgb = RGBColor.from_string(BLUE)
    letter_spaced(run, 30)

    title = document.add_paragraph()
    title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title.paragraph_format.space_before = Pt(26)
    title.paragraph_format.space_after = Pt(10)
    title.paragraph_format.line_spacing = 1.05
    run = title.add_run(TITLE)
    run.bold = True
    run.font.name = HEAD_FONT
    run.font.size = Pt(23)
    run.font.color.rgb = RGBColor.from_string(NAVY)

    divider = document.add_paragraph()
    divider.alignment = WD_ALIGN_PARAGRAPH.CENTER
    divider.paragraph_format.space_after = Pt(10)
    bottom_rule(divider, color=BLUE, size=12, space=2)

    subtitle = document.add_paragraph()
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    subtitle.paragraph_format.space_after = Pt(58)
    run = subtitle.add_run("SyncUT — Plataforma Universitaria Integral de Tutorías")
    run.italic = True
    run.font.size = Pt(12)
    run.font.color.rgb = RGBColor.from_string(GREY)

    table = document.add_table(rows=0, cols=2)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    fixed_layout(table)
    clear_table_borders(table, keep=("insideH",))
    set_cell_margins(table, top=70, bottom=70, left=0, right=60)
    widths = [Inches(1.75), Inches(4.35)]
    for label, value in meta:
        row = table.add_row()
        no_split(row)
        fill_cell(row.cells[0], label.upper(), size=8, bold=True, color=BLUE)
        fill_cell(row.cells[1], value, size=9.5)
    apply_widths(table, widths)

    document.add_paragraph().add_run().add_break(WD_BREAK.PAGE)


def build_toc(document):
    heading = document.add_paragraph()
    heading.paragraph_format.space_before = Pt(0)
    heading.paragraph_format.space_after = Pt(4)
    run = heading.add_run("Contenido")
    run.bold = True
    run.font.name = HEAD_FONT
    run.font.size = Pt(18)
    run.font.color.rgb = RGBColor.from_string(NAVY)
    bottom_rule(heading, color=BLUE, size=8, space=4)

    note = document.add_paragraph()
    note.paragraph_format.space_after = Pt(14)
    run = note.add_run(
        "El índice se actualiza solo al abrir el documento. Para recalcularlo a mano: "
        "seleccionarlo y pulsar F9."
    )
    run.italic = True
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GREY)

    toc = document.add_paragraph()
    add_field(toc, r'TOC \o "1-2" \h \z \u')


# ------------------------------------------------------------------ estilos


def configure_styles(document):
    styles = document.styles

    normal = styles["Normal"]
    normal.font.name = BODY_FONT
    normal.font.size = Pt(10)
    normal.font.color.rgb = RGBColor.from_string("1C2430")
    fmt = normal.paragraph_format
    fmt.space_after = Pt(7)
    fmt.space_before = Pt(0)
    fmt.line_spacing = 1.14
    fmt.widow_control = True
    fmt.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY

    specs = (
        ("Heading 1", HEAD_FONT, 16, NAVY, 28, 12),
        ("Heading 2", HEAD_FONT, 12.5, BLUE, 16, 6),
        ("Heading 3", HEAD_FONT, 10.5, STEEL, 12, 4),
    )
    for name, font, size, color, before, after in specs:
        style = styles[name]
        style.font.name = font
        style.font.size = Pt(size)
        style.font.bold = True
        style.font.color.rgb = RGBColor.from_string(color)
        style.paragraph_format.space_before = Pt(before)
        style.paragraph_format.space_after = Pt(after)
        style.paragraph_format.keep_with_next = True
        style.paragraph_format.widow_control = True
        style.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.LEFT

    for name in ("List Bullet", "List Number"):
        style = styles[name]
        style.font.name = BODY_FONT
        style.font.size = Pt(10)
        style.paragraph_format.space_after = Pt(3)
        style.paragraph_format.line_spacing = 1.12
        style.paragraph_format.widow_control = True


def configure_page(document):
    section = document.sections[0]
    section.top_margin = Inches(0.85)
    section.bottom_margin = Inches(0.75)
    section.left_margin = Inches(0.7)
    section.right_margin = Inches(0.7)
    section.header_distance = Inches(0.4)
    section.footer_distance = Inches(0.35)
    section.different_first_page_header_footer = True

    right_tab = USABLE_WIDTH.twips

    header = section.header.paragraphs[0]
    header.paragraph_format.space_after = Pt(2)
    tab_stops(header, [(right_tab, "right")])
    run = header.add_run(DOC_SHORT)
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GREY)
    run = header.add_run("\t" + DOC_ID)
    run.font.size = Pt(8)
    run.bold = True
    run.font.color.rgb = RGBColor.from_string(NAVY)
    bottom_rule(header, color=RULE, size=6, space=3)

    footer = section.footer.paragraphs[0]
    tab_stops(footer, [(right_tab, "right")])
    run = footer.add_run("Uso interno institucional")
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GREY)
    run = footer.add_run("\tPágina ")
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GREY)
    add_field(footer, "PAGE", size=8, color=NAVY, bold=True)
    run = footer.add_run(" de ")
    run.font.size = Pt(8)
    run.font.color.rgb = RGBColor.from_string(GREY)
    add_field(footer, "NUMPAGES", size=8, color=GREY)
    footer.paragraph_format.space_after = Pt(0)

    # La portada lleva su propia banda de clasificacion, anclada al pie.
    cover_footer = section.first_page_footer.paragraphs[0]
    cover_footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
    cover_footer.paragraph_format.space_before = Pt(5)
    cover_footer.paragraph_format.space_after = Pt(5)
    paragraph_shading(cover_footer, ZEBRA)
    run = cover_footer.add_run("USO INTERNO INSTITUCIONAL  ·  " + DOC_ID)
    run.bold = True
    run.font.size = Pt(8.5)
    run.font.color.rgb = RGBColor.from_string(NAVY)
    letter_spaced(run, 24)
    return section


# -------------------------------------------------------------------- cuerpo


def parse_meta(lines, index):
    """Lee el bloque `**Clave:** valor` que sigue al titulo del Markdown."""
    meta = []
    while index < len(lines) and not lines[index].strip().startswith("## "):
        stripped = lines[index].strip()
        if stripped and stripped != "---":
            match = re.match(r"^\*\*(.+?):\*\*\s*(.*)$", stripped)
            if match:
                meta.append((match.group(1), match.group(2)))
            else:
                meta.append(("", stripped))
        index += 1
    return meta, index


def main():
    lines = SOURCE.read_text(encoding="utf-8").splitlines()
    document = Document()
    configure_styles(document)
    configure_page(document)

    index = 0
    while index < len(lines) and not lines[index].startswith("# "):
        index += 1
    index += 1
    meta, index = parse_meta(lines, index)
    build_cover(document, meta)
    build_toc(document)

    in_code = False
    code_lines = []
    callout = None
    callout_lines = []
    first_section = True
    force_break = False
    lead = None  # Ultimo parrafo de cuerpo, para encadenarlo con su bloque.
    list_run = []  # Vinetas consecutivas pendientes de cerrar.

    while index < len(lines):
        line = lines[index]
        stripped = line.strip()

        if callout is not None:
            if stripped == ":::":
                close_list(list_run)
                bind_to_next(lead)
                add_callout(document, callout[0], callout[1], callout_lines)
                lead = None
                callout = None
                callout_lines = []
            elif stripped:
                callout_lines.append(stripped)
            index += 1
            continue

        match = re.match(r"^:::\s*(critico|aviso|nota)\s*(.*)$", stripped)
        if match and not in_code:
            callout = (match.group(1), match.group(2).strip())
            callout_lines = []
            index += 1
            continue

        if stripped.startswith("```"):
            if not in_code:
                in_code = True
                code_lines = []
            else:
                close_list(list_run)
                bind_to_next(lead)
                add_code_block(document, code_lines)
                lead = None
                in_code = False
            index += 1
            continue

        if in_code:
            code_lines.append(line)
            index += 1
            continue

        # Marca opcional para forzar un salto donde la maquetacion lo pida.
        if stripped == SALTO:
            force_break = True
            index += 1
            continue

        if stripped.startswith("|"):
            close_list(list_run)
            bind_to_next(lead)
            index = parse_table(lines, index, document)
            lead = None
            continue

        if stripped in ("", "---"):
            index += 1
            continue

        if line.startswith("#### "):
            close_list(list_run)
            lead = document.add_heading(line[5:], 3)
        elif line.startswith("### "):
            close_list(list_run)
            lead = document.add_heading(line[4:], 2)
        elif line.startswith("## ") or line.startswith("# "):
            close_list(list_run)
            text = line[3:] if line.startswith("## ") else line[2:]
            heading = document.add_heading(text, 1)
            bottom_rule(heading, color=RULE, size=8, space=4)
            # Solo la primera seccion abre pagina: forzar un salto en cada una
            # dejaba media docena de paginas con menos de un cuarto de uso.
            if first_section or force_break:
                heading.paragraph_format.page_break_before = True
                first_section = False
                force_break = False
            lead = heading
        elif re.match(r"^\d+\. ", stripped):
            if not list_run:
                bind_to_next(lead)  # encadena titulo y parrafo de entrada
            lead = document.add_paragraph(style="List Number")
            add_inline(lead, re.sub(r"^\d+\. ", "", stripped))
            list_run.append(lead)
        elif stripped.startswith("- "):
            if not list_run:
                bind_to_next(lead)
            lead = document.add_paragraph(style="List Bullet")
            add_inline(lead, stripped[2:])
            list_run.append(lead)
        else:
            close_list(list_run)
            lead = document.add_paragraph()
            add_inline(lead, stripped)

        if force_break and lead is not None:
            lead.paragraph_format.page_break_before = True
            force_break = False
        index += 1

    close_list(list_run)

    force_field_update(document)
    document.core_properties.title = TITLE
    document.core_properties.subject = SUBJECT
    document.core_properties.author = "Equipo SyncUT — Staff / PMO"
    document.core_properties.category = "Requerimientos de infraestructura"
    document.core_properties.comments = DOC_ID
    document.save(TARGET)
    print(TARGET)


if __name__ == "__main__":
    main()
