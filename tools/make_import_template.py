#!/usr/bin/env python3
"""Generate the Guled Credit Management Excel workbooks.

1. guled_initial_data_template.xlsx — starter workbook (everything incl. opening balances)
2. guled_master_data_template.xlsx  — master data (customers, routes, DSRs, supervisor logins)
3. guled_demo_data.xlsx             — Dar es Salaam demo dataset for testing

Standard library only. Re-run after changing columns; headers must match server.py
importer (_pick keys) exactly.
"""
from __future__ import annotations

import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "guled_initial_data_template.xlsx"

BOLD = 1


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


def sheet_xml(rows: list[list], widths: dict[str, float], validations: list[dict] | None = None) -> str:
    row_xml = []
    for r, row in enumerate(rows, start=1):
        cells = "".join(cell(f"{col_letter(c)}{r}", value, BOLD if r == 1 else 0)
                        for c, value in enumerate(row, start=1))
        row_xml.append(f'<row r="{r}">{cells}</row>')
    col_count = max((len(row) for row in rows), default=1)
    cols = "".join(f'<col min="{i}" max="{i}" width="{widths.get(col_letter(i), 14)}" customWidth="1"/>'
                   for i in range(1, col_count + 1))
    validations_xml = ""
    if validations:
        items = "".join(
            f'<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" '
            f'sqref="{v["sqref"]}"><formula1>"{escape(v["list"])}"</formula1>'
            f'</dataValidation>'
            for v in validations)
        validations_xml = f'<dataValidations count="{len(validations)}">{items}</dataValidations>'
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        f'<cols>{cols}</cols>'
        f'<sheetData>{"".join(row_xml)}</sheetData>'
        f'{validations_xml}'
        '</worksheet>'
    )


STYLES = (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>'
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>'
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill></fills>'
    '<borders count="1"><border/></borders>'
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    '<cellXfs count="2">'
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
    '</cellXfs>'
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
    '</styleSheet>'
)

DAR_GROUPS = "Retail,Wholesale,Distributor,VIP"
YESNO = "Yes,No"


def _readme(rows: list[list]) -> list[list]:
    return rows


STARTER_README: list[list] = [
    ["GULED CREDIT MANAGEMENT — STARTER DATA WORKBOOK"],
    [""],
    ["For the office/admin. Fill these sheets once from your paper records, then import:"],
    ["sign in as Super Admin or Admin → Receivables → Import → Excel workbook (.xlsx)."],
    ["Delete every '(example — delete)' row before importing. Keep the grey header rows."],
    [""],
    ["HOW THE SHEETS WORK TOGETHER"],
    ["1. Delivery Men — create your routes first (one row per delivery route)."],
    ["2. Salesmen — your DSR field sellers."],
    ["3. Assignments — pair each DSR with the route(s) he works on."],
    ["4. Customers — full details plus their route and DSR (recommended: they pre-fill invoices"],
    ["   and each route team only sees its own customers)."],
    ["5. Receivables — the money owed to you. Balance is optional: leave it blank and the app"],
    ["   computes Amount minus Paid. Mark old paper debts with Opening Balance = Yes."],
    [""],
    ["RULES"],
    ["• Names must match EXACTLY between sheets (Kariakoo Shop in Customers = Kariakoo Shop in Receivables)."],
    ["• Dates: type 2026-11-20 or pick from the Excel calendar."],
    ["• Amounts are in TZS."],
    ["• Existing records with the same name are updated, never duplicated — you can re-import"],
    ["  this file any time to correct details."],
    ["• The report after import lists every skipped row with the reason."],
    [""],
    ["EXAMPLES OF WHAT THE COLUMNS DO"],
    ["Receivables row with Paid = full Amount → invoice shows as fully paid."],
    ["Receivables row with partial Paid → shows Partial; collect the rest in the app."],
    ["Receivables row with Opening Balance = Yes → carried debt with its own source date."],
]

