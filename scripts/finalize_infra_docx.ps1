<#
.SYNOPSIS
    Cierra el documento de requerimientos de infraestructura con Microsoft Word.

.DESCRIPTION
    python-docx deja el campo del indice sin resolver: hasta que Word no pagina
    el documento, la tabla de contenido no tiene numeros de pagina. Este script
    hace ese ultimo paso y deja el .docx listo para entregar.

    1. Da formato compacto a los estilos de indice que Word genera.
    2. Actualiza todos los campos y reconstruye la tabla de contenido.
    3. Repagina y guarda el .docx con el indice ya resuelto.
    4. Exporta un PDF para revisar la maquetacion.

    Los estilos se referencian por su constante numerica (wdStyleTOC1 = -20),
    no por nombre, para que funcione con Word en cualquier idioma.

.EXAMPLE
    pwsh scripts/finalize_infra_docx.ps1
#>

[CmdletBinding()]
param(
    [string]$Docx = (Join-Path $PSScriptRoot "..\docs\REQUERIMIENTOS_INFRAESTRUCTURA_DESPLIEGUE_UTCJ.docx"),
    [string]$Pdf
)

$ErrorActionPreference = "Stop"

$Docx = (Resolve-Path $Docx).Path
if (-not $Pdf) {
    $Pdf = [System.IO.Path]::ChangeExtension($Docx, ".pdf")
}

# Word espera el color como BGR, no RGB.
function ConvertTo-WdColor([int]$r, [int]$g, [int]$b) { return ($b * 65536) + ($g * 256) + $r }

$navy = ConvertTo-WdColor 0x1F 0x38 0x64
$ink = ConvertTo-WdColor 0x1C 0x24 0x30

$wdStyleTOC1 = -20
$wdStyleTOC2 = -21
$wdExportFormatPDF = 17
$wdStatisticPages = 2
$wdLineSpaceSingle = 0
$wdDoNotSaveChanges = 0

$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0

try {
    $doc = $word.Documents.Open($Docx, $false, $false)

    # Primer pase: Word crea los estilos de indice al construir la tabla.
    $doc.Fields.Update() | Out-Null
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }

    $style1 = $doc.Styles.Item($wdStyleTOC1)
    $style1.Font.Name = "Aptos"
    $style1.Font.Size = 10
    $style1.Font.Bold = $true
    $style1.Font.Color = $navy
    # 3 pt es el maximo que permite que las 111 entradas quepan en dos paginas.
    $style1.ParagraphFormat.SpaceBefore = 3
    $style1.ParagraphFormat.SpaceAfter = 0
    $style1.ParagraphFormat.LineSpacingRule = $wdLineSpaceSingle

    $style2 = $doc.Styles.Item($wdStyleTOC2)
    $style2.Font.Name = "Aptos"
    $style2.Font.Size = 8.5
    $style2.Font.Bold = $false
    $style2.Font.Color = $ink
    $style2.ParagraphFormat.SpaceBefore = 0
    $style2.ParagraphFormat.SpaceAfter = 0
    $style2.ParagraphFormat.LeftIndent = 14
    $style2.ParagraphFormat.LineSpacingRule = $wdLineSpaceSingle

    # Segundo pase: con el indice ya compacto cambian los numeros de pagina.
    foreach ($toc in $doc.TablesOfContents) { $toc.Update() }
    $doc.Repaginate()
    foreach ($toc in $doc.TablesOfContents) { $toc.UpdatePageNumbers() }
    $doc.Repaginate()

    $pages = $doc.ComputeStatistics($wdStatisticPages)
    $doc.Save()
    $doc.ExportAsFixedFormat($Pdf, $wdExportFormatPDF)
    $doc.Close($wdDoNotSaveChanges)

    Write-Output "docx=$Docx"
    Write-Output "pdf=$Pdf"
    Write-Output "paginas=$pages"
}
finally {
    $word.Quit()
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
}
