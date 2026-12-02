#!/usr/bin/env python3
"""Generate guled_erp_format_template.xlsx — the exact SAP-style ERP column layout
with one example row, so the user can also paste their ERP export straight in.

Standard library only."""
from __future__ import annotations

import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "guled_erp_format_template.xlsx"
BOLD = 1

ERP_HEADERS = [
    "Sr No.", "Distributor Code", "Customer number", "Account group", "Sales Org", "Name1", "Name2",
    "Street/House number", "Street2", "Street3", "Street4", "City", "Postal Code", "Village Code",
    "Village Name", "Country", "Region", "SAP DMS Route", "Route Description", "Language",
    "Telephone", "Mobile phone", "Fax", "E-Mail Address", "Tax Number 1(TIN)",
    "Extra Tax No.(Tax Number 2)", "GST No. Effective Date (DD/MM/YYYY)", "Census No.",
    "Contact Person Name", "Visit Day", "Visit Frequency", "IDMS Customer No.", "Currency",
    "Complete Deliveries", "No of Partial Deliveries", "Delivering Site", "Incoterms", "Incoterms2",
    "Terms of payment", "Global RE", "Description", "India RE", "Description ", "E-Retail",
    "India Sub RE", "Description  ", "SalesRep", "SalesRep Name", "County Code", "City Name",
    "Subsidy Criteria", "Sales District", "Sales Region", "Town", "Holiday", "Asset", "PAN Number",
    "GST No.(Tax Number 3)", "Path", "Longitude", "Latitude", "CHAR05", "Block/Unblock",
]

EXAMPLE_ROW = [
    1, "TZ01", "TZC0041404", "TZCU", "TZ99", "Adof 2 shop", "", "46R3+PJP, Dar es Salaam", "", "",
    "", "DARESSALAAM", "1874", "", "", "Tanzania", "", "TZR0000174", 'KARAKATA "A"', "English", "",
    "0713998734", "", "", "", "", "", "", "", "Saturday", "Flag is Not Set", "", "TZS", "", 0,
    "TZ01", "", "", "Z030", "DUK", "Duka", "DUK", "Duka", "", "DUK", "Duka", "TZS0000033",
    "SILAS TEREWAEL MMARY", "", "", "", "", "", "", "", "", "", "", "", "", "39.20710020000",
    "-6.84982090000", "False", "Unblock",
]

NOTES = [
    ["HOW TO USE THIS SHEET"],
    ["1. Your ERP export already has these columns — export it and upload as .xlsx, .csv or .tsv."],
    ["2. Keep the header row exactly as row 1. You may delete this notes sheet."],
    ["3. Empty cells are allowed — blanks never erase data already saved in Guled."],
    ["4. Customers are matched by 'Customer number' — uploading again UPDATES instead of duplicating."],
    ["5. 'Route Description' creates the delivery route automatically; 'SalesRep Name' creates the DSR."],
    ["6. 'Block/Unblock' set to 'Block' imports the customer as inactive."],
    ["7. Longitude + Latitude become a Google Maps link on the customer card."],
    ["8. Terms of payment like Z030 becomes 30-day terms."],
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
    header_row = ERP_HEADERS
    example = EXAMPLE_ROW
    width_map = {col_letter(ERP_HEADERS.index(h) + 1): (22 if len(h) > 18 else 14) for h in ERP_HEADERS}
    width_map["F"] = 26
    width_map["S"] = 20
    data_rows = [header_row, example]
    sheets = [
        ("Customer data", sheet_xml(data_rows, width_map)),
        ("READ ME", sheet_xml(NOTES, {"A": 100})),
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