STARTER_SHEETS: list = [
    ("READ ME", STARTER_README, {"A": 108}, None),
    ("Delivery Men",
     [["Name", "Phone", "Zone", "Vehicle", "Active"],
      ["Daudi Mnyika (example — delete)", "+255 713 333 4401", "Route A — Kariakoo, Kisutu & Mchikichini", "Van", "Yes"],
      ["Zainab Kilimo (example — delete)", "+255 754 333 4402", "Route B — Sinza, Mbezi & Ubungo", "Motorcycle", "Yes"],
      ["Rajabu Mkumbo (example — delete)", "+255 765 333 4403", "Route C — Tegeta, Kigamboni & Temeke", "Truck", "Yes"]],
     {"A": 30, "B": 18, "C": 40, "D": 13, "E": 9},
     [{"sqref": "E2:E300", "list": YESNO}]),
    ("Salesmen",
     [["Name", "Phone", "Region", "Commission %"],
      ["Juma Mwakalinga (example — delete)", "+255 713 111 2201", "Kariakoo", 5],
      ["Neema Mushi (example — delete)", "+255 754 111 2202", "Sinza & Mbezi", 4.5],
      ["Asha Mrisho (example — delete)", "+255 714 111 2204", "Temeke", 5]],
     {"A": 30, "B": 18, "C": 16, "D": 14}, None),
    ("Assignments",
     [["Salesman", "Delivery Man"],
      ["Juma Mwakalinga (example — delete)", "Daudi Mnyika (example — delete)"],
      ["Neema Mushi (example — delete)", "Zainab Kilimo (example — delete)"],
      ["Asha Mrisho (example — delete)", "Rajabu Mkumbo (example — delete)"],
      ["Asha Mrisho (example — delete)", "Daudi Mnyika (example — delete)"]],
     {"A": 30, "B": 30}, None),
    ("Customers",
     [["Name", "Phone", "Email", "City", "Group", "Credit Limit", "Terms Days", "Address", "Delivery Route", "DSR Salesman"],
      ["Kariakoo Wholesale (example — delete)", "+255 713 200 1001", "kariakoo@example.com", "Ilala, Dar es Salaam", "Wholesale", 5000000, 45, "Congo Street, Kariakoo", "Daudi Mnyika (example — delete)", "Juma Mwakalinga (example — delete)"],
      ["Msasani Pharmacy (example — delete)", "+255 714 200 1005", "msasani@example.com", "Kinondoni, Dar es Salaam", "VIP", 2500000, 60, "Toure Drive, Msasani", "Zainab Kilimo (example — delete)", "Neema Mushi (example — delete)"],
      ["Mbagala Salon Supplies (example — delete)", "+255 714 200 1014", "", "Temeke, Dar es Salaam", "Retail", 180000, 30, "Mandela Road, Mbagala", "Rajabu Mkumbo (example — delete)", "Asha Mrisho (example — delete)"]],
     {"A": 30, "B": 18, "C": 24, "D": 22, "E": 13, "F": 13, "G": 12, "H": 26, "I": 30, "J": 30},
     [{"sqref": "E2:E300", "list": DAR_GROUPS}]),
    ("Receivables",
     [["Invoice", "Customer", "Salesman", "Delivery Man", "Amount", "Paid", "Balance", "Due Date", "Date", "Reference", "Notes", "Opening Balance", "Source Date"],
      ["INV-0001", "Kariakoo Wholesale (example — delete)", "Juma Mwakalinga (example — delete)", "Daudi Mnyika (example — delete)", 850000, 850000, 0, "2026-12-05", "2026-11-10", "PO-77", "Paid in full example", "No", ""],
      ["INV-0002", "Msasani Pharmacy (example — delete)", "Neema Mushi (example — delete)", "Zainab Kilimo (example — delete)", 620000, 240000, 380000, "2026-11-25", "2026-10-20", "PO-78", "Partial payment example", "No", ""],
      ["OPEN-0001", "Mbagala Salon Supplies (example — delete)", "Asha Mrisho (example — delete)", "Rajabu Mkumbo (example — delete)", 500000, 200000, 300000, "2026-11-10", "2026-01-01", "", "Opening balance example — old paper debt", "Yes", "2025-12-31"]],
     {"A": 12, "B": 30, "C": 26, "D": 26, "E": 11, "F": 11, "G": 11, "H": 13, "I": 13, "J": 10, "K": 30, "L": 15, "M": 13},
     [{"sqref": "L2:L500", "list": YESNO}]),
]

