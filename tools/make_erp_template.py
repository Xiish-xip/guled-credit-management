#!/usr/bin/env python3
"""Generate guled_erp_format_template.xlsx — the current customer-sheet format
(November 2026 layout) with example rows. Standard library only."""
from __future__ import annotations

import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "guled_erp_format_template.xlsx"
BOLD = 1

ERP_HEADERS = [
    "Name1", "Name2", "Street/House number", "Street2", "Street3", "Street4",
    "City", "Postal Code", "Route Description", "Telephone", "TYPE OF BUSINESS",
    "SHORT FORM", "BUSINESS SUB TYPE", "SalesRep Name", "Longitude", "Latitude",
    "CHAR05", "Block/Unblock",
]

EXAMPLE_ROWS = [
    ["Adof 2 shop", "", "46R3+PJP, Dar es Salaam", "", "", "", "DARESSALAAM", "1874",
     'KARAKATA "A"', "", "Duka", "DUK", "Duka", "SILAS TEREWAEL MMARY",
     "39.20710020000", "-6.84982090000", "False", "Unblock"],
    ["Mama D shop", "", "_", "", "", "", "DARESSALAAM", "1874", "MBEZI TANGIBOVU",
     "0713998734", "Duka", "DUK", "Duka", "FELISTER ISSA MWAIPAJA",
     "39.20659160000", "-6.73270510000", "False", "Unblock"],
]

NOTES = [
    ["HOW TO USE THIS SHEET"],
    ["1. Export your customer list from the ERP with these columns and upload it as .xlsx, .csv or .tsv."],
    ["2. Keep the header row exactly as row 1 (extra ERP columns are fine — they are kept as reference)."],
    ["3. Empty cells are allowed — blanks never erase data already saved in Guled."],
    ["4. 'SalesRep Name' becomes the DSR for that customer; new names are added automatically with their default customers."],
    ["5. 'Route Description' is recorded as a reusable route that waits for a driver — no delivery man is guessed."],
    ["6. Later: Delivery Men → Set driver on a route, or Assign a delivery man to a DSR — customers follow automatically."],
    ["7. 'Block/Unblock' = Block imports the customer as inactive. Longitude + Latitude become a Google Maps link."],
    ["8. 'TYPE OF BUSINESS' becomes the customer's group and is added to your reusable option lists."],
]


def col_letter(index: int) -> str:
    text = ""
    while index:
        index, rem = divmod(index - 1, 26)
        text = chr(65 + rem) + text
    return text


def cell(ref: str, value, style: int = 0) -> str:
    if value is None or value == "":
        return f'<c r="{ref}" s="{style}"/>'
    if isinstance(value, (int, float)):
        return f'<c r="{ref}" s="{style}"><v>{value}</v></c>'
    return f'<c r="{ref}" s="{style}" t="inlineStr"><is><t xml:space="preserve">{escape(str(value))}</t></is></c>'


def sheet_xml(rows: list[list], widths: dict[str, float]) -> str:
    row_xml = []
    for r, row in enumerate(rows, start=1):
        cells = "".join(cell(f"{col_letter(c)}{r}", value, BOLD if r == 1 else 0)
                        for c, value in enumerate(row, start=1))
        row_xml.append(f'<row r="{r}">{cells}</row>')
    col_count = max((len(row) for row in rows), default=1)
    cols = "".join(f'<col min="{i}" max="{i}" width="{widths.get(col_letter(i), 14)}" customWidth="1"/>'
                   for i in range(1, col_count + 1))
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f'<sheetData>{"".join(row_xml)}</sheetData>'
            f'<sheetFormatPr defaultRowHeight="15"/><cols>{cols}</cols></worksheet>')


def build() -> None:
    width_map = {col_letter(ERP_HEADERS.index(h) + 1): (26 if len(h) > 16 else 14) for h in ERP_HEADERS}
    data_rows = [ERP_HEADERS] + EXAMPLE_ROWS
    sheets = [
        ("Customer data", sheet_xml(data_rows, width_map)),
        ("READ ME", sheet_xml(NOTES, {"A": 110})),
    ]
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
                   '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
                   '<Default Extension="xml" ContentType="application/xml"/>'
                   '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
                   + "".join(f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                             for i in range(1, len(sheets) + 1))
                   + '</Types>')
        z.writestr("_rels/.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
                   '</Relationships>')
        z.writestr("xl/workbook.xml",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
                   'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
                   + "".join(f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>'
                             for i, (name, _) in enumerate(sheets, start=1))
                   + '</workbook>')
        z.writestr("xl/_rels/workbook.xml.rels",
                   '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                   '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                   + "".join(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
                             for i in range(1, len(sheets) + 1))
                   + '</Relationships>')
        for i, (_, xml) in enumerate(sheets, start=1):
            z.writestr(f"xl/worksheets/sheet{i}.xml", xml)
    print(f"wrote {OUT}")


if __name__ == "__main__":
    build()