MASTER_README: list[list] = [
    ["GULED CREDIT MANAGEMENT — MASTER DATA WORKBOOK"],
    [""],
    ["For the office/admin. Master data = WHO works here and WHO buys from us:"],
    ["routes, DSRs, customers with their routes, and supervisor logins."],
    ["Import any time: sign in as Super Admin or Admin → Receivables → Import → Excel workbook."],
    [""],
    ["SHEETS AND WHO THEY CREATE"],
    ["Delivery Men — one row per delivery route."],
    ["Salesmen — DSR field sellers, with their Dar es Salaam area."],
    ["Assignments — which DSR works on which route (a DSR may appear on several routes)."],
    ["Customers — full details + Delivery Route + DSR Salesman. Route and DSR are optional but"],
    ["   recommended: new invoices pre-fill and each route team only sees its own customers."],
    ["Supervisors — creates real supervisor LOGINS. Password at least 12 characters; the"],
    ["   supervisor must change it at first sign-in. Team Routes = comma-separated route names."],
    ["Receivables — optional here. Leave empty for profiles only; use the starter workbook"],
    ["   or the app itself for money owed."],
    [""],
    ["RULES"],
    ["• Names must match EXACTLY between sheets."],
    ["• Re-importing updates existing records by name/username — no duplicates."],
    ["• Username: lowercase, 3-40 characters, no spaces (e.g. sup.kariakoo)."],
    ["• A skipped-row report appears after import with the reason for every problem."],
]

MASTER_SHEETS: list = [
    ("READ ME", MASTER_README, {"A": 105}, None),
    ("Delivery Men",
     [["Name", "Phone", "Zone", "Vehicle", "Active"],
      ["Daudi Mnyika (example — delete)", "+255 713 333 4401", "Route A — Kariakoo, Kisutu & Mchikichini", "Van", "Yes"],
      ["Zainab Kilimo (example — delete)", "+255 754 333 4402", "Route B — Sinza, Mbezi & Ubungo", "Motorcycle", "Yes"],
      ["Rajabu Mkumbo (example — delete)", "+255 765 333 4403", "Route C — Tegeta, Kigamboni & Temeke", "Truck", "Yes"]],
     {"A": 30, "B": 18, "C": 40, "D": 13, "E": 9},
     [{"sqref": "E2:E300", "list": YESNO}]),
    ("Salesmen",
     [["Name", "Phone", "Region", "Commission %"],
      ["Juma Mwakalinga (example — delete)", "+255 713 111 2201", "Kariakoo", 5],
      ["Neema Mushi (example — delete)", "+255 754 111 2202", "Sinza & Mbezi", 4.5],
      ["Salum Juma (example — delete)", "+255 765 111 2203", "Tegeta & Kigamboni", 6],
      ["Asha Mrisho (example — delete)", "+255 714 111 2204", "Temeke", 5]],
     {"A": 30, "B": 18, "C": 18, "D": 14}, None),
    ("Assignments",
     [["Salesman", "Delivery Man"],
      ["Juma Mwakalinga (example — delete)", "Daudi Mnyika (example — delete)"],
      ["Neema Mushi (example — delete)", "Zainab Kilimo (example — delete)"],
      ["Salum Juma (example — delete)", "Rajabu Mkumbo (example — delete)"],
      ["Asha Mrisho (example — delete)", "Rajabu Mkumbo (example — delete)"],
      ["Asha Mrisho (example — delete)", "Daudi Mnyika (example — delete)"]],
     {"A": 30, "B": 30}, None),
    ("Customers",
     [["Name", "Phone", "Email", "City", "Group", "Credit Limit", "Terms Days", "Address", "Delivery Route", "DSR Salesman"],
      ["Kariakoo Wholesale (example — delete)", "+255 713 200 1001", "kariakoo@example.com", "Ilala, Dar es Salaam", "Wholesale", 5000000, 45, "Congo Street, Kariakoo", "Daudi Mnyika (example — delete)", "Juma Mwakalinga (example — delete)"],
      ["Kisutu Fresh Market (example — delete)", "+255 765 200 1012", "kisutu@example.com", "Ilala, Dar es Salaam", "Retail", 700000, 30, "Kisutu Street", "Daudi Mnyika (example — delete)", "Juma Mwakalinga (example — delete)"],
      ["Msasani Pharmacy (example — delete)", "+255 714 200 1005", "msasani@example.com", "Kinondoni, Dar es Salaam", "VIP", 2500000, 60, "Toure Drive, Msasani", "Zainab Kilimo (example — delete)", "Neema Mushi (example — delete)"]],
     {"A": 30, "B": 18, "C": 24, "D": 22, "E": 13, "F": 13, "G": 12, "H": 26, "I": 30, "J": 30},
     [{"sqref": "E2:E300", "list": DAR_GROUPS}]),
    ("Supervisors",
     [["Username", "Full Name", "Password", "Team Routes"],
      ["sup.citycentre", "City Centre Supervisor (example — delete this row)", "ChangeMe!2026Secure", "Daudi Mnyika (example — delete)"],
      ["sup.kinondoni", "Kinondoni Supervisor (example — delete this row)", "ChangeMe!2026Secure", "Zainab Kilimo (example — delete), Daudi Mnyika (example — delete)"]],
     {"A": 20, "B": 44, "C": 20, "D": 62}, None),
    ("Receivables",
     [["Invoice", "Customer", "Salesman", "Delivery Man", "Amount", "Paid", "Balance", "Due Date", "Date", "Reference", "Notes", "Opening Balance", "Source Date"]],
     {"A": 12, "B": 30, "C": 26, "D": 26, "E": 11, "F": 11, "G": 11, "H": 13, "I": 13, "J": 10, "K": 26, "L": 15, "M": 13},
     [{"sqref": "L2:L500", "list": YESNO}]),
]

DEMO_CUSTOMERS: list[list] = [
    ["Kariakoo Wholesale", "+255 713 200 1001", "kariakoo@example.com", "Ilala, Dar es Salaam", "Wholesale", 5000000, 45, "Congo Street, Kariakoo", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Mchikichini Mini Mart", "+255 713 200 1002", "", "Ilala, Dar es Salaam", "Retail", 400000, 30, "Mchikichini Street", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Mbezi Electronics", "+255 754 200 1003", "mbezi@example.com", "Kinondoni, Dar es Salaam", "Retail", 1500000, 30, "Mbezi Beach Road", "Zainab Kilimo", "Neema Mushi"],
    ["Sinza Grocers", "+255 765 200 1004", "sinza@example.com", "Kinondoni, Dar es Salaam", "Retail", 800000, 30, "Sinza Mori Road", "Zainab Kilimo", "Neema Mushi"],
    ["Msasani Pharmacy", "+255 714 200 1005", "", "Kinondoni, Dar es Salaam", "VIP", 2500000, 60, "Toure Drive, Msasani", "Zainab Kilimo", "Neema Mushi"],
    ["Tandale Hardware", "+255 713 200 1006", "tandale@example.com", "Kinondoni, Dar es Salaam", "Wholesale", 1200000, 30, "Tandale Street, Manzese", "Zainab Kilimo", "Neema Mushi"],
    ["Kigamboni Bakery", "+255 768 200 1007", "", "Kigamboni, Dar es Salaam", "Retail", 300000, 15, "Kigamboni Ferry Road", "Rajabu Mkumbo", "Salum Juma"],
    ["Tegeta Uniforms", "+255 713 200 1008", "tegeta@example.com", "Kinondoni, Dar es Salaam", "Distributor", 900000, 30, "Bagamoyo Road, Tegeta", "Rajabu Mkumbo", "Salum Juma"],
    ["Bagamoyo Farm Supply", "+255 769 200 1009", "", "Bagamoyo, Pwani", "Wholesale", 600000, 30, "Bagamoyo Town", "Rajabu Mkumbo", "Salum Juma"],
    ["Kinondoni Spare Parts", "+255 754 200 1010", "kinondoni@example.com", "Kinondoni, Dar es Salaam", "Retail", 500000, 30, "Kinondoni Road", "Zainab Kilimo", "Neema Mushi"],
    ["Ubungo Books", "+255 713 200 1011", "", "Kinondoni, Dar es Salaam", "Retail", 200000, 30, "Sam Nujoma Road, Ubungo", "Zainab Kilimo", "Neema Mushi"],
    ["Kisutu Fresh Market", "+255 765 200 1012", "kisutu@example.com", "Ilala, Dar es Salaam", "Retail", 700000, 30, "Kisutu Street", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Temeke Timber", "+255 768 200 1013", "", "Temeke, Dar es Salaam", "Wholesale", 1000000, 30, "Nyerere Road, Temeke", "Rajabu Mkumbo", "Asha Mrisho"],
    ["Mbagala Salon Supplies", "+255 714 200 1014", "mbagala@example.com", "Temeke, Dar es Salaam", "Retail", 180000, 30, "Mandela Road, Mbagala", "Rajabu Mkumbo", "Asha Mrisho"],
    ["Kurasini Fuel Depot", "+255 713 200 1015", "", "Temeke, Dar es Salaam", "Distributor", 3000000, 45, "Kurasini Port Road", "Rajabu Mkumbo", "Asha Mrisho"],
    # --- Route A additions (Daudi Mnyika)
    ["Mchikichini Fabrics", "+255 713 300 2001", "fabrics@example.com", "Ilala, Dar es Salaam", "Retail", 350000, 30, "Mchikichini Street", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Kariakoo Spare Parts", "+255 713 300 2002", "", "Ilala, Dar es Salaam", "Wholesale", 900000, 30, "India Street, Kariakoo", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Congo Street Electronics", "+255 765 300 2003", "congo@example.com", "Ilala, Dar es Salaam", "Retail", 600000, 30, "Congo Street", "Daudi Mnyika", "Asha Mrisho"],
    ["Kisutu Butchery", "+255 714 300 2004", "", "Ilala, Dar es Salaam", "Retail", 250000, 15, "Kisutu Street", "Daudi Mnyika", "Juma Mwakalinga"],
    ["Rwesco Appliances", "+255 713 300 2005", "rwesco@example.com", "Ilala, Dar es Salaam", "Distributor", 1500000, 45, "Swahili Street, Kariakoo", "Daudi Mnyika", "Asha Mrisho"],
    ["Mchikichini Salon", "+255 768 300 2006", "", "Ilala, Dar es Salaam", "Retail", 180000, 30, "Mchikichini", "Daudi Mnyika", "Asha Mrisho"],
    ["Kariakoo Hardware Depot", "+255 754 300 2007", "hardware@example.com", "Ilala, Dar es Salaam", "Wholesale", 1100000, 30, "Tenkel Street, Kariakoo", "Daudi Mnyika", "Juma Mwakalinga"],
    # --- Route B additions (Zainab Kilimo)
    ["Sinza Pharmacy Plus", "+255 754 300 2008", "", "Kinondoni, Dar es Salaam", "Retail", 400000, 30, "Sinza Mori", "Zainab Kilimo", "Neema Mushi"],
    ["Mbezi Furniture Centre", "+255 765 300 2009", "furniture@example.com", "Kinondoni, Dar es Salaam", "Wholesale", 1000000, 30, "Mbezi Beach Road", "Zainab Kilimo", "Neema Mushi"],
    ["Ubungo Light Industries", "+255 713 300 2010", "uli@example.com", "Kinondoni, Dar es Salaam", "Distributor", 2000000, 45, "Ubungo Industrial Area", "Zainab Kilimo", "Asha Mrisho"],
    ["Sinza Milk Distributors", "+255 714 300 2011", "", "Kinondoni, Dar es Salaam", "Retail", 320000, 15, "Sinza Kiburugwa", "Zainab Kilimo", "Neema Mushi"],
    ["Mbezi Construction Supply", "+255 768 300 2012", "mcs@example.com", "Kinondoni, Dar es Salaam", "Wholesale", 1200000, 30, "New Bagamoyo Road", "Zainab Kilimo", "Asha Mrisho"],
    ["Kinondoni Flower Shop", "+255 713 300 2013", "", "Kinondoni, Dar es Salaam", "Retail", 150000, 30, "Kinondoni Road", "Zainab Kilimo", "Neema Mushi"],
    ["Ubungo Electronics Plaza", "+255 765 300 2014", "uep@example.com", "Kinondoni, Dar es Salaam", "Retail", 550000, 30, "Sam Nujoma Road", "Zainab Kilimo", "Neema Mushi"],
    # --- Route C additions (Rajabu Mkumbo)
    ["Tegeta Auto Spares", "+255 765 300 2015", "", "Kinondoni, Dar es Salaam", "Retail", 450000, 30, "Bagamoyo Road, Tegeta", "Rajabu Mkumbo", "Salum Juma"],
    ["Kigamboni Fish Suppliers", "+255 768 300 2016", "fish@example.com", "Kigamboni, Dar es Salaam", "Wholesale", 700000, 30, "Kigamboni Ferry", "Rajabu Mkumbo", "Salum Juma"],
    ["Temeke Steel Works", "+255 713 300 2017", "steel@example.com", "Temeke, Dar es Salaam", "Wholesale", 1800000, 30, "Nyerere Road, Temeke", "Rajabu Mkumbo", "Asha Mrisho"],
    ["Tegeta Poultry Farm", "+255 754 300 2018", "", "Kinondoni, Dar es Salaam", "Retail", 280000, 15, "Tegeta", "Rajabu Mkumbo", "Salum Juma"],
    ["Kurasini Packaging Co", "+255 714 300 2019", "pack@example.com", "Temeke, Dar es Salaam", "Distributor", 1600000, 45, "Kurasini Port Road", "Rajabu Mkumbo", "Asha Mrisho"],
    ["Temeke Footwear Centre", "+255 713 300 2020", "", "Temeke, Dar es Salaam", "Retail", 220000, 30, "Temeke Street", "Rajabu Mkumbo", "Salum Juma"],
    ["Kigamboni Ferry Mart", "+255 768 300 2021", "", "Kigamboni, Dar es Salaam", "Retail", 130000, 30, "Kigamboni Ferry Road", "Rajabu Mkumbo", "Salum Juma"],
]
DEMO_SALESMEN: list[list] = [
    ["Juma Mwakalinga", "+255 713 111 2201", "Kariakoo", 5],
    ["Neema Mushi", "+255 754 111 2202", "Sinza & Mbezi", 4.5],
    ["Salum Juma", "+255 765 111 2203", "Tegeta & Kigamboni", 6],
    ["Asha Mrisho", "+255 714 111 2204", "Temeke", 5],
]
DEMO_DELIVERY: list[list] = [
    ["Daudi Mnyika", "+255 713 333 4401", "Route A — Kariakoo, Kisutu & Mchikichini", "Van", "Yes"],
    ["Zainab Kilimo", "+255 754 333 4402", "Route B — Sinza, Mbezi & Ubungo", "Motorcycle", "Yes"],
    ["Rajabu Mkumbo", "+255 765 333 4403", "Route C — Tegeta, Kigamboni & Temeke", "Truck", "Yes"],
]
DEMO_ASSIGNMENTS: list[list] = [
    ["Juma Mwakalinga", "Daudi Mnyika"],
    ["Neema Mushi", "Zainab Kilimo"],
    ["Salum Juma", "Rajabu Mkumbo"],
    ["Asha Mrisho", "Daudi Mnyika"],
    ["Asha Mrisho", "Rajabu Mkumbo"],
    ["Asha Mrisho", "Zainab Kilimo"],
]
DEMO_RECEIVABLES: list[list] = [
    # Invoice, Customer, Salesman, Delivery, Amount, Paid, Balance, Due, Date, Reference, Notes, Opening, Source Date
    ["INV-1001", "Kariakoo Wholesale", "Juma Mwakalinga", "Daudi Mnyika", 850000, 850000, 0, "2026-12-05", "2026-11-10", "PO-77", "TV order — fully paid", "No", ""],
    ["INV-1002", "Mchikichini Mini Mart", "Juma Mwakalinga", "Daudi Mnyika", 620000, 240000, 380000, "2026-11-25", "2026-10-20", "PO-78", "Monthly restock — partial", "No", ""],
    ["INV-1003", "Mbezi Electronics", "Neema Mushi", "Zainab Kilimo", 150000, 0, 150000, "2026-12-10", "2026-11-18", "", "Fresh order — nothing paid yet", "No", ""],
    ["INV-1004", "Sinza Grocers", "Neema Mushi", "Zainab Kilimo", 480000, 180000, 300000, "2026-12-01", "2026-11-05", "PO-80", "", "No", ""],
    ["INV-1005", "Msasani Pharmacy", "Salum Juma", "Rajabu Mkumbo", 900000, 900000, 0, "2026-12-15", "2026-11-22", "PO-81", "Medicine bulk — fully paid", "No", ""],
    ["INV-1006", "Tandale Hardware", "Salum Juma", "Rajabu Mkumbo", 350000, 100000, 250000, "2026-11-20", "2026-10-15", "", "Tools — overdue", "No", ""],
    ["INV-1007", "Kigamboni Bakery", "Asha Mrisho", "Daudi Mnyika", 210000, 60000, 150000, "2026-12-20", "2026-11-25", "", "Flour and sugar", "No", ""],
    ["OPEN-2001", "Tegeta Uniforms", "Asha Mrisho", "Daudi Mnyika", 500000, 200000, 300000, "2026-11-10", "2026-01-01", "", "Carried from paper sheet", "Yes", "2025-12-31"],
    ["OPEN-2002", "Bagamoyo Farm Supply", "Asha Mrisho", "Rajabu Mkumbo", 275000, 0, 275000, "2026-12-28", "2026-01-01", "", "Carried from paper sheet", "Yes", "2025-12-31"],
    ["INV-1008", "Kinondoni Spare Parts", "Salum Juma", "Rajabu Mkumbo", 155000, 155000, 0, "2026-12-08", "2026-11-12", "", "Fully paid", "No", ""],
    ["INV-1009", "Ubungo Books", "Juma Mwakalinga", "Daudi Mnyika", 95000, 35000, 60000, "2026-11-28", "2026-10-28", "", "School books — overdue", "No", ""],
    ["INV-1010", "Kisutu Fresh Market", "Neema Mushi", "Zainab Kilimo", 320000, 320000, 0, "2026-12-12", "2026-11-14", "", "Fully paid", "No", ""],
    ["INV-1011", "Temeke Timber", "Salum Juma", "Rajabu Mkumbo", 200000, 50000, 150000, "2026-12-18", "2026-11-21", "", "", "No", ""],
    ["INV-1012", "Mbagala Salon Supplies", "Asha Mrisho", "Zainab Kilimo", 120000, 120000, 0, "2026-12-06", "2026-11-08", "", "Fully paid", "No", ""],
    ["INV-1013", "Kurasini Fuel Depot", "Juma Mwakalinga", "Daudi Mnyika", 680000, 300000, 380000, "2026-12-22", "2026-11-24", "PO-90", "Fuel drums", "No", ""],
    ["INV-1014", "Mchikichini Fabrics", "Juma Mwakalinga", "Daudi Mnyika", 180000, 80000, 100000, "2026-12-10", "2026-11-12", "", "Fabric order", "No", ""],
    ["INV-1015", "Kariakoo Spare Parts", "Juma Mwakalinga", "Daudi Mnyika", 420000, 420000, 0, "2026-12-02", "2026-11-08", "PO-91", "Fully paid", "No", ""],
    ["INV-1016", "Sinza Pharmacy Plus", "Neema Mushi", "Zainab Kilimo", 260000, 260000, 0, "2026-12-14", "2026-11-16", "", "Fully paid", "No", ""],
    ["INV-1017", "Mbezi Furniture Centre", "Neema Mushi", "Zainab Kilimo", 540000, 190000, 350000, "2026-11-24", "2026-10-30", "PO-92", "Overdue partial", "No", ""],
    ["INV-1018", "Tegeta Auto Spares", "Salum Juma", "Rajabu Mkumbo", 330000, 0, 330000, "2026-11-18", "2026-10-28", "", "Overdue unpaid", "No", ""],
    ["INV-1019", "Kigamboni Fish Suppliers", "Salum Juma", "Rajabu Mkumbo", 150000, 150000, 0, "2026-12-16", "2026-11-17", "", "Fully paid", "No", ""],
    ["INV-1020", "Temeke Steel Works", "Asha Mrisho", "Rajabu Mkumbo", 780000, 250000, 530000, "2026-11-15", "2026-10-22", "PO-93", "Overdue partial", "No", ""],
    ["INV-1021", "Rwesco Appliances", "Asha Mrisho", "Daudi Mnyika", 95000, 0, 95000, "2026-12-19", "2026-11-19", "", "Fresh order", "No", ""],
    ["INV-1022", "Congo Street Electronics", "Asha Mrisho", "Daudi Mnyika", 120000, 120000, 0, "2026-12-07", "2026-11-09", "", "Fully paid", "No", ""],
]

DEMO_SHEETS: list = [
    ("Customers",
     [["Name", "Phone", "Email", "City", "Group", "Credit Limit", "Terms Days", "Address", "Delivery Route", "DSR Salesman"]] + DEMO_CUSTOMERS,
     {"A": 24, "B": 18, "C": 24, "D": 22, "E": 13, "F": 13, "G": 12, "H": 30, "I": 16, "J": 18}, None),
    ("Salesmen", [["Name", "Phone", "Region", "Commission %"]] + DEMO_SALESMEN,
     {"A": 20, "B": 18, "C": 18, "D": 14}, None),
    ("Delivery Men", [["Name", "Phone", "Zone", "Vehicle", "Active"]] + DEMO_DELIVERY,
     {"A": 16, "B": 18, "C": 40, "D": 13, "E": 9}, None),
    ("Assignments", [["Salesman", "Delivery Man"]] + DEMO_ASSIGNMENTS,
     {"A": 18, "B": 16}, None),
    ("Receivables",
     [["Invoice", "Customer", "Salesman", "Delivery Man", "Amount", "Paid", "Balance", "Due Date", "Date", "Reference", "Notes", "Opening Balance", "Source Date"]] + DEMO_RECEIVABLES,
     {"A": 11, "B": 24, "C": 17, "D": 16, "E": 10, "F": 10, "G": 10, "H": 12, "I": 12, "J": 9, "K": 30, "L": 9, "M": 12},
     [{"sqref": "L2:L50", "list": YESNO}]),
]


def content_types(count: int) -> str:
    overrides = "".join(
        f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        for i in range(1, count + 1))
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
        f'{overrides}</Types>'
    )


def write_workbook(path: Path, sheets: list) -> None:
    names = [name for name, _, _, _ in sheets]
    workbook = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets>' + "".join(
            f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>'
            for i, name in enumerate(names, start=1)) + '</sheets></workbook>'
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(
            f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
            for i in range(1, len(names) + 1))
        + f'<Relationship Id="rId{len(names) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        + '</Relationships>'
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        '</Relationships>'
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types(len(names)))
        zf.writestr("_rels/.rels", root_rels)
        zf.writestr("xl/workbook.xml", workbook)
        zf.writestr("xl/_rels/workbook.xml.rels", rels)
        zf.writestr("xl/styles.xml", STYLES)
        for i, (_, rows, widths, validations) in enumerate(sheets, start=1):
            zf.writestr(f"xl/worksheets/sheet{i}.xml", sheet_xml(rows, widths, validations))
    print(f"Wrote {path} ({path.stat().st_size} bytes, {len(names)} sheets)")


def build() -> None:
    write_workbook(OUT, STARTER_SHEETS)


def build_demo() -> None:
    write_workbook(OUT.parent / "guled_demo_data.xlsx", DEMO_SHEETS)


def build_master() -> None:
    write_workbook(OUT.parent / "guled_master_data_template.xlsx", MASTER_SHEETS)


if __name__ == "__main__":
    build()
    build_demo()
    build_master()
