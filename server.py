#!/usr/bin/env python3
"""Guled Credit Management: authenticated, scoped SQLite web service."""
from __future__ import annotations

import base64
import csv
import gzip
import hashlib
import hmac
import http.cookies
import io
import json
import math
import mimetypes
import os
import re
import secrets
import sqlite3
import ssl
import sys
import threading
import time
import uuid
import zipfile
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parent
DEFAULT_DB = Path.home() / ".local" / "share" / "guled_credit_management" / "guled_credit_management.sqlite3"
DB_PATH = Path(os.environ.get("GCM_DB", DEFAULT_DB)).expanduser()
SESSION_SECONDS = 12 * 60 * 60
PASSWORD_MIN = 12
COOKIE_NAME = "gcm_session"
COLLECTIONS = {"rcv", "cust", "sales", "deli", "assign", "pay", "audit", "short"}
SHORTAGE_CATEGORIES = {"not_delivered", "lost", "counting", "damaged_goods", "other"}
SHORTAGE_STATUSES = {"open", "recovered", "written_off"}
ROLES = {"super_admin", "admin", "sales_manager", "supervisor", "deliveryman", "salesman", "customer"}
PAGE_KEYS = {"dashboard", "receivables", "customers", "salesmen", "deliverymen", "routes", "aging", "payments", "statements", "reports", "audit", "users", "settings"}
DEFAULT_ROLE_POLICIES = {
    "super_admin": {"editEnabled": True, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": True, "pages": sorted(PAGE_KEYS)},
    "admin": {"editEnabled": True, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": True, "pages": sorted(PAGE_KEYS)},
    "sales_manager": {"editEnabled": True, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": True, "pages": sorted({"dashboard", "receivables", "customers", "salesmen", "deliverymen", "routes", "aging", "payments", "statements", "reports"})},
    "supervisor": {"editEnabled": False, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": True, "pages": sorted({"dashboard", "receivables", "payments", "statements", "reports", "routes", "settings"})},
    "deliveryman": {"editEnabled": False, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": False, "pages": sorted({"dashboard", "receivables", "payments", "statements", "settings"})},
    "salesman": {"editEnabled": False, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": False, "pages": sorted({"dashboard", "receivables", "payments", "statements", "settings"})},
    "customer": {"editEnabled": False, "editWindowDays": 0, "reportRangeDays": 0, "customerStatements": True, "pages": sorted({"dashboard", "statements", "settings"})},
}
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}
LOGIN_FAILURES: dict[str, list[float]] = {}
LOGIN_IP_FAILURES: dict[str, list[float]] = {}
# Fixed salt so unknown usernames burn the same scrypt cost as real ones (no user enumeration by timing).
DUMMY_SALT = secrets.token_hex(16)

DEFAULT_APP_CONFIG = {
    "currency": "TZS",
    "locale": "en-TZ",
    "dateFormat": "MMM d, yyyy",
    "itemsPerPage": 10,
    "termsDays": 30,
    "showDecimals": False,
    "paymentMethods": ["Cash", "Mobile Money", "Bank Transfer", "Cheque", "Credit Card"],
    "customerGroups": ["Retail", "Wholesale", "Distributor", "VIP"],
    "vehicleTypes": ["Motorcycle", "Van", "Truck", "Bicycle"],
    "regions": ["Kariakoo", "Kisutu", "Mchikichini", "Sinza", "Mbezi", "Msasani", "Kinondoni", "Ubungo", "Tandale", "Buguruni", "Temeke", "Kigamboni", "Tegeta", "Mbagala", "Mikocheni", "Kurasini"],
    "agingBuckets": [30, 60, 90],
    "shortageReasons": ["Collected but not delivered", "Lost or stolen", "Counting error", "Damaged or missing goods", "Other responsibility failure"],
    "dashboardPanels": ["team", "dsr", "trend", "deliChart", "statusChart", "agingChart", "topCustomers", "recent"],
    "dashboardKpis": ["billed", "collected", "outstanding", "overdue", "rate", "context"],
    "dashboardDefaultRange": "all",
}
DASHBOARD_PANEL_IDS = {"team", "dsr", "trend", "deliChart", "statusChart", "agingChart", "topCustomers", "recent"}
DASHBOARD_KPI_IDS = {"billed", "collected", "outstanding", "overdue", "rate", "context"}
APP_CONFIG_KEYS = set(DEFAULT_APP_CONFIG)
OPTION_LIST_KEYS = {"paymentMethods", "customerGroups", "vehicleTypes", "regions", "shortageReasons"}
MAX_IMPORT_BYTES = 6 * 1024 * 1024
MAX_ERP_IMPORT_BYTES = 25 * 1024 * 1024


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def valid_customer_name(value) -> bool:
    name = str(value or "").strip()
    if not name:
        return False
    if re.fullmatch(r"unknown(?:\s+customer)?", name, re.IGNORECASE):
        return False
    if re.match(r"^unlabel(?:led|ed)\b", name, re.IGNORECASE):
        return False
    return True


def new_id(prefix: str = "u") -> str:
    return prefix + uuid.uuid4().hex[:18]


def connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if DB_PATH == DEFAULT_DB:
        try:
            os.chmod(DB_PATH.parent, 0o700)
        except OSError:
            pass
    db = sqlite3.connect(DB_PATH, timeout=20, isolation_level=None)
    try:
        os.chmod(DB_PATH, 0o600)
    except OSError:
        pass
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA busy_timeout = 20000")
    return db


@contextmanager
def db_connection():
    db = connect()
    try:
        yield db
    finally:
        db.close()


def json_dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def payment_age_hours(payment: dict) -> float:
    """Hours since the payment entry was recorded (createdAt, else its date)."""
    raw = str(payment.get("createdAt") or payment.get("date") or "").strip()
    if not raw:
        return 0.0
    try:
        if len(raw) <= 10:
            stamp = datetime.strptime(raw[:10], "%Y-%m-%d").replace(tzinfo=timezone.utc)
        else:
            stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=timezone.utc)
        return max(0.0, (datetime.now(timezone.utc) - stamp).total_seconds() / 3600.0)
    except (ValueError, TypeError):
        return 0.0


PAYMENT_FIELD_WINDOW_HOURS = 48


def canonical_fields(value):
    """Normalize numbers (45000.0 == 45000) so JS round-trips compare equal."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        number = float(value)
        return int(number) if number.is_integer() else round(number, 6)
    if isinstance(value, dict):
        return {key: canonical_fields(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [canonical_fields(item) for item in value]
    return value


_write_counter = {"n": 0}


def _label_text(value) -> str:
    return "" if value is None else str(value)


def mark_dirty() -> None:
    _write_counter["n"] += 1


def audit(db: sqlite3.Connection, user: dict | None, action: str, entity: str, entity_id: str, details: str) -> None:
    mark_dirty()
    if user:
        try:
            user_name = user["full_name"]
        except (KeyError, IndexError):
            user_name = user.get("fullName", "User")
    else:
        user_name = "System"
    item = {
        "id": new_id("a"), "action": action, "entity": entity, "entityId": entity_id,
        "details": str(details)[:500], "user": user_name,
        "userId": (user.get("id") or user.get("userId")) if user else "",
        "role": user.get("role", "system") if user else "system",
        "severity": "alert" if action in {"login_failed", "access_denied", "delete", "clear", "restore", "password_reset", "role_change", "account_disabled"} else "normal",
        "timestamp": now_iso(),
    }
    db.execute("INSERT INTO records(collection,id,payload) VALUES('audit',?,?)", (item["id"], json_dump(item)))


def role_policies(db: sqlite3.Connection) -> dict:
    row = db.execute("SELECT value FROM app_meta WHERE key='role_policies'").fetchone()
    try:
        saved = json.loads(row[0]) if row else {}
    except (TypeError, json.JSONDecodeError):
        saved = {}
    result = json.loads(json.dumps(DEFAULT_ROLE_POLICIES))
    for role, values in (saved.items() if isinstance(saved, dict) else []):
        if role in ROLES and isinstance(values, dict):
            result[role].update({k: v for k, v in values.items() if k in {"editEnabled", "editWindowDays", "reportRangeDays", "customerStatements"}})
            pages = values.get("pages")
            if isinstance(pages, list):
                result[role]["pages"] = sorted(set(pages) & PAGE_KEYS)
    return result


def effective_policy(db: sqlite3.Connection, user: dict, field: str):
    policies = role_policies(db)
    value = user.get(field)
    policy_key = {"editEnabled": "editEnabled", "editWindowDays": "editWindowDays", "reportRangeDays": "reportRangeDays"}[field]
    if value is not None and value != -1:
        return value
    return policies.get(user["role"], DEFAULT_ROLE_POLICIES["customer"])[policy_key]


def effective_pages(db: sqlite3.Connection, user: dict) -> list[str]:
    return role_policies(db).get(user["role"], DEFAULT_ROLE_POLICIES["customer"])["pages"]


def app_config(db: sqlite3.Connection) -> dict:
    """Shared business settings that every signed-in device receives on bootstrap."""
    row = db.execute("SELECT value FROM app_meta WHERE key='app_config'").fetchone()
    config = json.loads(json.dumps(DEFAULT_APP_CONFIG))
    if row:
        try:
            saved = json.loads(row[0])
        except (TypeError, json.JSONDecodeError):
            saved = {}
        if isinstance(saved, dict):
            for key in APP_CONFIG_KEYS:
                if key in saved:
                    config[key] = saved[key]
    # Always guarantee healthy shapes before handing this to clients.
    for key in OPTION_LIST_KEYS:
        if not isinstance(config.get(key), list) or not config[key]:
            config[key] = list(DEFAULT_APP_CONFIG[key])
    config["agingBuckets"] = sorted({int(b) for b in (config.get("agingBuckets") or DEFAULT_APP_CONFIG["agingBuckets"]) if isinstance(b, int) and 1 <= b <= 365}) or list(DEFAULT_APP_CONFIG["agingBuckets"])
    config["itemsPerPage"] = min(200, max(5, int(config.get("itemsPerPage") or 10)))
    config["termsDays"] = min(3650, max(0, int(config.get("termsDays") or 0)))
    config["showDecimals"] = bool(config.get("showDecimals"))
    return config


def sanitize_app_config(incoming, current: dict) -> dict:
    """Validate a partial appConfig update on top of the stored settings."""
    if not isinstance(incoming, dict):
        raise ValueError("Shared settings must be an object.")
    config = json.loads(json.dumps(current))
    changed = []
    for key, value in incoming.items():
        if key not in APP_CONFIG_KEYS:
            continue
        if key == "currency":
            text = re.sub(r"\s+", "", str(value or "")).upper()[:8]
            if re.fullmatch(r"[A-Z]{2,8}", text):
                if text != config["currency"]:
                    changed.append("currency")
                config["currency"] = text
        elif key == "locale":
            text = re.sub(r"\s+", "", str(value or ""))[:20]
            if re.fullmatch(r"[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*", text or ""):
                if text != config["locale"]:
                    changed.append("language format")
                config["locale"] = text
        elif key == "dateFormat":
            text = re.sub(r"\s+", " ", str(value or "")).strip()[:40]
            if text:
                if text != config["dateFormat"]:
                    changed.append("date format")
                config["dateFormat"] = text
        elif key == "itemsPerPage":
            try:
                count = int(value)
            except (TypeError, ValueError):
                raise ValueError("Rows per page must be a number.")
            count = min(200, max(5, count))
            if count != config["itemsPerPage"]:
                changed.append("rows per page")
            config["itemsPerPage"] = count
        elif key == "termsDays":
            try:
                days = int(value)
            except (TypeError, ValueError):
                raise ValueError("Payment terms must be a number of days.")
            days = min(3650, max(0, days))
            if days != config["termsDays"]:
                changed.append("payment terms")
            config["termsDays"] = days
        elif key == "showDecimals":
            flag = bool(value)
            if flag != config["showDecimals"]:
                changed.append("decimal display")
            config["showDecimals"] = flag
        elif key in ("dashboardPanels", "dashboardKpis"):
            allowed = DASHBOARD_PANEL_IDS if key == "dashboardPanels" else DASHBOARD_KPI_IDS
            if isinstance(value, list) and all(str(x) in allowed for x in value):
                clean = [str(x) for x in value if str(x) in allowed]
                if clean != config[key]:
                    changed.append("dashboard layout")
                config[key] = clean
        elif key == "dashboardDefaultRange":
            text = str(value or "").strip()
            if text in ("all", "30", "90"):
                if text != config["dashboardDefaultRange"]:
                    changed.append("dashboard period")
                config["dashboardDefaultRange"] = text
        elif key in OPTION_LIST_KEYS:
            if not isinstance(value, list):
                raise ValueError("Option lists must be lists of text values.")
            items, seen = [], set()
            for raw in value[:60]:
                text = re.sub(r"\s+", " ", str(raw or "")).strip()[:60]
                if text and text.lower() not in seen:
                    seen.add(text.lower())
                    items.append(text)
            if not items:
                raise ValueError("Keep at least one value in each option list.")
            if items != config[key]:
                changed.append(key.replace("paymentMethods", "payment methods").replace("customerGroups", "customer groups").replace("vehicleTypes", "vehicle types").replace("regions", "regions"))
            config[key] = items
        elif key == "agingBuckets":
            if not isinstance(value, list):
                raise ValueError("Aging buckets must be a list of day numbers.")
            buckets = sorted({int(b) for b in value[:6] if isinstance(b, int) and 1 <= b <= 365})
            if not buckets:
                raise ValueError("Keep at least one aging bucket (days).")
            if buckets != config["agingBuckets"]:
                changed.append("aging buckets")
            config["agingBuckets"] = buckets
    return config, changed


XLSX_MAIN_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
XLSX_REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"


_XLSX_COL_CACHE: dict[str, int] = {}


def _xlsx_col_index(ref: str) -> int:
    cached = _XLSX_COL_CACHE.get(ref)
    if cached is not None:
        return cached
    letters = re.match(r"[A-Za-z]+", ref or "A")
    n = 0
    for ch in (letters.group(0) if letters else "A"):
        n = n * 26 + (ord(ch.upper()) - 64)
    index = n - 1
    if len(_XLSX_COL_CACHE) < 16384:  # bounded: plenty for any real sheet width
        _XLSX_COL_CACHE[ref] = index
    return index


def _xlsx_number_text(text: str) -> str:
    try:
        value = float(text)
    except (TypeError, ValueError):
        return text
    if value == int(value) and abs(value) < 1e15:
        return str(int(value))
    return f"{value:g}"


def _xlsx_sheet_rows(xml_bytes: bytes, shared: list[str]) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    rows, header = [], []
    for row in root.iter(f"{XLSX_MAIN_NS}row"):
        cells = {}
        for cell in row.findall(f"{XLSX_MAIN_NS}c"):
            index = _xlsx_col_index(cell.get("r", ""))
            kind = cell.get("t", "")
            text = ""
            if kind == "s":
                node = cell.find(f"{XLSX_MAIN_NS}v")
                if node is not None and node.text and node.text.strip().isdigit() and int(node.text) < len(shared):
                    text = shared[int(node.text)]
            elif kind == "inlineStr":
                node = cell.find(f"{XLSX_MAIN_NS}is")
                if node is not None:
                    text = "".join(t.text or "" for t in node.iter(f"{XLSX_MAIN_NS}t"))
            else:
                node = cell.find(f"{XLSX_MAIN_NS}v")
                if node is not None and node.text is not None:
                    text = _xlsx_number_text(node.text)
            if text:
                cells[index] = str(text).strip()
        if not cells:
            continue
        if not header:
            header = [cells.get(i, "") for i in range(max(cells) + 1)]
            continue
        item = {}
        for i, key in enumerate(header):
            if key and cells.get(i):
                item[key] = cells[i]
        if item:
            rows.append(item)
    return rows


def xlsx_to_sheets(data: bytes) -> dict[str, list[dict]]:
    """Parse an .xlsx workbook into {sheet name: [row dicts]} using the first row as headers."""
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise ValueError("That file is not a valid Excel (.xlsx) workbook.")
    with archive:
        names = set(archive.namelist())
        if "xl/workbook.xml" not in names:
            raise ValueError("This file is not a valid Excel (.xlsx) workbook. Save as .xlsx and try again.")
        shared = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for item in root.findall(f"{XLSX_MAIN_NS}si"):
                shared.append("".join(node.text or "" for node in item.iter(f"{XLSX_MAIN_NS}t")))
        targets = {}
        if "xl/_rels/workbook.xml.rels" in names:
            for rel in ET.fromstring(archive.read("xl/_rels/workbook.xml.rels")):
                targets[rel.get("Id")] = rel.get("Target", "")
        sheets = {}
        for sheet in ET.fromstring(archive.read("xl/workbook.xml")).iter(f"{XLSX_MAIN_NS}sheet"):
            name = str(sheet.get("name") or "")
            rid = sheet.get(f"{XLSX_REL_NS}id") or ""
            target = targets.get(rid, "")
            if not name or not target:
                continue
            path = target.lstrip("/") if target.startswith("/") else "xl/" + target.lstrip("/")
            if path not in names:
                continue
            sheets[name] = _xlsx_sheet_rows(archive.read(path), shared)
        return sheets


def _sheet_rows(sheets: dict, *names: str) -> list[dict]:
    lowered = {key.lower(): rows for key, rows in sheets.items()}
    for name in names:
        rows = lowered.get(name.lower())
        if rows:
            return rows
    return []


def _pick(row: dict, *keys: str) -> str:
    lowered = {key.lower(): value for key, value in row.items()}
    for key in keys:
        value = lowered.get(key.lower())
        if value is not None and str(value).strip() != "":
            return str(value).strip()
    return ""


def _import_number(value: str) -> float:
    text = str(value or "").replace(",", "").replace("TZS", "").replace("USD", "").strip()
    if text.startswith("(") and text.endswith(")"):
        text = "-" + text[1:-1]
    try:
        return float(text)
    except (TypeError, ValueError):
        return 0.0


def _import_date(value: str) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    match = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T].*)?", text)
    if match:
        return f"{match.group(1)}-{int(match.group(2)):02d}-{int(match.group(3)):02d}"
    match = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})(?:[ T].*)?", text)
    if match:  # day/month/year
        return f"{match.group(3)}-{int(match.group(2)):02d}-{int(match.group(1)):02d}"
    try:
        serial = float(text)
    except ValueError:
        return ""
    if 20000 <= serial <= 60000:
        day = datetime(1899, 12, 30) + timedelta(days=serial)
        return day.strftime("%Y-%m-%d")
    return ""


def import_workbook(user: dict, filename: str, data: bytes) -> dict:
    if user["role"] not in {"super_admin", "admin"}:
        raise PermissionError("Only an administrator can import starter data.")
    if len(data) > MAX_IMPORT_BYTES:
        raise ValueError("The workbook is larger than 6 MB. Remove unused sheets or split the data.")
    sheets = xlsx_to_sheets(data)
    deli_rows = _sheet_rows(sheets, "Delivery Men", "Delivery Men ", "DeliveryMen", "Delivery")
    sales_rows = _sheet_rows(sheets, "Salesmen", "SalesMen", "Salesman", "Sales")
    assign_rows = _sheet_rows(sheets, "Assignments", "Assignment", "Routes")
    cust_rows = _sheet_rows(sheets, "Customers", "Customer")
    sup_rows = _sheet_rows(sheets, "Supervisors", "Supervisor", "Supervisor Team")
    rcv_rows = _sheet_rows(sheets, "Receivables", "Receivable", "Invoices", "Opening Sheet")
    if not any((deli_rows, sales_rows, cust_rows, rcv_rows, sup_rows)):
        raise ValueError("No data sheets were found. Download the Guled Excel template, fill it and upload it here.")

    report = {"filename": (filename or "workbook.xlsx")[:120], "sheets": {}, "skipped": []}

    def note(sheet: str, created: int, updated: int, skipped: int):
        report["sheets"][sheet] = {"created": created, "updated": updated, "skipped": skipped}

    with db_connection() as db:
        if not (page_allowed(db, user, "receivables") and page_allowed(db, user, "customers")):
            raise PermissionError("Your role needs Receivables and Customers access to import starter data.")
        config = app_config(db)
        db.execute("BEGIN IMMEDIATE")
        try:
            delivery_map = {}
            for row in get_records(db, "deli"):
                if row.get("name"):
                    delivery_map[str(row["name"]).lower()] = str(row.get("id"))
            sales_map = {}
            for row in get_records(db, "sales"):
                if row.get("name"):
                    sales_map[str(row["name"]).lower()] = str(row.get("id"))
            assign_pairs = {(str(a.get("salesmanId")), str(a.get("deliveryManId")))
                            for a in get_records(db, "assign")}
            customer_map = {}
            for row in get_records(db, "cust"):
                if row.get("name"):
                    customer_map[str(row["name"]).lower()] = str(row.get("id"))

            def upsert_record(collection: str, payload: dict, exists: bool) -> str:
                db.execute("INSERT OR REPLACE INTO records(collection,id,payload) VALUES(?,?,?)",
                           (collection, payload["id"], json_dump(payload)))
                return "updated" if exists else "created"

            # ---- Delivery men
            created = updated = skipped = 0
            for index, row in enumerate(deli_rows):
                name = re.sub(r"\s+", " ", _pick(row, "Name", "Delivery Man", "Delivery"))[:120]
                if not valid_customer_name(name):
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Delivery Men", "row": index + 2, "reason": "Missing or invalid name"})
                    continue
                key = name.lower()
                exists = key in delivery_map
                item_id = delivery_map.get(key) or new_id("d")
                payload = {"id": item_id, "name": name,
                           "phone": _pick(row, "Phone")[:40],
                           "zone": _pick(row, "Zone", "Zone / Vehicle", "Area")[:80],
                           "vehicleType": _pick(row, "Vehicle", "Vehicle Type")[:60] or "Van",
                           "region": "", "active": _pick(row, "Active").lower() not in {"no", "false", "0"},
                           "commissionRate": 0, "created": now_iso()[:10]}
                upsert_record("deli", payload, exists)
                delivery_map[key] = item_id
                if exists:
                    updated += 1
                else:
                    created += 1
            note("Delivery Men", created, updated, skipped)

            # ---- Salesmen
            created = updated = skipped = 0
            for index, row in enumerate(sales_rows):
                name = re.sub(r"\s+", " ", _pick(row, "Name", "Salesman", "DSR"))[:120]
                if not valid_customer_name(name):
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Salesmen", "row": index + 2, "reason": "Missing or invalid name"})
                    continue
                key = name.lower()
                exists = key in sales_map
                item_id = sales_map.get(key) or new_id("s")
                payload = {"id": item_id, "name": name,
                           "phone": _pick(row, "Phone")[:40],
                           "region": _pick(row, "Region")[:80],
                           "zone": "", "active": _pick(row, "Active").lower() not in {"no", "false", "0"},
                           "vehicleType": "", "commissionRate": _import_number(_pick(row, "Commission Rate", "Commission", "Commission %")), "created": now_iso()[:10]}
                upsert_record("sales", payload, exists)
                sales_map[key] = item_id
                if exists:
                    updated += 1
                else:
                    created += 1
            note("Salesmen", created, updated, skipped)

            # ---- Assignments
            created = updated = skipped = 0
            for index, row in enumerate(assign_rows):
                sales_name = _pick(row, "Salesman", "DSR")
                deli_name = _pick(row, "Delivery Man", "Delivery")
                sales_id = sales_map.get(sales_name.lower())
                deli_id = delivery_map.get(deli_name.lower())
                if not sales_id or not deli_id:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Assignments", "row": index + 2,
                                                  "reason": "Salesman or delivery man not found (fill their sheets first)"})
                    continue
                exists = (sales_id, deli_id) in assign_pairs
                if not exists:
                    payload = {"id": new_id("a"), "salesmanId": sales_id, "deliveryManId": deli_id}
                    upsert_record("assign", payload, False)
                    assign_pairs.add((sales_id, deli_id))
                    created += 1
                else:
                    updated += 1
            note("Assignments", created, updated, skipped)

            # ---- Customers
            created = updated = skipped = 0
            for index, row in enumerate(cust_rows):
                name = re.sub(r"\s+", " ", _pick(row, "Name", "Customer"))[:120]
                if not valid_customer_name(name):
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Customers", "row": index + 2, "reason": "Missing or invalid customer name"})
                    continue
                route_name = re.sub(r"\s+", " ", _pick(row, "Delivery Route", "Route"))[:120]
                dsr_name = re.sub(r"\s+", " ", _pick(row, "DSR Salesman", "DSR"))[:120]
                route_id = delivery_map.get(route_name.lower(), "") if route_name else ""
                dsr_id = sales_map.get(dsr_name.lower(), "") if dsr_name else ""
                if route_name and not route_id:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Customers", "row": index + 2, "reason": f"Delivery route '{route_name}' not found — fill the Delivery Men sheet first"})
                    continue
                if dsr_name and not dsr_id:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Customers", "row": index + 2, "reason": f"DSR salesman '{dsr_name}' not found — fill the Salesmen sheet first"})
                    continue
                key = name.lower()
                exists = key in customer_map
                item_id = customer_map.get(key) or new_id("c")
                payload = {"id": item_id, "name": name, "aliases": [],
                           "phone": _pick(row, "Phone")[:40],
                           "email": _pick(row, "Email")[:120],
                           "address": _pick(row, "Address")[:160],
                           "city": _pick(row, "City")[:80],
                           "group": (_pick(row, "Group") or "Retail")[:60],
                           "creditLimit": _import_number(_pick(row, "Credit Limit", "CreditLimit")),
                           "termsDays": int(_import_number(_pick(row, "Terms Days", "Terms")) or config["termsDays"]),
                           "deliveryManId": route_id, "salesmanId": dsr_id,
                           "owes": 0, "status": "active", "created": now_iso()[:10]}
                upsert_record("cust", payload, exists)
                customer_map[key] = item_id
                if exists:
                    updated += 1
                else:
                    created += 1
            note("Customers", created, updated, skipped)

            # ---- Receivables
            created = updated = skipped = 0
            seen_invoices = {}
            for index, row in enumerate(rcv_rows):
                customer_name = re.sub(r"\s+", " ", _pick(row, "Customer", "Name", "JINA LA MTEJA"))[:120]
                sales_name = _pick(row, "Salesman", "DSR")
                deli_name = _pick(row, "Delivery Man", "Delivery")
                sales_id = sales_map.get(sales_name.lower())
                deli_id = delivery_map.get(deli_name.lower())
                amount = _import_number(_pick(row, "Amount", "Amount Owed", "Debt", "DENI"))
                paid = _import_number(_pick(row, "Paid", "MALIPO"))
                balance_text = _pick(row, "Balance", "BALANCE")
                if not valid_customer_name(customer_name):
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Receivables", "row": index + 2, "reason": "Missing customer name"})
                    continue
                if not sales_id or not deli_id:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Receivables", "row": index + 2,
                                                  "reason": "Salesman or delivery man not found (fill their sheets first)"})
                    continue
                if not sales_name or not deli_name or (sales_id, deli_id) not in assign_pairs:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Receivables", "row": index + 2,
                                                  "reason": "Assign this DSR to that delivery route in the Assignments sheet first"})
                    continue
                if amount <= 0:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Receivables", "row": index + 2, "reason": "Amount must be greater than zero"})
                    continue
                customer_id = customer_map.get(customer_name.lower())
                if not customer_id:
                    item_id = new_id("c")
                    upsert_record("cust", {"id": item_id, "name": customer_name, "aliases": [], "phone": "", "email": "",
                                           "address": "", "city": "", "group": "Retail", "creditLimit": 0,
                                           "termsDays": config["termsDays"], "owes": 0, "status": "active", "created": now_iso()[:10]}, False)
                    customer_map[customer_name.lower()] = item_id
                    customer_id = item_id
                    report["sheets"]["Customers"] = report["sheets"].get("Customers", {"created": 0, "updated": 0, "skipped": 0})
                    report["sheets"]["Customers"]["created"] += 1
                balance = _import_number(balance_text) if balance_text else max(0.0, amount - paid)
                paid = max(0.0, min(paid, amount))
                balance = max(0.0, min(balance, amount))
                invoice = _pick(row, "Invoice", "Invoice No", "Invoice No.")[:60] or f"INV-{uuid.uuid4().hex[:8].upper()}"
                if invoice.lower() in seen_invoices:
                    invoice = f"{invoice}-{index + 2}"
                seen_invoices[invoice.lower()] = True
                opening = _pick(row, "Opening Balance", "OpeningBalance").lower() in {"yes", "y", "true", "1"}
                created_date = _import_date(_pick(row, "Date", "Created", "Opening Date")) or now_iso()[:10]
                due_date = _import_date(_pick(row, "Due Date", "DueDate"))
                exists = any(str(r.get("invoice", "")).lower() == invoice.lower() and str(r.get("customerId")) == customer_id
                             for r in get_records(db, "rcv"))
                status = "paid" if balance <= 0 else "partial" if paid > 0 else "pending"
                payload = {"id": new_id("r"), "invoice": invoice, "customerId": customer_id,
                           "salesmanId": sales_id, "deliveryManId": deli_id,
                           "amount": amount, "paid": paid, "balance": balance, "status": status,
                           "dueDate": due_date, "created": created_date,
                           "sourceDate": _import_date(_pick(row, "Source Date", "TAREHE")),
                           "notes": _pick(row, "Notes")[:500],
                           "currency": config["currency"],
                           "deliveryStatus": "delivered" if opening else "pending", "deliveryNotes": "", "deliveredAt": "",
                           "isOpeningBalance": opening, "tax": 0, "discount": 0,
                           "reference": _pick(row, "Reference")[:160],
                           "agingBucket": "current", "paymentHistory": []}
                upsert_record("rcv", payload, exists)
                if not exists and paid > 0:
                    payment_id = new_id("p")
                    delivery_name = next((str(d.get("name") or "") for d in get_records(db, "deli") if str(d.get("id")) == deli_id), "")
                    db.execute("INSERT INTO records(collection,id,payload) VALUES('pay',?,?)",
                               (payment_id, json_dump({
                                   "id": payment_id, "receivableId": payload["id"], "amount": paid, "type": "cash",
                                   "method": "Cash", "date": created_date, "reference": "Opening import",
                                   "notes": "Initial cash received with the invoice", "returnItem": "", "returnQuantity": 0,
                                   "returnReason": "", "collectorUserId": user["id"], "collectorName": delivery_name,
                                   "collectorProfileId": deli_id, "collectorRole": "deliveryman",
                                   "createdBy": user["id"], "createdAt": now_iso()})))
                if exists:
                    updated += 1
                else:
                    created += 1
            note("Receivables", created, updated, skipped)
            # ---- Supervisors (login accounts with their team routes)
            created = updated = skipped = 0
            for index, row in enumerate(sup_rows):
                username = re.sub(r"\s+", "", str(_pick(row, "Username", "User")).lower())[:40]
                full_name = re.sub(r"\s+", " ", _pick(row, "Full Name", "Name"))[:100]
                password = str(_pick(row, "Password", "Temporary Password"))
                team_names = [part.strip() for part in str(_pick(row, "Team Routes", "Team", "Routes")).split(",") if part.strip()]
                team_ids, missing = [], []
                for team_name in team_names:
                    team_id = delivery_map.get(team_name.lower())
                    if team_id: team_ids.append(team_id)
                    else: missing.append(team_name)
                if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", username or ""):
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": "Username must be 3-40 characters (letters, numbers, dots, dashes)"})
                    continue
                if not full_name:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": "Full name is required"})
                    continue
                problem = validate_password(password) if password else "Password is required"
                if problem:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": problem})
                    continue
                if not team_ids:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": "List at least one team route name from the Delivery Men sheet"})
                    continue
                if missing:
                    skipped += 1
                    if len(report["skipped"]) < 60:
                        report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": "Route not found: " + ", ".join(missing[:3])})
                    continue
                existing = db.execute("SELECT id,role,active FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone()
                if existing:
                    if existing["role"] != "supervisor":
                        skipped += 1
                        if len(report["skipped"]) < 60:
                            report["skipped"].append({"sheet": "Supervisors", "row": index + 2, "reason": f"Username '{username}' already exists with another role"})
                        continue
                    if password:
                        salt = secrets.token_hex(16)
                        db.execute("UPDATE users SET full_name=?,password_hash=?,salt=?,must_change_password=1,updated_at=? WHERE id=?",
                                   (full_name, password_hash(password, salt), salt, now_iso(), existing["id"]))
                    else:
                        db.execute("UPDATE users SET full_name=?,updated_at=? WHERE id=?", (full_name, now_iso(), existing["id"]))
                    db.execute("DELETE FROM supervisor_team WHERE supervisor_user_id=?", (existing["id"],))
                    db.executemany("INSERT INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)",
                                   [(existing["id"], team_id) for team_id in dict.fromkeys(team_ids)])
                    updated += 1
                else:
                    salt = secrets.token_hex(16)
                    user_id = new_id("u")
                    db.execute("INSERT INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,?,'supervisor','',1,1,?,?)",
                                (user_id, username, full_name, password_hash(password, salt), salt, now_iso(), now_iso()))
                    db.executemany("INSERT INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)",
                                   [(user_id, team_id) for team_id in dict.fromkeys(team_ids)])
                    created += 1
            if sup_rows:
                note("Supervisors", created, updated, skipped)
            totals = {"created": sum(s["created"] for s in report["sheets"].values()),
                      "updated": sum(s["updated"] for s in report["sheets"].values()),
                      "skipped": sum(s["skipped"] for s in report["sheets"].values())}
            report["totals"] = totals
            audit(db, user, "bulk_import", "system", "excel",
                  f"Imported {totals['created']} new and {totals['updated']} existing records from {report['filename']}"
                  + (f"; {totals['skipped']} rows skipped" if totals["skipped"] else ""))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    return report


def _csv_to_rows(data: bytes) -> list[dict]:
    """Parse a raw CSV/TSV export into row dicts using the first row as headers."""
    if not data:
        return []
    text = None
    for encoding in ("utf-8-sig", "cp1252", "latin-1"):
        try:
            text = data.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        text = data.decode("utf-8", errors="replace")
    lines = text.splitlines()
    lines = [line for line in lines if line.strip()]
    if not lines:
        return []
    header_line = lines[0]
    counts = {d: header_line.count(d) for d in ("\t", ",", ";")}
    delimiter = max(counts, key=counts.get) if max(counts.values()) > 0 else "\t"
    reader = csv.reader(lines, delimiter=delimiter, quotechar='"')
    rows = [row for row in reader if row and any(cell.strip() for cell in row)]
    if len(rows) < 2:
        return []
    header = [cell.strip() for cell in rows[0]]
    parsed = []
    for row in rows[1:]:
        item = {}
        for i, key in enumerate(header):
            if key and i < len(row) and row[i].strip():
                item[key] = row[i].strip()
        if item:
            parsed.append(item)
    return parsed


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


def _erp_pick(row: dict, *keys: str) -> str:
    lowered = {str(k).strip().lower(): v for k, v in row.items()}
    for key in keys:
        value = lowered.get(key.lower())
        if value is not None and str(value).strip() != "":
            return str(value).strip()
    return ""


def _erp_terms_days(value: str, default: int) -> int:
    text = str(value or "").strip()
    if not text:
        return default
    digits = re.sub(r"[^0-9]", "", text.split(".")[0])
    if digits:
        try:
            days = int(digits)
            if 0 <= days <= 365:
                return days
        except ValueError:
            pass
    return default


def import_erp_customers(user: dict, filename: str, data: bytes, opts: dict | None = None) -> dict:
    """Bulk import a SAP-style ERP customer sheet (.xlsx / .csv / .tsv).

    Upserts customers keyed by ERP customer number, auto-creates delivery routes
    from Route Description and DSR salesmen from SalesRep Name when asked to.
    Empty cells are allowed: blanks never overwrite existing values on update.
    """
    if user["role"] not in {"super_admin", "admin"}:
        raise PermissionError("Only an administrator can import ERP data.")
    opts = opts or {}
    auto_routes = opts.get("autoRoutes", True)
    auto_dsr = opts.get("autoDsr", True)
    lowered = (filename or "").lower()
    if data[:2] == b"PK":
        sheets = xlsx_to_sheets(data)
        if not sheets:
            raise ValueError("No sheets found in that workbook. Export the customer sheet again and retry.")
        if len(sheets) == 1:
            rows = next(iter(sheets.values()))
        else:
            rows = _sheet_rows(sheets, "Customer", "Customers", "Customer Master", "Sheet1", "sheet1")
            if not rows:
                rows = max(sheets.values(), key=len)
    elif lowered.endswith((".xlsx", ".xlsm")):
        raise ValueError("That file is not a valid Excel (.xlsx) workbook. Re-export it from your ERP system and retry.")
    else:
        # CSV / TSV / tab-separated text export
        rows = _csv_to_rows(data)

    if not rows:
        raise ValueError("No data rows found. Keep the ERP header row on the first line and customer rows below it.")

    # Verify this looks like an ERP customer sheet (fuzzy: at least a name and one ERP marker).
    probe = rows[0]
    has_name = _erp_pick(probe, "Name1", "Name", "Customer Name")
    has_marker = any(_erp_pick(probe, k) for k in (
        "Customer number", "SAP DMS Route", "SalesRep Name", "Route Description", "Tax Number 1(TIN)"))
    if not has_name and not has_marker:
        raise ValueError("This does not look like an ERP customer sheet. "
                         "Keep the original ERP header row (Customer number, Name1, SAP DMS Route, …) on the first line.")

    report = {"filename": (filename or "erp_sheet")[:120], "rows": len(rows),
              "created": 0, "updated": 0, "skipped": 0, "blocked": 0, "withGeo": 0,
               "routesCreated": [], "dsrsCreated": [], "assignmentsCreated": 0, "skippedList": [], "warnings": [],
               "unlinkedRoutes": [], "unlinkedRouteCount": 0}

    def skip(row_num: int, code: str, reason: str):
        report["skipped"] += 1
        if len(report["skippedList"]) < 60:
            report["skippedList"].append({"row": row_num, "code": code[:40], "reason": reason})

    with db_connection() as db:
        if not (page_allowed(db, user, "customers") and page_allowed(db, user, "receivables")):
            raise PermissionError("Your role needs Customers and Receivables access to import ERP data.")
        config = app_config(db)
        db.execute("BEGIN IMMEDIATE")
        try:
            existing = get_records(db, "cust")
            by_code, by_name = {}, {}
            for c in existing:
                code = str(c.get("code") or "").strip()
                if code:
                    by_code.setdefault(code.upper(), c)
                if c.get("name"):
                    by_name.setdefault(str(c["name"]).lower(), c)
            delivery_by_desc = {}
            delivery_by_route = {}   # routeName (assigned driver's ERP route) -> delivery id
            delivery_name_by_id = {}
            erp_route_ids = set()   # delivery ids that are route placeholders without a driver
            flagged_routes = []     # existing placeholders to persist with the erpRoute flag
            for r in get_records(db, "deli"):
                if r.get("name"):
                    delivery_by_desc.setdefault(str(r["name"]).lower(), r)
                    delivery_name_by_id[str(r.get("id"))] = r
                rn = str(r.get("routeName") or "").lower()
                if rn:
                    delivery_by_route.setdefault(rn, str(r.get("id")))
                if r.get("erpRoute"):
                    erp_route_ids.add(str(r.get("id")))
            sales_map = {str(r.get("name")).lower(): str(r.get("id")) for r in get_records(db, "sales") if r.get("name")}
            # first-word index for team-aware matching: ERP gives full SalesRep names
            # (e.g. "EUTROPIA AMEDEUS LAKARINGA") while the roster may list "EUTROPIA".
            sales_first = {}
            for r in get_records(db, "sales"):
                name = str(r.get("name") or "").strip()
                if name:
                    sales_first.setdefault(name.split()[0].lower(), str(r.get("id")))

            assign_pairs = {(str(a.get("salesmanId")), str(a.get("deliveryManId"))) for a in get_records(db, "assign")}
            today = now_iso()[:10]
            batch, batch_deli, batch_sales, new_pairs = [], [], {}, []
            saw_code = False
            name_matched_rows = 0
            business_types = set()
            existing_route_counts = {}   # delivery id -> customers already linked (before this import)
            for c in existing:
                rid = str(c.get("deliveryManId") or "")
                if rid:
                    existing_route_counts[rid] = existing_route_counts.get(rid, 0) + 1
            new_route_counts = {}        # delivery id -> customers linked by this import

            def flush():
                if batch:
                    db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES('cust',?,?)",
                                    [(item["id"], json_dump(item)) for item in batch])
                    batch.clear()

            for index, raw in enumerate(rows):
                row_num = index + 2
                row = {str(k).strip().lower(): v for k, v in raw.items() if str(v).strip()}

                def pick(*keys: str) -> str:
                    for key in keys:
                        value = row.get(key.lower())
                        if value is not None and str(value).strip() != "":
                            return str(value).strip()
                    return ""

                code = pick("customer number", "customer no").upper()
                phone_ref = ""
                if not code:
                    # The customer sheet has no ERP number column: the telephone
                    # doubles as the customer reference (see the Nov 2026 layout).
                    phone_ref = re.sub(r"[^0-9+]", "", pick("Mobile phone", "Mobile Phone", "Telephone", "Phone"))[:40]
                    code = phone_ref.upper()
                name = re.sub(r"\s+", " ", pick("Name1", "Name", "Customer Name"))[:120]
                name2 = re.sub(r"\s+", " ", pick("Name2"))[:120]
                if not valid_customer_name(name):
                    skip(row_num, code, "Missing or invalid customer name (Name1)")
                    continue
                route_desc = re.sub(r"\s+", " ", pick("Route Description", "Route Description "))[:120]
                route_code = pick("SAP DMS Route", "SAP DMS Route ").upper()
                dsr_name = re.sub(r"\s+", " ", pick("SalesRep Name", "SalesRep Name "))[:120]
                dsr_code = pick("SalesRep", "SalesRep ").upper()

                current = by_code.get(code) if code else None
                if current is None:
                    current = by_name.get(name.lower())
                    if current is not None and not code:
                        name_matched_rows += 1
                    elif current is not None and code:
                        report["warnings"].append(f"Row {row_num}: linked existing '{current['name']}' to ERP number {code}")
                if current is not None:
                    item = dict(current)
                    item_id = str(current["id"])
                    created = False
                else:
                    item_id = new_id("c")
                    item = {"id": item_id, "aliases": [], "owes": 0, "creditLimit": 0,
                            "termsDays": int(config["termsDays"]), "status": "active",
                            "group": "Retail", "email": "", "address": "", "city": "", "created": today}
                    created = True

                if code and not str(item.get("code") or "").upper():
                    item["code"] = code
                if name:
                    item["name"] = name
                if name2 and name2.lower() != name.lower() and name2.lower() not in [str(a).lower() for a in item.get("aliases", [])]:
                    item.setdefault("aliases", []).append(name2)
                phone = pick("Mobile phone", "Mobile Phone", "Telephone", "Phone")
                if phone:
                    item["phone"] = re.sub(r"[^0-9+]", "", phone)[:40] or item.get("phone", "")
                email = pick("E-Mail Address", "Email", "E-Mail")
                if email:
                    item["email"] = email[:120]
                streets = [pick("Street/House number", "Street/House Number"),
                           pick("Street2"), pick("Street3"), pick("Street4")]
                address = ", ".join(s for s in streets if s)[:240]
                if address:
                    item["address"] = address
                city = pick("City")
                if city:
                    item["city"] = city[:80]
                village = pick("Village Name")
                if village:
                    item["village"] = village[:80]
                tin = pick("Tax Number 1(TIN)", "Tax Number 1 (TIN)", "TIN")
                if tin:
                    item["tin"] = re.sub(r"[^0-9A-Za-z-]", "", tin)[:40]
                contact = pick("Contact Person Name")
                if contact:
                    item["contact"] = contact[:120]
                visit_day = pick("Visit Day")
                if visit_day:
                    item["visitDay"] = visit_day[:40]
                terms = pick("Terms of payment", "Terms of Payment", "Payment Terms")
                if terms:
                    item["termsDays"] = _erp_terms_days(terms, int(config["termsDays"]))
                postal = pick("Postal Code", "Postal code")
                if postal:
                    item["postalCode"] = re.sub(r"[^0-9A-Za-z- ]", "", postal)[:20]
                business_type = pick("TYPE OF BUSINESS", "Type of Business", "Customer Group", "Group")
                if business_type:
                    item["group"] = business_type[:60]
                    item["businessType"] = business_type[:60]
                    business_types.add(business_type[:60])
                short_form = pick("SHORT FORM", "Short Form")
                if short_form:
                    item["businessShort"] = re.sub(r"[^0-9A-Za-z- ]", "", short_form).upper()[:30]
                sub_type = pick("BUSINESS SUB TYPE", "Business Sub Type", "Business Sub-Type")
                if sub_type:
                    item["businessSubType"] = sub_type[:60]

                # ---- DSR salesman from SalesRep Name.
                # ERP usually gives the full SalesRep name ("EUTROPIA AMEDEUS LAKARINGA")
                # while the roster may list staff by their working name ("EUTROPIA"),
                # so match exact first, then by first name; anything else becomes a
                # new DSR record with its default customers. Delivery men are NOT
                # auto-linked here — the team link is made later (Assign a DSR to a
                # delivery man, or Set driver on a route).
                dsr_id = ""
                if dsr_name:
                    key = dsr_name.lower()
                    first_word = key.split()[0] if key.split() else ""
                    dsr_id = sales_map.get(key, "") or sales_map.get(first_word, "") \
                        or sales_first.get(first_word, "")
                    if not dsr_id and auto_dsr:
                        dsr_id = new_id("s")
                        sales_map[key] = dsr_id
                        payload = {"id": dsr_id, "name": dsr_name, "phone": "", "region": "",
                                    "zone": "", "active": True, "vehicleType": "",
                                    "commissionRate": 0, "created": today}
                        batch_sales[dsr_id] = payload
                        report["dsrsCreated"].append(dsr_name)
                if dsr_id:
                    item["salesmanId"] = dsr_id

                # ---- route record from Route Description (reusable master data).
                # Routes are stored as flagged records that wait for a driver;
                # a customer keeps its route name, and once a route gets a driver
                # (Set driver) or its DSRs get a delivery man (Assign), customers
                # follow automatically. No delivery man is guessed at import time.
                route_id = ""
                if route_desc:
                    item["routeName"] = route_desc[:120]
                    key = route_desc.lower()
                    assigned = delivery_by_route.get(key, "")
                    rec = None if assigned else delivery_by_desc.get(key)
                    if assigned:
                        # this route already has a driver — link straight to him
                        route_id = assigned
                    elif rec is not None:
                        route_id = str(rec.get("id"))
                        bare = (not str(rec.get("phone") or "").strip()
                                and not str(rec.get("zone") or "").strip()
                                and not rec.get("routeName"))
                        if rec.get("erpRoute"):
                            erp_route_ids.add(route_id)
                        elif auto_routes and bare:
                            # placeholder created by an earlier ERP import, before the flag existed
                            rec["erpRoute"] = True
                            rec["routeName"] = rec.get("routeName") or rec.get("name")
                            erp_route_ids.add(route_id)
                            flagged_routes.append(rec)
                    elif auto_routes:
                        route_id = new_id("d")
                        rec = {"id": route_id, "name": route_desc, "phone": "", "zone": "",
                               "vehicleType": "Van", "region": "", "active": True,
                               "commissionRate": 0, "created": today, "erpRoute": True,
                               "routeName": route_desc}
                        delivery_by_desc[key] = rec
                        delivery_name_by_id[route_id] = rec
                        erp_route_ids.add(route_id)
                        batch_deli.append(rec)
                        report["routesCreated"].append(route_desc)
                if route_id:
                    item["deliveryManId"] = route_id
                    new_route_counts[route_id] = new_route_counts.get(route_id, 0) + 1

                # ---- geo coordinates
                lat = pick("Latitude")
                lng = pick("Longitude")
                if lat and lng:
                    try:
                        item["geo"] = {"lat": round(float(re.sub(r"[^0-9.\-]", "", lat)), 6),
                                       "lng": round(float(re.sub(r"[^0-9.\-]", "", lng)), 6)}
                        report["withGeo"] += 1
                    except ValueError:
                        pass

                # ---- block / unblock
                block = pick("Block/Unblock", "Block / Unblock").lower()
                if block:
                    if "block" in block and "unblock" not in block and block != "false":
                        item["status"] = "inactive"
                        report["blocked"] += 1
                    else:
                        item["status"] = "active"

                # ---- ERP reference extras (never required)
                extras = {}
                for source, key in (("Distributor Code", "distributor"), ("Account group", "accountGroup"),
                                     ("Sales Org", "salesOrg"), ("Village Code", "villageCode"),
                                     ("Country", "country"), ("Region", "region"), ("Language", "language"),
                                     ("Fax", "fax"), ("Extra Tax No.(Tax Number 2)", "tax2"),
                                     ("GST No.(Tax Number 3)", "gst3"), ("PAN Number", "pan"),
                                     ("GST No. Effective Date (DD/MM/YYYY)", "gstEffective"),
                                     ("Census No.", "census"), ("Visit Frequency", "visitFrequency"),
                                     ("IDMS Customer No.", "idms"), ("Currency", "currency"),
                                     ("Complete Deliveries", "completeDeliveries"),
                                     ("No of Partial Deliveries", "partialDeliveries"),
                                     ("Delivering Site", "deliveringSite"), ("Incoterms", "incoterms"),
                                     ("Incoterms2", "incoterms2"), ("Global RE", "globalRe"),
                                     ("India RE", "indiaRe"), ("E-Retail", "eRetail"), ("India Sub RE", "indiaSubRe"),
                                     ("County Code", "countyCode"), ("City Name", "cityName"),
                                     ("Subsidy Criteria", "subsidy"), ("Sales District", "salesDistrict"),
                                     ("Sales Region", "salesRegion"), ("Town", "town"), ("Holiday", "holiday"),
                                     ("Asset", "asset"), ("Path", "path"), ("CHAR05", "char05")):
                    value = pick(source)
                    if value:
                        extras[key] = value[:120]
                if route_desc:
                    extras["route"] = route_desc[:120]
                if route_code:
                    extras["routeCode"] = route_code[:40]
                if dsr_code:
                    extras["salesRepCode"] = dsr_code[:40]
                if extras:
                    merged = dict(item.get("erp") or {})
                    merged.update(extras)
                    item["erp"] = merged

                batch.append(item)
                if code:
                    saw_code = True
                    by_code[code] = item
                # pair this customer's DSR with its route
                dsr_id, route_id = str(item.get("salesmanId") or ""), str(item.get("deliveryManId") or "")
                if dsr_id and route_id and (dsr_id, route_id) not in assign_pairs:
                    assign_pairs.add((dsr_id, route_id))
                    new_pairs.append({"id": new_id("a"), "salesmanId": dsr_id, "deliveryManId": route_id})
                    report["assignmentsCreated"] += 1
                if created:
                    report["created"] += 1
                else:
                    by_name[name.lower()] = item
                    report["updated"] += 1
                if len(batch) >= 500:
                    flush()

            flush()
            if new_pairs:
                db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES('assign',?,?)",
                               [(item["id"], json_dump(item)) for item in new_pairs])
            if flagged_routes:
                db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES('deli',?,?)",
                               [(item["id"], json_dump(item)) for item in flagged_routes])
            if batch_deli:
                db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES('deli',?,?)",
                               [(item["id"], json_dump(item)) for item in batch_deli])
            if batch_sales:
                db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES('sales',?,?)",
                               [(item["id"], json_dump(item)) for item in batch_sales.values()])
            if business_types:
                groups = [str(g) for g in (config.get("customerGroups") or [])]
                added = sorted(t for t in business_types if t not in groups)
                if added:
                    db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('app_config',?)",
                               (json_dump({**config, "customerGroups": groups + added}),))
                    report["businessTypesAdded"] = added
            if name_matched_rows:
                report["warnings"].append(
                    f"{name_matched_rows} row{'' if name_matched_rows == 1 else 's'} had no Customer number and no Telephone "
                    "— those were matched by customer name. Every other row was matched by its Telephone (the customer reference).")
            # ---- routes that still have no delivery man (the ERP sheet has no driver link)
            if erp_route_ids:
                unlinked = []
                for rid in erp_route_ids:
                    rec = delivery_name_by_id.get(rid) or {}
                    route_name = str(rec.get("routeName") or rec.get("name") or "").strip()
                    if route_name:
                        customers = existing_route_counts.get(rid, 0) + new_route_counts.get(rid, 0)
                        unlinked.append({"name": route_name, "customers": customers})
                unlinked.sort(key=lambda u: (-u["customers"], u["name"]))
                report["unlinkedRoutes"] = unlinked[:60]
                report["unlinkedRouteCount"] = len(unlinked)
            audit(db, user, "erp_import", "customers", "erp",
                  f"ERP import: {report['created']} new, {report['updated']} updated, {report['skipped']} skipped"
                  f"; {len(report['routesCreated'])} routes, {len(report['dsrsCreated'])} DSRs auto-created"
                  + (f"; {report['unlinkedRouteCount']} routes need a driver" if report["unlinkedRouteCount"] else ""))
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    return report


def _debt_num(cell: str):
    """'4,058,880.00' -> 4058880.0; '(112,979.00)' -> -112979.0; '-' -> None."""
    text = str(cell or "").strip()
    if not text or text == "-":
        return None
    negative = text.startswith("(") and text.endswith(")")
    clean = re.sub(r"[^0-9.]", "", text.strip("()"))
    if not clean:
        return None
    try:
        value = float(clean)
    except ValueError:
        return None
    return -value if negative else value


def _debt_date(cell: str) -> str:
    """'25/12/2026' (day/month/year) -> '2026-12-25'."""
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4})", str(cell or "").strip())
    if not m:
        return ""
    return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"


def _debt_similarity(a: str, b: str) -> float:
    """Simple normalized edit-distance ratio for staff-name matching."""
    a, b = a.lower().replace(" ", ""), b.lower().replace(" ", "")
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
    if longer.startswith(shorter) or longer.endswith(shorter):
        return 0.9
    previous = list(range(len(longer) + 1))
    for i, ca in enumerate(a, start=1):
        current = [i]
        for j, cb in enumerate(b, start=1):
            current.append(min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (ca != cb)))
        previous = current
    distance = previous[-1]
    return 1.0 - distance / max(len(a), len(b))


def _debt_fetch(url: str, timeout: int = 40, tries: int = 3) -> str:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; GuledCreditManagement)"})
    last = None
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return response.read().decode("utf-8", errors="replace")
        except Exception as exc:
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise last


def _debt_sheet_rows(page_html: str) -> list[list[str]]:
    import html as html_mod
    rows = re.findall(r"<tr[^>]*>(.*?)</tr>", page_html, re.S)
    parsed = []
    for row in rows:
        cells = [html_mod.unescape(re.sub(r"<[^>]+>", "", m.group(1))).strip()
                 for m in re.finditer(r"<t[dh][^>]*>(.*?)</t[dh]", row, re.S)]
        if cells:
            parsed.append(cells)
    return parsed


def _debt_workbook_sheets(base_url: str) -> list[tuple[str, str]]:
    """(gid, name) for every tab of a published Google Sheet htmlview."""
    page = _debt_fetch(base_url.split("#")[0])
    found = []
    for match in re.finditer(r"items\.push\(\{.*?name: \"(.*?)\".*?gid: \"(\d+)\"", page):
        name = match.group(1).replace("\\x26", "&").replace("\\x27", "'").replace("\\x22", '"')
        found.append((match.group(2), name))
    if not found:
        # fall back to gid= links on the page
        for gid in dict.fromkeys(re.findall(r"gid=(\d+)", page)):
            found.append((gid, ""))
    return found


DEBT_SHEET_DEFAULT_URL = "https://docs.google.com/spreadsheets/d/11zenlh9a_KAfUEdesgWa93c7xSe9yJM4tNXm0oWpRYI/htmlview"


def _parse_debt_sheet_blocks(sheet_url: str) -> list[dict]:
    """Robust read-only parser for the CREDITS workbook (for balance re-sync).
    Reads only rows inside the dedicated DENI/MALIPO tables; any text written
    in other cells/rows (notes, titles, stray cells) is ignored."""
    match = re.search(r"/d/([a-zA-Z0-9_-]{15,})", sheet_url or "")
    if not match:
        raise ValueError("Paste the full Google Sheet link (docs.google.com/spreadsheets/d/...).")
    doc_id = match.group(1)
    base_view = f"https://docs.google.com/spreadsheets/d/{doc_id}/htmlview"
    sheets = _debt_workbook_sheets(base_view)
    if not sheets:
        raise ValueError("No sheets were found at that link. Make sure it is shared so anyone with the link can view.")
    from concurrent.futures import ThreadPoolExecutor

    def fetch_tab(entry):
        gid, tab_name = entry
        try:
            return gid, tab_name, _debt_fetch(f"{base_view}/sheet?headers=true&gid={gid}", timeout=30)
        except Exception as exc:
            raise ValueError(f"Could not read sheet tab '{tab_name or gid}' from Google ({type(exc).__name__}). Nothing was changed — try again in a moment.")

    with ThreadPoolExecutor(max_workers=8) as pool:
        fetched_pages = list(pool.map(fetch_tab, sheets))
    result = []
    for gid, tab_name, page in fetched_pages:
        rows = _debt_sheet_rows(page)
        delivery_name = tab_name or ""
        for cells in rows:
            joined = " ".join(x for x in cells if x)
            if "DELIVERY NAME" in joined:
                delivery_name = joined.split(":", 1)[-1].strip() or tab_name or delivery_name
                break
        sheet_name = tab_name or gid
        block_dsr = None
        columns = {}
        sn = 0
        out = []
        for cells in rows:
            joined = " ".join(x for x in cells if x)
            upper = joined.upper()
            if "DSR NAME" in upper:
                block_dsr = joined.split(":", 1)[-1].strip() or "UNNAMED DSR"
                sn = 0
                columns = {}
                continue
            if "DELIVERY NAME" in upper or "JUMLA" in upper:
                continue
            deni_idx = next((i for i, c in enumerate(cells) if "DENI" in c.upper()), None)
            malipo_idx = next((i for i, c in enumerate(cells) if "MALIPO" in c.upper()), None)
            name_idx = next((i for i, c in enumerate(cells)
                             if ("JINA" in c.upper() or "MTEJA" in c.upper() or c.strip().upper() in {"NAME", "CUSTOMER"})), None)
            if deni_idx is not None and malipo_idx is not None and (name_idx is not None or any("S/N" in c.upper() for c in cells)):
                columns = {
                    "deni": deni_idx,
                    "malipo": malipo_idx,
                    "name": name_idx if name_idx is not None else 1,
                    "date": next((i for i, c in enumerate(cells) if "TAREHE" in c.upper() or "DATE" in c.upper()), None),
                }
                sn = 0
                continue
            if not columns or block_dsr is None:
                continue

            def cell(index):
                return cells[index] if (index is not None and index < len(cells)) else ""

            deni = _debt_num(cell(columns.get("deni")))
            malipo = _debt_num(cell(columns.get("malipo")))
            if deni is None and malipo is None:
                continue  # blank template rows, notes and stray text outside the table are ignored
            sn += 1
            out.append({
                "sheet": sheet_name, "delivery": delivery_name, "dsr": block_dsr, "sn": sn,
                "name": re.sub(r"\s+", " ", cell(columns.get("name"))).strip(),
                "deni": deni or 0.0, "malipo": malipo or 0.0,
            })
        result.append({"sheet": sheet_name, "delivery": delivery_name, "rows": out})
    return result


def import_debt_workbook(user: dict, sheet_url: str) -> dict:
    """Initial debtor import from the CREDITS Google workbook.

    Follows the sheet as-is: every block row becomes a customer (matched by
    name when possible, otherwise created and FLAGGED for later correction)
    holding an opening balance under its DSR and delivery man. Each DSR's
    imported balance is reconciled to the sheet's JUMLA so the app shows the
    same debts per salesman as the workbook. Accounts are created for every
    delivery man and DSR, plus the supervisor and sales-manager accounts.
    """
    if user["role"] not in {"super_admin", "admin"}:
        raise PermissionError("Only an administrator can import the debt workbook.")
    match = re.search(r"/d/([a-zA-Z0-9_-]{15,})", sheet_url)
    if not match:
        raise ValueError("Paste the full Google Sheet link (docs.google.com/spreadsheets/d/...).")
    doc_id = match.group(1)
    base_view = f"https://docs.google.com/spreadsheets/d/{doc_id}/htmlview"
    sheets = _debt_workbook_sheets(base_view)
    if not sheets:
        raise ValueError("No sheets were found at that link. Make sure it is shared so anyone with the link can view.")
    report = {"url": sheet_url[:160], "sheets": [], "warnings": [], "balanceMismatches": [],
              "customersCreated": 0, "customersMatched": 0, "receivables": 0,
              "reconciliations": [], "accounts": [],
              "dsrsCreated": [], "deliveryCreated": [], "deliveryRenamed": []}
    SUPERVISOR_TEAMS = {
        "MUZAMIL": ["ABDUL", "ABUBAKAR", "ALIFU", "CHANONGO", "DANI MALYA"],
        "JOSEPH": ["DANI MWANGA", "ELISHA", "EZRA", "FRANK", "FARNK", "HASSAN TANDA"],
        "DEO": ["IDDY KIEGEZO", "NASSORO", "NUHU", "RAMA & ALAN", "RAMA & ALAN"],
    }
    with db_connection() as db:
        if not (page_allowed(db, user, "receivables") and page_allowed(db, user, "customers")):
            raise PermissionError("Your role needs Receivables and Customers access to import the debt workbook.")
        db.execute("BEGIN IMMEDIATE")
        try:
            today = now_iso()[:10]
            cust_by_name = {}
            for c in get_records(db, "cust"):
                key = re.sub(r"\s+", " ", str(c.get("name") or "").strip().lower())
                cust_by_name.setdefault(key, c)
            deli_records = get_records(db, "deli")
            sales_records = get_records(db, "sales")
            assign_records = get_records(db, "assign")
            users_existing = {str(r[0]).lower() for r in db.execute("SELECT username FROM users")}
            batch_cust, batch_rcv, batch_sales, batch_deli, batch_assign = [], [], [], [], []
            existing_debt_keys = set()
            existing_block_balance = {}
            for r in get_records(db, "rcv"):
                ref = r.get("debtSheet") or {}
                if not ref:
                    continue
                key = (str(ref.get("sheet") or ""), str(ref.get("dsr") or ""), str(ref.get("sn") or ""))
                if key[2] and key[2] != "None":
                    existing_debt_keys.add(key)
                if ref.get("reconciliation"):
                    existing_block_balance[(key[0], key[1])] = existing_block_balance.get((key[0], key[1]), 0.0) + float(r.get("balance") or 0)
                    existing_debt_keys.add(("__recon__", key[0], key[1]))
                else:
                    existing_block_balance[(key[0], key[1])] = existing_block_balance.get((key[0], key[1]), 0.0) + float(r.get("balance") or 0)
            updated_reconciliations = {}
            existing_block_dsr = {}
            for r in get_records(db, "rcv"):
                ref = r.get("debtSheet") or {}
                if ref.get("dsr") and ref.get("sheet") and r.get("salesmanId"):
                    existing_block_dsr.setdefault((str(ref.get("sheet")), str(ref.get("dsr"))), str(r["salesmanId"]))

            def resolve_delivery(sheet_name: str, dsr_names: list[str]) -> tuple[str, bool, str]:
                """Returns (deliveryId, created, note). Matches exact, then fuzzy,
                then via the DSRs' existing assignments; renames on fuzzy match."""
                target = re.sub(r"\s+", " ", sheet_name.strip())
                key = target.lower()
                for d in deli_records:
                    if str(d.get("name") or "").strip().lower() == key:
                        return str(d["id"]), False, ""
                best, best_score = None, 0.0
                for d in deli_records:
                    score = _debt_similarity(target, str(d.get("name") or ""))
                    if score > best_score:
                        best, best_score = d, score
                if best is not None and best_score >= 0.75:
                    old = best.get("name")
                    best["name"] = target
                    batch_deli.append(best)
                    report["deliveryRenamed"].append(f"{old} -> {target}")
                    return str(best["id"]), False, f"matched {old} (renamed)"
                # via DSR assignments: if the sheet's DSRs map to one existing man
                matched_sales = set()
                for n in dsr_names:
                    for srec in sales_records:
                        if _debt_similarity(n, str(srec.get("name") or "")) >= 0.75:
                            matched_sales.add(str(srec["id"]))
                            break
                if matched_sales:
                    targets = {str(a.get("deliveryManId")) for a in assign_records
                               if str(a.get("salesmanId")) in matched_sales and a.get("deliveryManId")}
                    if len(targets) == 1:
                        tid = targets.pop()
                        for d in deli_records:
                            if str(d["id"]) == tid:
                                old = d.get("name")
                                if str(d.get("name") or "").strip().lower() != key:
                                    d["name"] = target
                                    batch_deli.append(d)
                                    report["deliveryRenamed"].append(f"{old} -> {target}")
                                return tid, False, f"matched via DSRs ({old})"
                fresh_id = new_id("d")
                rec = {"id": fresh_id, "name": target, "phone": "", "zone": "", "vehicleType": "Van",
                       "region": "", "active": True, "commissionRate": 0, "created": today,
                       "debtImport": True}
                deli_records.append(rec)
                batch_deli.append(rec)
                report["deliveryCreated"].append(target)
                return fresh_id, True, "created"

            def resolve_dsr(sheet_name: str, delivery_id: str) -> tuple[str, bool]:
                target = re.sub(r"\s+", " ", sheet_name.strip())
                key = target.lower()
                for srec in sales_records:
                    if str(srec.get("name") or "").strip().lower() == key:
                        return str(srec["id"]), False
                team_ids = {str(a.get("salesmanId")) for a in assign_records
                            if str(a.get("deliveryManId")) == delivery_id}
                best, best_score = None, 0.0
                for srec in sales_records:
                    score = _debt_similarity(target, str(srec.get("name") or ""))
                    gate = 0.45 if str(srec["id"]) in team_ids else 0.8
                    if score >= gate and score > best_score:
                        best, best_score = srec, score
                if best is not None:
                    return str(best["id"]), False
                sid = new_id("s")
                rec = {"id": sid, "name": target or "UNNAMED DSR", "phone": "", "region": "",
                       "zone": "", "active": True, "vehicleType": "", "commissionRate": 0,
                       "created": today, "debtImport": True}
                sales_records.append(rec)
                batch_sales.append(rec)
                report["dsrsCreated"].append(rec["name"])
                return sid, True

            def resolve_customer(name: str) -> tuple[str, bool]:
                key = re.sub(r"\s+", " ", name.strip().lower())
                if key in cust_by_name:
                    return str(cust_by_name[key]["id"]), False
                cid = new_id("c")
                rec = {"id": cid, "name": name.strip()[:120], "aliases": [], "phone": "", "email": "",
                       "address": "", "city": "", "group": "Retail", "creditLimit": 0, "termsDays": 30,
                       "owes": 0, "status": "active", "created": today,
                       "debtImport": True, "debtSource": "credits workbook"}
                cust_by_name[key] = rec
                batch_cust.append(rec)
                return cid, True

            def create_account(username: str, full_name: str, role: str, profile_id: str,
                               supervisor_team: list[str] | None = None) -> dict | None:
                if profile_id:
                    already_linked = db.execute(
                        "SELECT username FROM users WHERE role=? AND profile_id=? AND active=1 LIMIT 1",
                        (role, profile_id)).fetchone()
                    if already_linked:
                        return None  # this profile already has its login account
                base = re.sub(r"[^a-z0-9.]", "", username.lower())[:40]
                if not base:
                    return None
                if base in users_existing:
                    # idempotent re-import: this person already has an account
                    existing = db.execute("SELECT role, profile_id FROM users WHERE username=? COLLATE NOCASE", (base,)).fetchone()
                    if existing and existing["role"] == role and str(existing["profile_id"] or "") == str(profile_id or ""):
                        return None
                    # the username belongs to a different person — suffix it
                    candidate, n = base, 2
                    while candidate in users_existing:
                        candidate = f"{base}{n}"
                        n += 1
                else:
                    candidate = base
                first = re.sub(r"[^A-Za-z]", "", full_name.split()[0]) if full_name.split() else "User"
                password = f"Guled!{first[:12].capitalize()}2026"
                if len(password) < 12:
                    password = "Guled!Change2026"
                salt = secrets.token_hex(16)
                uid = new_id("u")
                db.execute("INSERT INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,1,1)",
                           (uid, candidate, full_name[:120], password_hash(password, salt), salt, role,
                            profile_id[:100], now_iso(), now_iso()))
                if role == "supervisor" and supervisor_team:
                    db.executemany("INSERT INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)",
                                   [(uid, tid) for tid in supervisor_team])
                users_existing.add(candidate)
                return {"username": candidate, "password": password, "role": role,
                        "name": full_name, "mustChange": True}

            made_accounts = set()
            from concurrent.futures import ThreadPoolExecutor

            def fetch_import_tab(entry):
                gid, tab_name = entry
                try:
                    return gid, tab_name, _debt_fetch(f"{base_view}/sheet?headers=true&gid={gid}", timeout=30)
                except Exception as exc:
                    raise ValueError(f"Could not read sheet tab '{tab_name or gid}' from Google ({type(exc).__name__}). Nothing was changed — try again in a moment.")

            with ThreadPoolExecutor(max_workers=8) as pool:
                prefetched_pages = list(pool.map(fetch_import_tab, sheets))
            for (gid, tab_name), page in zip(sheets, [p[2] for p in prefetched_pages]):
                rows = _debt_sheet_rows(page)
                delivery_name = tab_name or ""
                for cells in rows:
                    joined = " ".join(x for x in cells if x)
                    if "DELIVERY NAME" in joined:
                        delivery_name = joined.split(":", 1)[-1].strip() or tab_name or delivery_name
                        break
                sheet_report = {"sheet": tab_name or gid, "delivery": delivery_name,
                                "blocks": [], "note": ""}
                if not delivery_name:
                    report["warnings"].append(f"Sheet '{tab_name}' has no DELIVERY NAME and was skipped.")
                    continue
                block, columns = None, {}
                sheet_dsr_names = []
                for cells in rows:
                    joined = " ".join(x for x in cells if x)
                    if "DSR NAME" in joined:
                        block_dsr = joined.split(":", 1)[-1].strip() or "UNNAMED DSR"
                        block = {"dsr": block_dsr, "rows": []}
                        sheet_dsr_names.append(block_dsr)
                        columns = {}
                        continue
                    if block is None:
                        continue
                    if any(str(x).strip().upper() == "JUMLA" for x in cells):
                        jumla_balance = _debt_num(cells[columns["balance"]] if columns and len(cells) > columns["balance"] else "")
                        if jumla_balance is None:
                            # hand-made JUMLA rows are sometimes shifted left;
                            # the last number on the row is the balance total
                            # (cells[0] is the spreadsheet row number — skip it).
                            numbers = [_debt_num(x) for x in cells[1:]]
                            jumla_balance = next((v for v in reversed(numbers) if v is not None), None)
                        block["jumla"] = {"deni": _debt_num(cells[columns["deni"]] if columns and len(cells) > columns["deni"] else ""),
                                          "malipo": _debt_num(cells[columns["malipo"]] if columns and len(cells) > columns["malipo"] else ""),
                                          "balance": jumla_balance}
                        # flush this block
                        sheet_report["blocks"].append(block)
                        block, columns = None, {}
                        continue
                    uppered = [str(x).strip().upper() for x in cells]
                    if "JINA LA MTEJA" in joined or "DENI" in uppered:
                        columns = {}
                        for idx, cell in enumerate(cells):
                            upper = str(cell).strip().upper()
                            if upper == "S/N":
                                columns["sn"] = idx
                            elif "JINA" in upper:
                                columns["name"] = idx
                            elif upper == "TAREHE":
                                columns["date"] = idx
                            elif upper == "DENI":
                                columns["deni"] = idx
                            elif upper == "MALIPO":
                                columns["malipo"] = idx
                            elif upper == "BALANCE":
                                columns["balance"] = idx
                        # hand-made sheets sometimes leave the JINA header cell
                        # empty — fall back to positions relative to DENI.
                        if "deni" in columns and "name" not in columns:
                            columns["name"] = columns["deni"] - 2
                            if columns["name"] < 1:
                                columns = {}
                        if "name" not in columns or "deni" not in columns:
                            columns = {}
                        continue
                    if not columns:
                        continue
                    name = cells[columns["name"]] if len(cells) > columns["name"] else ""
                    deni = _debt_num(cells[columns["deni"]] if len(cells) > columns["deni"] else "")
                    malipo = _debt_num(cells[columns["malipo"]] if len(cells) > columns["malipo"] else "")
                    balance = _debt_num(cells[columns["balance"]] if len(cells) > columns["balance"] else "")
                    if deni is None and malipo is None:
                        continue  # no debt/payment numbers: blank template rows and stray notes are ignored
                    # House rule: DENI - MALIPO = BALANCE. A blank DENI cell is read
                    # as equal to MALIPO (fully paid row -> balance 0). Excel
                    # formulas can be altered, so the sheet's BALANCE cell is only
                    # used to WARN about mismatches - the math always wins.
                    deni_effective = deni if deni is not None else (malipo or 0.0)
                    math_balance = round(deni_effective - (malipo or 0.0), 2)
                    if balance is not None and abs(balance - math_balance) > 0.01:
                        if len(report["balanceMismatches"]) < 60:
                            report["balanceMismatches"].append({
                                "sheet": sheet_report["sheet"], "dsr": block["dsr"], "name": str(name).strip(),
                                "deni": deni or 0.0, "malipo": malipo or 0.0,
                                "sheetBalance": balance, "computed": math_balance,
                            })
                        report["warnings"].append(
                            f"{sheet_report['sheet']} / {block['dsr']}: {str(name).strip() or '(row)'} — Excel BALANCE {balance:g} ignored, DENI − MALIPO = {math_balance:g}")
                    balance = math_balance
                    sheet_date = ""
                    if "date" in columns and len(cells) > columns["date"]:
                        sheet_date = _debt_date(cells[columns["date"]])
                    block["rows"].append({"name": str(name).strip(), "deni": deni or 0.0,
                                          "malipo": malipo or 0.0, "balance": balance,
                                          "date": sheet_date})
                # Empty tabs (blank templates) are ignored completely so they
                # can never fuzzy-match or rename a lookalike delivery man.
                if not any(block["rows"] for block in sheet_report["blocks"]):
                    sheet_report["note"] = "No data rows — skipped."
                    report["warnings"].append(f"Sheet '{sheet_report['sheet']}' has no data rows and was skipped.")
                    report["sheets"].append(sheet_report)
                    continue
                # resolve + import the sheet
                delivery_id, created, note = resolve_delivery(delivery_name, sheet_dsr_names)
                sheet_report["deliveryNote"] = note
                for block_index, block in enumerate(sheet_report["blocks"]):
                    # A re-import must resolve to the same DSR as the first run:
                    # reuse the salesman already recorded on this block's rows.
                    block_lookup = (sheet_report["sheet"], block["dsr"] or "UNNAMED DSR")
                    prior_dsr = existing_block_dsr.get(block_lookup)
                    if prior_dsr:
                        dsr_id, dsr_created = prior_dsr, False
                    else:
                        dsr_id, dsr_created = resolve_dsr(block["dsr"], delivery_id)
                        existing_block_dsr[block_lookup] = dsr_id
                    pair = (dsr_id, delivery_id)
                    if pair not in {(str(a.get("salesmanId")), str(a.get("deliveryManId"))) for a in assign_records}:
                        assign_records.append({"salesmanId": dsr_id, "deliveryManId": delivery_id})
                        batch_assign.append({"id": new_id("a"), "salesmanId": dsr_id, "deliveryManId": delivery_id})
                    block_out = {"dsr": block["dsr"] or "UNNAMED DSR", "dsrId": "", "rows": 0, "skipped": 0,
                                 "deni": 0.0, "malipo": 0.0, "balance": 0.0, "jumlaBalance": (block.get("jumla") or {}).get("balance")}
                    skipped_rows = 0
                    for row_index, row in enumerate(block["rows"], start=1):
                        row_key = (sheet_report["sheet"], block["dsr"] or "UNNAMED DSR", str(row_index))
                        if row_key in existing_debt_keys:
                            skipped_rows += 1
                            block_out["skipped"] = (block_out.get("skipped") or 0) + 1
                            continue
                        block_out["dsrId"] = dsr_id
                        label = row["name"] or f"(No name) · {block['dsr'] or 'DSR'} · row {row_index}"
                        cid, c_created = resolve_customer(label)
                        if c_created:
                            report["customersCreated"] += 1
                        else:
                            report["customersMatched"] += 1
                        amount = row["deni"] if row["deni"] else (row["malipo"] if row["malipo"] else 0.0)
                        paid = row["malipo"] or 0.0
                        rec = {"id": new_id("r"), "invoice": "", "customerId": cid, "salesmanId": dsr_id,
                               "deliveryManId": delivery_id, "amount": amount, "paid": paid,
                               "balance": row["balance"], "dueDate": "", "sourceDate": row.get("date") or today,
                               "created": row.get("date") or today, "reference": "", "notes": "Opening balance from the CREDITS workbook",
                               "isOpeningBalance": True, "debtImport": True,
                               "debtSheet": {"sheet": sheet_report["sheet"], "delivery": delivery_name,
                                             "dsr": block["dsr"], "sn": block_out["rows"] + 1},
                               "status": "pending", "paymentHistory": []}
                        batch_rcv.append(rec)
                        block_out["rows"] += 1
                        block_out["deni"] += row["deni"]
                        block_out["malipo"] += row["malipo"]
                        block_out["balance"] += row["balance"]
                        report["receivables"] += 1
                    jumla = block.get("jumla") or {}
                    target_balance = jumla.get("balance")
                    block_out["jumlaBalance"] = target_balance
                    block_key = (sheet_report["sheet"], block["dsr"] or "UNNAMED DSR")
                    prior = existing_block_balance.get(block_key, 0.0)
                    computed_total = prior + block_out["balance"]
                    if target_balance is not None and abs(target_balance - computed_total) > 1:
                        # House rule: DENI − MALIPO = BALANCE. An altered JUMLA
                        # cell is warned about, never used to bend row balances.
                        report["warnings"].append(
                            f"{sheet_report['sheet']} / {block_out['dsr']}: sheet JUMLA {target_balance:g} ignored — DENI − MALIPO sums to {computed_total:g}")
                    block_out["deliveryId"] = delivery_id
                    sheet_report["blocks"][block_index] = block_out
                report["sheets"].append(sheet_report)
                # accounts for this delivery man + its DSRs
                if delivery_name not in made_accounts:
                    made_accounts.add(delivery_name)
                    account = create_account(f"deli.{delivery_name.split()[0]}", delivery_name, "deliveryman", delivery_id)
                    if account:
                        report["accounts"].append(account)
                for block in sheet_report["blocks"]:
                    dsr_label = block["dsr"] or "UNNAMED DSR"
                    if dsr_label in made_accounts:
                        continue
                    made_accounts.add(dsr_label)
                    # find the dsr id again
                    account = create_account(f"dsr.{dsr_label.split()[0]}", dsr_label, "salesman",
                                             resolve_dsr(block["dsr"], delivery_id)[0])
                    if account:
                        report["accounts"].append(account)
            # flush batches
            for batch, collection in ((batch_cust, "cust"), (batch_rcv, "rcv"),
                                      (batch_sales, "sales"), (batch_deli, "deli"), (batch_assign, "assign")):
                if batch:
                    db.executemany("INSERT OR REPLACE INTO records(collection,id,payload) VALUES(?,?,?)",
                                   [(collection, item["id"], json_dump(item)) for item in batch])
            # supervisor accounts with provisional team splits (editable later)
            delivery_by_lower_name = {str(d.get("name") or "").strip().lower(): str(d["id"])
                                       for d in deli_records}
            for sup_name, team_tabs in SUPERVISOR_TEAMS.items():
                uname = "sup." + sup_name.lower().replace(" ", "")
                if uname in users_existing:
                    continue
                team_ids = []
                for tab in team_tabs:
                    tid = delivery_by_lower_name.get(tab.lower().strip())
                    if tid:
                        team_ids.append(tid)
                team_ids = list(dict.fromkeys(team_ids))
                account = create_account(uname, sup_name.title(), "supervisor", "", team_ids)
                if account:
                    account["team"] = ", ".join(team_tabs)
                    report["accounts"].append(account)
            # one sales manager who can see every salesman's debts
            if "sales.manager" not in users_existing:
                account = create_account("sales.manager", "Sales Manager", "sales_manager", "")
                if account:
                    account["team"] = "All salesmen"
                    report["accounts"].append(account)
            audit(db, user, "debt_import", "receivables", "credits workbook",
                  f"Debt workbook import: {report['receivables']} opening balances, "
                  f"{report['customersCreated']} new flagged customers, "
                  f"{len(report['accounts'])} accounts created")
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    return report


def load_demo(user: dict) -> dict:
    """Clear business records and load the bundled demo dataset (customers, DSRs, routes, invoices, events)."""
    if user["role"] not in {"super_admin", "admin"}:
        raise PermissionError("Only an administrator can load the demo dataset.")
    demo_path = ROOT / "assets" / "guled_demo_data.xlsx"
    if not demo_path.exists():
        raise ValueError("The bundled demo workbook is missing. Re-download the app package.")
    with db_connection() as db:
        if not page_allowed(db, user, "payments"):
            raise PermissionError("Payments are disabled for your role.")
    with db_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        try:
            for collection in ("rcv", "cust", "sales", "deli", "assign", "pay", "short"):
                db.execute("DELETE FROM records WHERE collection=?", (collection,))
            audit(db, user, "clear", "system", "all", "Cleared business records before loading the demo dataset")
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    report = import_workbook(user, "Guled demo dataset", demo_path.read_bytes())
    with db_connection() as db:
        db.execute("BEGIN IMMEDIATE")
        try:
            def find_rcv(invoice: str):
                return next((r for r in get_records(db, "rcv") if str(r.get("invoice")) == invoice), None)
            def save_rcv(row: dict):
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), row["id"]))
            def profile_id(collection: str, name: str) -> str:
                row = next((x for x in get_records(db, collection) if str(x.get("name", "")).lower() == name.lower()), None)
                return str(row.get("id")) if row else ""
            # Linked shortage: customer paid Muse on INV-1002, money held.
            inv = find_rcv("INV-1002")
            if inv and float(inv.get("balance") or 0) >= 120000:
                amount = 120000.0
                worker_id = profile_id("deli", "Daudi Mnyika")
                inv["paid"] = float(inv.get("paid") or 0) + amount
                inv["balance"] = max(0.0, float(inv.get("balance") or 0) - amount)
                inv["status"] = "partial" if inv["balance"] > 0 else "paid"
                save_rcv(inv)
                payment_id = new_id("p")
                db.execute("INSERT INTO records(collection,id,payload) VALUES('pay',?,?)",
                           (payment_id, json_dump({"id": payment_id, "receivableId": inv["id"], "amount": amount,
                                                   "type": "cash", "method": "Worker Collection", "date": now_iso()[:10],
                                                   "reference": "SHORTAGE", "notes": "Customer paid Daudi Mnyika; recorded with the shortage file.",
                                                   "returnItem": "", "returnQuantity": 0, "returnReason": "",
                                                   "collectorUserId": user["id"], "collectorName": "Daudi Mnyika",
                                                   "collectorProfileId": worker_id, "collectorRole": "deliveryman",
                                                   "createdBy": user["id"], "createdAt": now_iso()})))
                db.execute("INSERT INTO records(collection,id,payload) VALUES('short',?,?)",
                           (new_id("sh"), json_dump({"id": new_id("sh"), "workerRole": "deliveryman",
                                                     "workerProfileId": worker_id, "workerName": "Daudi Mnyika",
                                                     "receivableId": inv["id"], "invoice": inv.get("invoice", ""),
                                                     "customerId": str(inv.get("customerId") or ""), "paymentId": payment_id,
                                                     "amount": amount, "date": now_iso()[:10],
                                                     "category": "Collected but not delivered",
                                                     "notes": "Demo: cash held from the Kariakoo route.", "status": "open",
                                                     "recoveredAt": "", "recoveredBy": "",
                                                     "createdBy": user["id"], "createdAt": now_iso()})))
            # Unlinked recovered shortage against a DSR.
            fatima_id = profile_id("sales", "Neema Mushi")
            if fatima_id:
                db.execute("INSERT INTO records(collection,id,payload) VALUES('short',?,?)",
                           (new_id("sh"), json_dump({"id": new_id("sh"), "workerRole": "salesman",
                                                     "workerProfileId": fatima_id, "workerName": "Neema Mushi",
                                                     "receivableId": "", "invoice": "", "customerId": "", "paymentId": "",
                                                     "amount": 450.0, "date": now_iso()[:10], "category": "Counting error",
                                                     "notes": "Demo: route float short, returned the next morning.",
                                                     "status": "recovered", "recoveredAt": now_iso()[:10],
                                                     "recoveredBy": user.get("fullName") or user["id"],
                                                     "createdBy": user["id"], "createdAt": now_iso()})))
            # Goods returns on two invoices.
            for invoice, amount, item, qty, reason in (
                    ("INV-1006", 35000.0, "Broken crate of soap", 3, "Damaged in transit"),
                    ("INV-1009", 8000.0, "Expired juice stock", 5, "Expired goods returned")):
                inv = find_rcv(invoice)
                if inv and float(inv.get("balance") or 0) >= amount:
                    inv["balance"] = max(0.0, float(inv.get("balance") or 0) - amount)
                    inv["status"] = "partial" if inv["balance"] > 0 else "paid"
                    save_rcv(inv)
                    db.execute("INSERT INTO records(collection,id,payload) VALUES('pay',?,?)",
                               (new_id("p"), json_dump({"id": new_id("p"), "receivableId": inv["id"], "amount": amount,
                                                       "type": "goods_return", "method": "Goods Return", "date": now_iso()[:10],
                                                       "reference": "", "notes": reason, "returnItem": item,
                                                       "returnQuantity": qty, "returnReason": reason,
                                                       "collectorUserId": user["id"], "collectorName": "Daudi Mnyika",
                                                       "collectorProfileId": profile_id("deli", "Daudi Mnyika"),
                                                       "collectorRole": "deliveryman", "createdBy": user["id"], "createdAt": now_iso()})))
            # Delivery progress variety.
            for invoice, status in (("INV-1001", "delivered"), ("INV-1003", "out_for_delivery"),
                                    ("INV-1005", "delivered"), ("INV-1007", "partially_delivered"),
                                    ("OPEN-2001", "delivered")):
                inv = find_rcv(invoice)
                if inv:
                    inv["deliveryStatus"] = status
                    inv["deliveredAt"] = now_iso()[:10] if status == "delivered" else inv.get("deliveredAt", "")
                    inv["deliveryNotes"] = "Demo delivery progress."
                    save_rcv(inv)
            audit(db, user, "demo_load", "system", "demo",
                  f"Loaded the demo dataset with {report['totals']['created']} records, shortages, returns and delivery events")
            db.execute("COMMIT")
        except Exception:
            db.execute("ROLLBACK")
            raise
    report["demo"] = True
    return report


def page_allowed(db: sqlite3.Connection, user: dict, page: str) -> bool:
    return page in PAGE_KEYS and page in effective_pages(db, user)


def in_edit_window(db: sqlite3.Connection, user: dict, row: dict) -> bool:
    if not effective_policy(db, user, "editEnabled"):
        return False
    days = int(effective_policy(db, user, "editWindowDays") or 0)
    if days <= 0:
        return True
    stamp = str(row.get("created") or row.get("sourceDate") or "")[:10]
    try:
        created = datetime.fromisoformat(stamp).date()
    except ValueError:
        return False
    return (datetime.now(timezone.utc).date() - created).days <= days


def in_report_window(db: sqlite3.Connection, user: dict, row: dict) -> bool:
    days = int(effective_policy(db, user, "reportRangeDays") or 0)
    if days <= 0:
        return True
    stamp = str(row.get("created") or row.get("date") or row.get("sourceDate") or "")[:10]
    try:
        return datetime.fromisoformat(stamp).date() >= datetime.now(timezone.utc).date() - timedelta(days=days)
    except ValueError:
        return False


def apply_report_window(db: sqlite3.Connection, user: dict, data: dict) -> dict:
    report_days = int(effective_policy(db, user, "reportRangeDays") or 0)
    if report_days <= 0:
        return data
    cutoff = datetime.now(timezone.utc).date() - timedelta(days=report_days)
    def recent(item, fields):
        stamp = next((str(item.get(field) or "")[:10] for field in fields if item.get(field)), "")
        try:
            return datetime.fromisoformat(stamp).date() >= cutoff
        except ValueError:
            return False
    data["rcv"] = [r for r in data.get("rcv", []) if recent(r, ("created", "sourceDate", "dueDate"))]
    visible_ids = {r.get("id") for r in data["rcv"]}
    data["pay"] = [p for p in data.get("pay", []) if p.get("receivableId") in visible_ids and recent(p, ("date", "createdAt"))]
    return data


def init_db() -> None:
    with db_connection() as db:
        db.execute("PRAGMA journal_mode = WAL")
        db.executescript("""
            CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS records (
                collection TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL,
                PRIMARY KEY(collection,id)
            );
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                full_name TEXT NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL,
                role TEXT NOT NULL, profile_id TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
                must_change_password INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
                edit_enabled INTEGER NOT NULL DEFAULT -1, edit_window_days INTEGER NOT NULL DEFAULT -1,
                report_range_days INTEGER NOT NULL DEFAULT -1, last_seen_at TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE IF NOT EXISTS supervisor_team (
                supervisor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                deliveryman_id TEXT NOT NULL, PRIMARY KEY(supervisor_user_id,deliveryman_id)
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                csrf TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_records_collection ON records(collection);
            CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
        """)
        columns = {row[1] for row in db.execute("PRAGMA table_info(users)")}
        for name, declaration in (("edit_enabled", "INTEGER NOT NULL DEFAULT -1"),
                                  ("edit_window_days", "INTEGER NOT NULL DEFAULT -1"),
                                  ("report_range_days", "INTEGER NOT NULL DEFAULT -1"),
                                  ("last_seen_at", "TEXT NOT NULL DEFAULT ''")):
            if name not in columns:
                db.execute(f"ALTER TABLE users ADD COLUMN {name} {declaration}")
        db.execute("DROP INDEX IF EXISTS idx_active_profile_login")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_active_profile_login ON users(role,profile_id) WHERE active=1 AND role IN ('salesman','deliveryman','customer') AND profile_id<>''")
        if not db.execute("SELECT 1 FROM app_meta WHERE key='role_policies'").fetchone():
            db.execute("INSERT INTO app_meta(key,value) VALUES('role_policies',?)", (json_dump(DEFAULT_ROLE_POLICIES),))
        seeded = db.execute("SELECT value FROM app_meta WHERE key='opening_snapshot_loaded'").fetchone()
        if not seeded and not os.environ.get("GCM_SKIP_AUTOSEED"):
            seed_path = ROOT / "assets" / "credits_seed.json"
            if seed_path.exists():
                try:
                    seed = json.loads(seed_path.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    seed = {}
                mapping = {
                    "deliverymen": "deli", "salesmen": "sales", "customers": "cust",
                    "receivables": "rcv", "assignments": "assign",
                }
                db.execute("BEGIN IMMEDIATE")
                try:
                    for source, target in mapping.items():
                        for row in seed.get(source, []):
                            db.execute("INSERT OR REPLACE INTO records(collection,id,payload) VALUES(?,?,?)",
                                       (target, str(row.get("id") or new_id()), json_dump(row)))
                    db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('opening_snapshot_loaded','1')")
                    db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('opening_snapshot_date',?)",
                               (seed.get("meta", {}).get("openingBalanceDate", ""),))
                    db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('company_name',?)",
                               ("Guled Credit Management",))
                    db.execute("COMMIT")
                except Exception:
                    db.execute("ROLLBACK")
                    raise
            else:
                db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('opening_snapshot_loaded','1')")
                db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('company_name','Guled Credit Management')")


def get_records(db: sqlite3.Connection, collection: str) -> list[dict]:
    rows = db.execute("SELECT payload FROM records WHERE collection=? ORDER BY rowid", (collection,)).fetchall()
    result = []
    for row in rows:
        try:
            item = json.loads(row["payload"])
            if isinstance(item, dict):
                result.append(item)
        except json.JSONDecodeError:
            continue
    return result


def get_record(db: sqlite3.Connection, collection: str, record_id: str) -> dict | None:
    row = db.execute("SELECT payload FROM records WHERE collection=? AND id=?", (collection, record_id)).fetchone()
    if not row:
        return None
    try:
        value = json.loads(row["payload"])
        return value if isinstance(value, dict) else None
    except json.JSONDecodeError:
        return None


def password_hash(password: str, salt: str) -> str:
    return hashlib.scrypt(password.encode("utf-8"), salt=bytes.fromhex(salt), n=2**14, r=8, p=1, dklen=64).hex()


def validate_password(password: str) -> str | None:
    if len(password) < PASSWORD_MIN:
        return f"Password must be at least {PASSWORD_MIN} characters."
    if len(password) > 256:
        return "Password is too long."
    return None


def clean_user(row: sqlite3.Row, team: list[str] | None = None) -> dict:
    role = row["role"]
    labels = {"super_admin": "Super Admin", "admin": "Admin", "supervisor": "Supervisor",
              "deliveryman": "Delivery Man", "salesman": "DSR Salesman", "customer": "Customer"}
    try:
        last_seen = row["last_seen_at"] or ""
        edit_enabled, edit_window, report_range = row["edit_enabled"], row["edit_window_days"], row["report_range_days"]
    except (IndexError, KeyError):
        last_seen, edit_enabled, edit_window, report_range = "", -1, -1, -1
    return {
        "id": row["id"], "username": row["username"], "fullName": row["full_name"],
        "role": role, "roleLabel": labels.get(role, role.title()), "profileId": row["profile_id"],
        "active": bool(row["active"]), "mustChangePassword": bool(row["must_change_password"]),
        "createdAt": row["created_at"], "lastSeenAt": last_seen,
        "online": bool(last_seen and last_seen >= (datetime.now(timezone.utc) - timedelta(seconds=120)).isoformat(timespec="seconds")),
        "editEnabled": None if edit_enabled == -1 else bool(edit_enabled),
        "editWindowDays": edit_window, "reportRangeDays": report_range,
        "supervisorDeliveryIds": team or [],
    }


def role_capabilities(role: str, edit_enabled: bool = False, customer_statements: bool = False) -> dict:
    full_data = role in {"super_admin", "admin", "sales_manager"}
    return {
        "manageUsers": role in {"super_admin", "admin"},
        "superAdmin": role == "super_admin",
        "admin": role in {"super_admin", "admin"},
        "createReceivable": role in {"super_admin", "admin", "salesman", "deliveryman", "supervisor"},
        "editReceivable": role in {"super_admin", "admin", "supervisor", "deliveryman", "salesman"} and edit_enabled,
        "collectPayment": role in {"super_admin", "admin", "deliveryman", "salesman", "supervisor"},
        "manageCustomers": role in {"super_admin", "admin"},
        "createCustomers": role in {"super_admin", "admin", "supervisor"},
        "manageRoutes": role in {"super_admin", "admin"},
        "manageShortages": role in {"super_admin", "admin"},
        "viewCustomerStatements": customer_statements or role == "super_admin",
        "updateDeliveryStatus": role in {"super_admin", "admin", "deliveryman", "supervisor"},
        "seeAllSalesmen": full_data,
    }


def user_from_session(db: sqlite3.Connection, token: str) -> tuple[dict, str] | None:
    digest = hashlib.sha256(token.encode()).hexdigest()
    row = db.execute("SELECT s.csrf,s.expires_at,u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?",
                     (digest,)).fetchone()
    if not row or row["expires_at"] < int(time.time()) or not row["active"]:
        if row:
            db.execute("DELETE FROM sessions WHERE token_hash=?", (digest,))
        return None
    db.execute("UPDATE users SET last_seen_at=? WHERE id=?", (now_iso(), row["id"]))
    user = clean_user(row)
    if user["role"] == "supervisor":
        team = [x[0] for x in db.execute("SELECT deliveryman_id FROM supervisor_team WHERE supervisor_user_id=?", (user["id"],))]
        user["supervisorDeliveryIds"] = team
    return user, row["csrf"]


def new_session(db: sqlite3.Connection, user_id: str) -> tuple[str, str]:
    token, csrf = secrets.token_urlsafe(40), secrets.token_urlsafe(32)
    now = int(time.time())
    db.execute("DELETE FROM sessions WHERE expires_at<?", (now,))
    db.execute("INSERT INTO sessions(token_hash,user_id,csrf,expires_at,created_at) VALUES(?,?,?,?,?)",
               (hashlib.sha256(token.encode()).hexdigest(), user_id, csrf, now + SESSION_SECONDS, now))
    return token, csrf


def session_cookie(token: str, secure: bool, cookie_name: str = COOKIE_NAME) -> str:
    cookie = http.cookies.SimpleCookie()
    cookie[cookie_name] = token
    morsel = cookie[cookie_name]
    morsel["path"] = "/"
    morsel["httponly"] = True
    morsel["samesite"] = "Strict"
    morsel["max-age"] = str(SESSION_SECONDS)
    if secure:
        morsel["secure"] = True
    return morsel.OutputString()


def records_for_user(db: sqlite3.Connection, user: dict) -> dict:
    role = user["role"]
    if role in {"super_admin", "admin", "sales_manager"}:
        return apply_report_window(db, user, {key: get_records(db, key) for key in COLLECTIONS})

    all_deli = get_records(db, "deli")
    all_sales = get_records(db, "sales")
    all_assign = get_records(db, "assign")
    all_rcv = get_records(db, "rcv")
    all_short = get_records(db, "short")
    if role == "customer":
        customer_ids = {user.get("profileId")} if user.get("profileId") else set()
        rcv = [r for r in all_rcv if str(r.get("customerId") or "") in customer_ids]
        customers = [{k: v for k, v in c.items() if not k.startswith("_")} for c in get_records(db, "cust") if c.get("id") in customer_ids]
        rcv_ids = {r.get("id") for r in rcv}
        payments = [p for p in get_records(db, "pay") if p.get("receivableId") in rcv_ids]
        return apply_report_window(db, user, {"rcv": rcv, "cust": customers, "sales": [], "deli": [], "assign": [], "pay": payments, "audit": [], "short": []})
    if role == "supervisor":
        delivery_ids = set(user.get("supervisorDeliveryIds", []))
        rcv = [r for r in all_rcv if r.get("deliveryManId") in delivery_ids]
        deli = [d for d in all_deli if d.get("id") in delivery_ids]
        sales_ids = {a.get("salesmanId") for a in all_assign if a.get("deliveryManId") in delivery_ids and a.get("salesmanId")}
        sales = [s for s in all_sales if s.get("id") in sales_ids]
        assignments = [a for a in all_assign if a.get("deliveryManId") in delivery_ids]
    elif role == "deliveryman":
        delivery_ids = {user["profileId"]} if user["profileId"] else set()
        sales_ids = {a.get("salesmanId") for a in all_assign if a.get("deliveryManId") in delivery_ids and a.get("salesmanId")}
        rcv = [r for r in all_rcv if r.get("deliveryManId") in delivery_ids]
        deli = [d for d in all_deli if d.get("id") in delivery_ids]
        sales = [s for s in all_sales if s.get("id") in sales_ids]
        assignments = [a for a in all_assign if a.get("deliveryManId") in delivery_ids]
    else:  # A DSR salesman only sees their own profile and receivables.
        sales_ids = {user["profileId"]} if user["profileId"] else set()
        assignments = [a for a in all_assign if a.get("salesmanId") in sales_ids]
        delivery_ids = {a.get("deliveryManId") for a in assignments if a.get("deliveryManId")}
        rcv = [r for r in all_rcv if r.get("salesmanId") in sales_ids]
        deli = [d for d in all_deli if d.get("id") in delivery_ids]
        sales = [s for s in all_sales if s.get("id") in sales_ids]

    # Customer NAMES and master details are shared with every working role so
    # anyone can reference a customer during data entry; balances and history
    # stay scoped because those are always computed from the role's own
    # receivables (rcv) and payments above — never from the customer record.
    customers = [{k: v for k, v in c.items() if not k.startswith("_")}
                 for c in get_records(db, "cust")]
    rcv_ids = {r.get("id") for r in rcv}
    payments = [p for p in get_records(db, "pay") if p.get("receivableId") in rcv_ids]
    if role == "supervisor":
        worker_ids = delivery_ids | sales_ids
        shortages = [s for s in all_short if s.get("workerProfileId") in worker_ids]
    elif role == "deliveryman":
        shortages = [s for s in all_short if s.get("workerProfileId") == user.get("profileId")]
    else:  # salesman
        shortages = [s for s in all_short if s.get("workerProfileId") == user.get("profileId")]
    return apply_report_window(db, user, {"rcv": rcv, "cust": customers, "sales": sales, "deli": deli,
                                         "assign": assignments, "pay": payments, "audit": [], "short": shortages})


def can_access_receivable(db: sqlite3.Connection, user: dict, row: dict) -> bool:
    if not in_report_window(db, user, row):
        return False
    role = user["role"]
    if role in {"super_admin", "admin"}:
        return True
    if role == "supervisor":
        return row.get("deliveryManId") in set(user.get("supervisorDeliveryIds", []))
    if role == "deliveryman":
        return bool(user.get("profileId")) and row.get("deliveryManId") == user["profileId"]
    if role == "customer":
        return bool(user.get("profileId")) and row.get("customerId") == user["profileId"]
    return bool(user.get("profileId")) and row.get("salesmanId") == user["profileId"]


def apply_collection_change(db: sqlite3.Connection, user: dict, collection: str, rows) -> None:
    """Run replace_collection and audit the resulting per-record differences."""
    before = {str(row.get("id")): row for row in get_records(db, collection)}
    replace_collection(db, user, collection, rows)
    after = {str(row.get("id")): row for row in get_records(db, collection)}
    for record_id in sorted(set(before) | set(after)):
        old, new = before.get(record_id), after.get(record_id)
        if old == new:
            continue
        action = "create" if old is None else "delete" if new is None else "update"
        item = new or old or {}
        label = item.get("name") or item.get("invoice") or record_id
        fields = sorted(key for key in set(old or {}) | set(new or {}) if (old or {}).get(key) != (new or {}).get(key) and not key.startswith("_"))
        changes = ", ".join(f"{key}: {(old or {}).get(key, '—')} → {(new or {}).get(key, '—')}" for key in fields[:8])
        details = f"{action.title()} {label}" + (f"; {changes}" if changes else "")
        audit(db, user, action, collection, record_id, details)


def replace_collection(db: sqlite3.Connection, user: dict, collection: str, rows) -> None:
    if collection not in COLLECTIONS or collection == "audit":
        raise ValueError("That record type cannot be changed here.")
    if collection == "short":
        raise PermissionError("Worker shortages are recorded with the Record Shortage action so the linked invoice and audit trail stay correct.")
    if not isinstance(rows, list) or len(rows) > 50000 or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Expected a valid list of records.")
    role = user["role"]
    page_for_collection = {"rcv": "receivables", "cust": "customers", "sales": "salesmen", "deli": "deliverymen", "assign": "deliverymen", "pay": "payments"}
    if not page_allowed(db, user, page_for_collection.get(collection, "")):
        # Field staff can add a brand-new customer inline while recording a
        # receivable even though the Customers page itself is not in their menu.
        if not (collection == "cust" and role in {"supervisor", "salesman", "deliveryman"} and page_allowed(db, user, "receivables")):
            raise PermissionError("This section is disabled for your role.")
    existing = get_records(db, collection)
    existing_by_id = {str(row.get("id")): row for row in existing}
    incoming_by_id = {}
    for row in rows:
        record_id = str(row.get("id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", record_id) or record_id in incoming_by_id:
            raise ValueError("Every record needs a unique ID.")
        incoming_by_id[record_id] = row

    if role in {"super_admin", "admin"}:
        if collection == "rcv":
            visible_data = records_for_user(db, user)
            visible_ids = {str(row.get("id")) for row in visible_data.get(collection, [])}
            hidden_ids = set(existing_by_id) - visible_ids
            if set(incoming_by_id) & hidden_ids:
                raise PermissionError("Your report history rule hides one or more records in this request. Refresh and retry.")
            for rid in visible_ids & set(incoming_by_id):
                if existing_by_id[rid] != incoming_by_id[rid] and not in_edit_window(db, user, existing_by_id[rid]):
                    raise PermissionError("This receivable is outside your account's allowed edit window.")
            for rid in visible_ids - set(incoming_by_id):
                if not in_edit_window(db, user, existing_by_id[rid]):
                    raise PermissionError("This receivable is outside your account's allowed edit window.")
        elif collection == "pay":
            visible_ids = {str(row.get("id")) for row in records_for_user(db, user).get(collection, [])}
            hidden_ids = set(existing_by_id) - visible_ids
            if set(incoming_by_id) & hidden_ids:
                raise PermissionError("Your report history rule hides one or more payment records. Refresh and retry.")
        if collection == "cust":
            if any(not valid_customer_name(row.get("name")) for row in incoming_by_id.values()):
                raise ValueError("Every customer needs a real name; placeholder names are not allowed.")
        if collection == "rcv":
            customers = {str(row.get("id")): row for row in get_records(db, "cust")}
            sales_ids = {str(row.get("id")) for row in get_records(db, "sales")}
            delivery_ids = {str(row.get("id")) for row in get_records(db, "deli")}
            assignment_pairs = {(str(row.get("salesmanId")), str(row.get("deliveryManId")))
                                for row in get_records(db, "assign")}
            for row in incoming_by_id.values():
                customer = customers.get(str(row.get("customerId") or ""))
                if not customer or not valid_customer_name(customer.get("name")):
                    raise ValueError("Every receivable needs a named customer.")
                salesman_id = str(row.get("salesmanId") or "")
                delivery_id = str(row.get("deliveryManId") or "")
                if salesman_id not in sales_ids:
                    raise ValueError("Every receivable needs an assigned DSR.")
                if delivery_id not in delivery_ids:
                    raise ValueError("Every receivable needs an assigned delivery route.")
                if (salesman_id, delivery_id) not in assignment_pairs:
                    raise ValueError("The selected DSR must be assigned to that delivery route first.")
        removed_ids = set(existing_by_id) - set(incoming_by_id)
        if collection == "cust" and removed_ids:
            linked_receivable = any(str(row.get("customerId") or "") in removed_ids for row in get_records(db, "rcv"))
            if linked_receivable:
                raise ValueError("This customer is linked to receivables. Reassign or merge those records first.")
        if collection == "assign":
            incoming_pairs = {(str(row.get("salesmanId") or ""), str(row.get("deliveryManId") or ""))
                              for row in incoming_by_id.values()}
            required_pairs = {(str(row.get("salesmanId") or ""), str(row.get("deliveryManId") or ""))
                              for row in get_records(db, "rcv")}
            required_pairs = {(sales_id, delivery_id) for (sales_id, delivery_id) in required_pairs if delivery_id}
            if not required_pairs.issubset(incoming_pairs):
                raise ValueError("A DSR-route assignment is used by receivables. Reassign those receivables first.")
        if collection in {"sales", "deli"}:
            if removed_ids:
                if collection == "sales":
                    linked = any(row.get("salesmanId") in removed_ids for row in get_records(db, "rcv")) or any(row.get("salesmanId") in removed_ids for row in get_records(db, "assign"))
                else:
                    linked = any(row.get("deliveryManId") in removed_ids for row in get_records(db, "rcv")) or any(row.get("deliveryManId") in removed_ids for row in get_records(db, "assign")) or bool(db.execute("SELECT 1 FROM supervisor_team WHERE deliveryman_id IN (%s) LIMIT 1" % ",".join("?" for _ in removed_ids), tuple(removed_ids)).fetchone())
                linked_users = bool(db.execute("SELECT 1 FROM users WHERE profile_id IN (%s) LIMIT 1" % ",".join("?" for _ in removed_ids), tuple(removed_ids)).fetchone())
                if linked or linked_users:
                    raise ValueError("This profile is linked to users or business records. Deactivate it instead of deleting it.")
            for rid, old in existing_by_id.items():
                new = incoming_by_id.get(rid)
                if new and old.get("active", True) and new.get("active") is False:
                    profile_role = "salesman" if collection == "sales" else "deliveryman"
                    linked_login = db.execute("SELECT 1 FROM users WHERE role=? AND profile_id=? AND active=1 LIMIT 1", (profile_role, rid)).fetchone()
                    team_ref = db.execute("SELECT 1 FROM supervisor_team WHERE deliveryman_id=? LIMIT 1", (rid,)).fetchone() if collection == "deli" else None
                    if linked_login or team_ref:
                        raise ValueError("Disable the linked login and remove the route from supervisor teams before deactivating this profile.")
        persisted = dict(existing_by_id) if collection in {"rcv", "pay"} else {}
        persisted.update(incoming_by_id)
        db.execute("DELETE FROM records WHERE collection=?", (collection,))
        db.executemany("INSERT INTO records(collection,id,payload) VALUES(?,?,?)",
                       [(collection, rid, json_dump(row)) for rid, row in persisted.items()])
        return

    if role in {"supervisor"} and collection == "cust":
        scope = records_for_user(db, user)
        visible_ids = {str(row.get("id")) for row in scope["cust"]}
        team_ids = set(user.get("supervisorDeliveryIds", []))
        new_rows = []
        for rid, row in incoming_by_id.items():
            current = existing_by_id.get(rid)
            if current:
                public_current = {k: v for k, v in current.items() if not k.startswith("_")}
                public_row = {k: v for k, v in row.items() if not k.startswith("_")}
                if rid not in visible_ids or canonical_fields(public_current) != canonical_fields(public_row):
                    raise PermissionError("You may add new customers on your team routes, but only an administrator can edit existing customer profiles.")
            else:
                if db.execute("SELECT 1 FROM records WHERE collection='cust' AND id=?", (rid,)).fetchone():
                    raise PermissionError("That customer record is outside your account.")
                if not valid_customer_name(row.get("name")):
                    raise ValueError("Enter a real customer name; placeholder names are not allowed.")
                if len(str(row.get("name", "")).strip()) > 160:
                    raise ValueError("Customer names may contain up to 160 characters.")
                if str(row.get("deliveryManId") or "") not in team_ids:
                    raise ValueError("Set the new customer's delivery route to one of your team routes.")
                owned = dict(row)
                owned["_createdBy"] = user["id"]
                new_rows.append((collection, rid, json_dump(owned)))
        if any(rid not in incoming_by_id for rid in visible_ids):
            raise PermissionError("Only an administrator can delete customer profiles.")
        db.executemany("INSERT INTO records(collection,id,payload) VALUES(?,?,?)", new_rows)
        return

    if role in {"salesman", "deliveryman"} and collection == "cust":
        scope = records_for_user(db, user)
        visible_ids = {str(row.get("id")) for row in scope["cust"]}
        new_rows = []
        for rid, row in incoming_by_id.items():
            current = existing_by_id.get(rid)
            if current:
                public_current = {k: v for k, v in current.items() if not k.startswith("_")}
                public_row = {k: v for k, v in row.items() if not k.startswith("_")}
                if rid not in visible_ids or canonical_fields(public_current) != canonical_fields(public_row):
                    raise PermissionError("You may add customer records, but only an administrator can edit existing customer profiles.")
            else:
                if db.execute("SELECT 1 FROM records WHERE collection='cust' AND id=?", (rid,)).fetchone():
                    raise PermissionError("That customer record is outside your account.")
                if not valid_customer_name(row.get("name")):
                    raise ValueError("Enter a real customer name; placeholder names are not allowed.")
                if len(str(row.get("name", "")).strip()) > 160:
                    raise ValueError("Customer names may contain up to 160 characters.")
                owned = dict(row)
                if role == "salesman":
                    owned["_ownerSalesmanId"] = user["profileId"]
                else:
                    owned["_ownerDeliveryManId"] = user["profileId"]
                owned["_createdBy"] = user["id"]
                new_rows.append((collection, rid, json_dump(owned)))
        if any(rid not in incoming_by_id for rid in visible_ids):
            raise PermissionError("Only an administrator can delete customer profiles.")
        db.executemany("INSERT INTO records(collection,id,payload) VALUES(?,?,?)", new_rows)
        return

    if role == "salesman" and collection == "rcv":
        scope_ids = {str(row.get("id")) for row in records_for_user(db, user)["rcv"]}
        assignments = get_records(db, "assign")
        delivery_ids = {a.get("deliveryManId") for a in assignments if a.get("salesmanId") == user["profileId"]}
        visible_customer_ids = {str(row.get("id")) for row in records_for_user(db, user)["cust"]}
        for rid, row in incoming_by_id.items():
            current = existing_by_id.get(rid)
            if current:
                if canonical_fields(current) == canonical_fields(row):
                    continue
                if rid not in scope_ids:
                    raise PermissionError("That receivable is outside your DSR profile.")
                editable = {"notes", "dueDate", "reference"}
                derived = {"agingBucket", "status"}
                protected_diff = {key for key in current if key in row and key not in editable and key not in derived and current.get(key) != row.get(key)}
                editable_diff = {key for key in editable if key in row and current.get(key) != row.get(key)}
                if not protected_diff and not editable_diff:
                    continue
                if protected_diff or not editable_diff or not in_edit_window(db, user, current):
                    raise PermissionError("DSR accounts can only update notes, due date and reference within the permitted edit window.")
                safe = dict(current)
                for key in ("notes", "dueDate", "reference"):
                    if key in row: safe[key] = row[key]
                safe["status"] = "paid" if float(safe.get("balance", 0) or 0) <= 0 else "overdue" if safe.get("dueDate") and str(safe["dueDate"]) < datetime.now(timezone.utc).date().isoformat() else "partial" if float(safe.get("paid", 0) or 0) > 0 else "pending"
                if "agingBucket" in row: safe["agingBucket"] = row["agingBucket"]
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(safe), rid))
                continue
            if db.execute("SELECT 1 FROM records WHERE collection='rcv' AND id=?", (rid,)).fetchone():
                raise PermissionError("That receivable is outside your account.")
            if row.get("salesmanId") != user["profileId"]:
                raise PermissionError("New receivables must belong to your DSR profile.")
            try:
                amount, paid = float(row.get("amount", 0) or 0), float(row.get("paid", 0) or 0)
            except (TypeError, ValueError):
                raise ValueError("Enter a valid receivable amount and payment.")
            if not math.isfinite(amount) or not math.isfinite(paid) or amount <= 0 or paid < 0 or paid > amount or amount > 10**12:
                raise ValueError("Receivable amounts must be positive and paid cannot exceed the amount.")
            if paid > 0:
                raise PermissionError("DSR accounts record customer orders. Delivery staff record cash collected.")
            row = dict(row)
            row["amount"], row["paid"], row["balance"] = amount, paid, amount - paid
            due = str(row.get("dueDate", ""))[:10]
            row["status"] = "paid" if row["balance"] <= 0 else "partial" if paid > 0 else "overdue" if due and due < datetime.now(timezone.utc).date().isoformat() else "pending"
            if not row.get("deliveryManId") or row.get("deliveryManId") not in delivery_ids:
                raise PermissionError("Choose a delivery route assigned to your DSR.")
            if not row.get("customerId") or str(row["customerId"]) not in visible_customer_ids:
                raise PermissionError("Choose a customer already visible to your DSR, or create a new one.")
            db.execute("INSERT INTO records(collection,id,payload) VALUES(?,?,?)", (collection, rid, json_dump(row)))
        if any(rid not in incoming_by_id for rid in scope_ids):
            raise PermissionError("Only an administrator can delete receivables.")
        return

    if role == "deliveryman" and collection == "rcv":
        visible_ids = {str(row.get("id")) for row in records_for_user(db, user)["rcv"]}
        assignments = get_records(db, "assign")
        route_sales_ids = {str(a.get("salesmanId")) for a in assignments if str(a.get("deliveryManId") or "") == str(user.get("profileId") or "")}
        visible_customer_ids = {str(row.get("id")) for row in records_for_user(db, user)["cust"]}
        allowed = {"notes", "dueDate", "reference", "agingBucket", "status"}
        for rid, row in incoming_by_id.items():
            current = existing_by_id.get(rid)
            if current:
                if canonical_fields(current) == canonical_fields(row):
                    continue
                if rid not in visible_ids:
                    raise PermissionError("That receivable is outside your route.")
                editable = {"notes", "dueDate", "reference"}
                protected_diff = {key for key in current if key in row and key not in allowed and current.get(key) != row.get(key)}
                editable_diff = {key for key in editable if key in row and current.get(key) != row.get(key)}
                if not protected_diff and not editable_diff:
                    continue
                if protected_diff or not in_edit_window(db, user, current):
                    raise PermissionError("This receivable is outside the permitted edit fields or edit window.")
                safe = dict(current)
                for key in ("notes", "dueDate", "reference"):
                    if key in row: safe[key] = row[key]
                safe["status"] = "paid" if float(safe.get("balance", 0) or 0) <= 0 else "overdue" if safe.get("dueDate") and str(safe["dueDate"]) < datetime.now(timezone.utc).date().isoformat() else "partial" if float(safe.get("paid", 0) or 0) > 0 else "pending"
                if "agingBucket" in row: safe["agingBucket"] = row["agingBucket"]
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(safe), rid))
                continue
            if db.execute("SELECT 1 FROM records WHERE collection='rcv' AND id=?", (rid,)).fetchone():
                raise PermissionError("That receivable is outside your route.")
            if str(row.get("deliveryManId") or "") != str(user.get("profileId") or ""):
                raise PermissionError("New receivables recorded by a delivery man must belong to your own route.")
            if str(row.get("salesmanId") or "") not in route_sales_ids:
                raise PermissionError("Choose a DSR assigned to your delivery route.")
            if not row.get("customerId") or str(row["customerId"]) not in visible_customer_ids:
                raise PermissionError("Choose a customer on your route, or ask your supervisor to add one.")
            try:
                amount, paid = float(row.get("amount", 0) or 0), float(row.get("paid", 0) or 0)
            except (TypeError, ValueError):
                raise ValueError("Enter a valid receivable amount.")
            if not math.isfinite(amount) or not math.isfinite(paid) or amount <= 0 or paid != 0 or amount > 10**12:
                raise ValueError("Receivable amounts must be positive; record cash with Collect after creating the order.")
            row = dict(row)
            row["amount"], row["paid"], row["balance"] = amount, 0.0, amount
            due = str(row.get("dueDate", ""))[:10]
            row["status"] = "paid" if row["balance"] <= 0 else "overdue" if due and due < datetime.now(timezone.utc).date().isoformat() else "pending"
            db.execute("INSERT INTO records(collection,id,payload) VALUES(?,?,?)", (collection, rid, json_dump(row)))
        if any(rid not in incoming_by_id for rid in visible_ids):
            raise PermissionError("Only an administrator can delete receivables.")
        return

    if role == "supervisor" and collection == "rcv":
        team_ids = set(str(x) for x in user.get("supervisorDeliveryIds", []))
        visible_ids = {str(row.get("id")) for row in records_for_user(db, user)["rcv"]}
        assignments = get_records(db, "assign")
        visible_customer_ids = {str(row.get("id")) for row in records_for_user(db, user)["cust"]}
        allowed = {"notes", "dueDate", "reference", "agingBucket", "status"}
        for rid, row in incoming_by_id.items():
            current = existing_by_id.get(rid)
            if current:
                if canonical_fields(current) == canonical_fields(row):
                    continue
                if rid not in visible_ids:
                    raise PermissionError("That receivable is outside your team routes.")
                editable = {"notes", "dueDate", "reference"}
                protected_diff = {key for key in current if key in row and key not in allowed and current.get(key) != row.get(key)}
                editable_diff = {key for key in editable if key in row and current.get(key) != row.get(key)}
                if not protected_diff and not editable_diff:
                    continue
                if protected_diff or not in_edit_window(db, user, current):
                    raise PermissionError("This receivable is outside the permitted edit fields or edit window.")
                safe = dict(current)
                for key in ("notes", "dueDate", "reference"):
                    if key in row: safe[key] = row[key]
                safe["status"] = "paid" if float(safe.get("balance", 0) or 0) <= 0 else "overdue" if safe.get("dueDate") and str(safe["dueDate"]) < datetime.now(timezone.utc).date().isoformat() else "partial" if float(safe.get("paid", 0) or 0) > 0 else "pending"
                if "agingBucket" in row: safe["agingBucket"] = row["agingBucket"]
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(safe), rid))
                continue
            if db.execute("SELECT 1 FROM records WHERE collection='rcv' AND id=?", (rid,)).fetchone():
                raise PermissionError("That receivable is outside your team routes.")
            delivery_id = str(row.get("deliveryManId") or "")
            salesman_id = str(row.get("salesmanId") or "")
            if delivery_id not in team_ids:
                raise PermissionError("New receivables recorded by a supervisor must use one of your team routes.")
            if not any(str(a.get("salesmanId")) == salesman_id and str(a.get("deliveryManId")) == delivery_id for a in assignments):
                raise PermissionError("Choose a DSR assigned to that team route.")
            if not row.get("customerId") or str(row["customerId"]) not in visible_customer_ids:
                raise PermissionError("Choose a visible customer.")
            try:
                amount, paid = float(row.get("amount", 0) or 0), float(row.get("paid", 0) or 0)
            except (TypeError, ValueError):
                raise ValueError("Enter a valid receivable amount.")
            if not math.isfinite(amount) or not math.isfinite(paid) or amount <= 0 or paid != 0 or amount > 10**12:
                raise ValueError("Receivable amounts must be positive; record cash with Collect after creating the order.")
            row = dict(row)
            row["amount"], row["paid"], row["balance"] = amount, 0.0, amount
            due = str(row.get("dueDate", ""))[:10]
            row["status"] = "paid" if row["balance"] <= 0 else "overdue" if due and due < datetime.now(timezone.utc).date().isoformat() else "pending"
            db.execute("INSERT INTO records(collection,id,payload) VALUES(?,?,?)", (collection, rid, json_dump(row)))
        if any(rid not in incoming_by_id for rid in visible_ids):
            raise PermissionError("Only an administrator can delete receivables.")
        return

    if role in {"supervisor", "deliveryman"} and collection == "rcv":
        visible_ids = {str(row.get("id")) for row in records_for_user(db, user)["rcv"]}
        if set(incoming_by_id) - set(existing_by_id) or visible_ids - set(incoming_by_id):
            raise PermissionError("This role can only make permitted changes to existing assigned receivables.")
        allowed = {"notes", "dueDate", "reference", "agingBucket", "status"}
        for rid in visible_ids:
            old, new = existing_by_id[rid], incoming_by_id[rid]
            changed = {key for key in set(old) | set(new) if old.get(key) != new.get(key)}
            if not changed:
                continue
            if changed - allowed or not in_edit_window(db, user, old):
                raise PermissionError("This receivable is outside the permitted edit fields or edit window.")
            safe = dict(old)
            for key in ("notes", "dueDate", "reference"):
                if key in new: safe[key] = new[key]
            safe["status"] = "paid" if float(safe.get("balance", 0) or 0) <= 0 else "overdue" if safe.get("dueDate") and str(safe["dueDate"]) < datetime.now(timezone.utc).date().isoformat() else "partial" if float(safe.get("paid", 0) or 0) > 0 else "pending"
            if "agingBucket" in new: safe["agingBucket"] = new["agingBucket"]
            db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(safe), rid))
        return

    raise PermissionError("Your role has read-only access to this section.")


class Handler(BaseHTTPRequestHandler):
    server_version = "GCM"
    protocol_version = "HTTP/1.1"

    def version_string(self):
        return "GCM"  # never reveal the Python/runtime version

    @property
    def secure_cookie(self) -> bool:
        if getattr(self.server, "gcm_tls", False) or os.environ.get("GCM_COOKIE_SECURE") == "1":
            return True
        # Behind a TLS-terminating proxy (Render, Koyeb): honor the forwarded scheme.
        return (self.headers.get("X-Forwarded-Proto") or "").lower() == "https"

    @property
    def session_cookie_name(self) -> str:
        # Browsers do not scope cookies by port. Keep HTTP and HTTPS sessions
        # separate so the plaintext test listener cannot overwrite TLS cookies.
        return COOKIE_NAME if self.secure_cookie else COOKIE_NAME + "_http"

    def log_message(self, fmt, *args):
        # Never log request bodies (passwords and other private fields).
        super().log_message(fmt, *args)

    def send_headers(self, content_type: str, length: int, cache: str = "no-store") -> None:
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        if self.secure_cookie:
            self.send_header("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
            self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")

    def send_plaintext(self, status: int, text: str) -> None:
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_headers("text/plain; charset=utf-8", len(body), "no-cache")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, status: int, payload, headers: dict | None = None) -> None:
        if status in (401, 403, 405, 429):
            # Early rejections never read the request body; closing prevents
            # keep-alive request desync at TLS-terminating proxies.
            self.close_connection = True
        body = json_dump(payload).encode("utf-8")
        self.send_response(status)
        self.send_headers("application/json; charset=utf-8", len(body))
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self, max_bytes: int = 8 * 1024 * 1024):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Invalid request length.")
        if length < 0 or length > max_bytes:
            raise ValueError("Request is too large.")
        raw = self.rfile.read(length)
        try:
            result = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("Request must contain valid JSON.")
        if not isinstance(result, dict):
            raise ValueError("Request must be a JSON object.")
        return result

    def cookie_token(self) -> str:
        cookie = http.cookies.SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
            name = self.session_cookie_name
            return cookie[name].value if name in cookie else ""
        except http.cookies.CookieError:
            return ""

    def session(self, require_csrf: bool = False):
        token = self.cookie_token()
        if not token:
            return None
        with db_connection() as db:
            found = user_from_session(db, token)
        if not found:
            return None
        user, csrf = found
        if require_csrf and not hmac.compare_digest(self.headers.get("X-CSRF-Token", ""), csrf):
            raise PermissionError("Session check failed. Refresh and sign in again.")
        return user

    def require_session(self, csrf: bool = False, allow_password_setup: bool = False):
        user = self.session(csrf)
        if not user:
            self.send_json(401, {"error": "Please sign in again."})
            return None
        if user.get("mustChangePassword") and not allow_password_setup:
            self.send_json(403, {"error": "Change your temporary password before using the application."})
            return None
        return user

    def audit_denied_request(self, path: str) -> None:
        try:
            actor = self.session()
            if actor:
                with db_connection() as db:
                    audit(db, actor, "access_denied", "api", path[:120], f"Rejected {self.command} {path[:120]} from {self.client_address[0]}")
        except Exception:
            pass

    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path.startswith("/api/"):
            try:
                return self.api_get(path)
            except PermissionError as exc:
                self.audit_denied_request(path)
                return self.send_json(403, {"error": str(exc)})
            except Exception as exc:
                print("API GET error:", type(exc).__name__, file=sys.stderr)
                return self.send_json(500, {"error": "The server could not complete that request."})
        return self.static_get(path)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        if not path.startswith("/api/"):
            return self.send_json(404, {"error": "Not found."})
        try:
            return self.api_post(path)
        except PermissionError as exc:
            self.audit_denied_request(path)
            self.send_json(403, {"error": str(exc)})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception as exc:
            print("API POST error:", type(exc).__name__, file=sys.stderr)
            self.send_json(500, {"error": "The server could not complete that request."})

    def do_PUT(self):
        path = unquote(urlparse(self.path).path)
        try:
            user = self.require_session(csrf=True)
            if not user:
                return
            if path.startswith("/api/data/"):
                parts = [part for part in path.split("/") if part]
                collection = parts[2] if len(parts) >= 3 else ""
                body = self.read_json()
                with db_connection() as db:
                    db.execute("BEGIN IMMEDIATE")
                    try:
                        if len(parts) >= 4:
                            record_id = unquote(parts[3])[:100]
                            rows = [row for row in get_records(db, collection) if str(row.get("id")) != record_id]
                            if not body.get("delete"):
                                record = body.get("record")
                                if not isinstance(record, dict):
                                    raise ValueError("Expected a record object.")
                                if str(record.get("id")) != record_id:
                                    raise ValueError("Record ID does not match the request.")
                                rows.append(record)
                            apply_collection_change(db, user, collection, rows)
                            saved = get_record(db, collection, record_id)
                        else:
                            apply_collection_change(db, user, collection, body.get("records"))
                            saved = None
                        db.execute("COMMIT")
                    except Exception:
                        db.execute("ROLLBACK")
                        raise
                return self.send_json(200, {"ok": True, "record": saved})
            if path == "/api/settings":
                if user["role"] not in {"super_admin", "admin"}:
                    raise PermissionError("Only an administrator can change company settings.")
                with db_connection() as db:
                    if not page_allowed(db, user, "settings"):
                        raise PermissionError("Settings are disabled for your role.")
                body = self.read_json()
                name = re.sub(r"\s+", " ", str(body.get("companyName", "")).strip())[:100]
                if not name:
                    raise ValueError("Company name is required.")
                with db_connection() as db:
                    db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('company_name',?)", (name,))
                    if "companyProfile" in body:
                        profile = body["companyProfile"]
                        if not isinstance(profile, dict):
                            raise ValueError("Company contact details must be an object.")
                        sanitized = {
                            "tagline": re.sub(r"\s+", " ", str(profile.get("tagline", "")).strip())[:120],
                            "phone": re.sub(r"\s+", " ", str(profile.get("phone", "")).strip())[:80],
                            "email": re.sub(r"\s+", " ", str(profile.get("email", "")).strip())[:120],
                            "address": re.sub(r"\s+", " ", str(profile.get("address", "")).strip())[:250],
                        }
                        db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('company_profile',?)", (json_dump(sanitized),))
                        audit(db, user, "update", "settings", "company_profile", "Updated company contact information")
                    if "rolePolicies" in body:
                        incoming = body["rolePolicies"]
                        if not isinstance(incoming, dict):
                            raise ValueError("Role policies must be an object.")
                        policies = role_policies(db)
                        for role, values in incoming.items():
                            if role not in ROLES or not isinstance(values, dict):
                                raise ValueError("A role policy is invalid.")
                            if user["role"] != "super_admin" and role in {"super_admin", "admin"}:
                                current_policy = policies[role]
                                if any(values.get(key, current_policy[key]) != current_policy[key] for key in ("editEnabled", "editWindowDays", "reportRangeDays", "customerStatements", "pages")):
                                    raise PermissionError("Only a super admin can change Admin or Super Admin role policies.")
                            edit_enabled = values.get("editEnabled", policies[role]["editEnabled"])
                            edit_days = values.get("editWindowDays", policies[role]["editWindowDays"])
                            report_days = values.get("reportRangeDays", policies[role]["reportRangeDays"])
                            customer_statements = values.get("customerStatements", policies[role]["customerStatements"])
                            pages = values.get("pages", policies[role]["pages"])
                            if not isinstance(edit_enabled, bool):
                                raise ValueError("Edit permission must be enabled or disabled.")
                            if not isinstance(customer_statements, bool):
                                raise ValueError("Customer statement access must be enabled or disabled.")
                            if any(not isinstance(value, int) or value < 0 or value > 3650 for value in (edit_days, report_days)):
                                raise ValueError("Edit and report windows must be from 0 to 3650 days; 0 means unlimited.")
                            if not isinstance(pages, list) or not pages or any(not isinstance(page, str) or page not in PAGE_KEYS for page in pages):
                                raise ValueError("Choose at least one valid page for each role.")
                            if role == "super_admin" and not {"settings", "users"}.issubset(set(pages)):
                                raise ValueError("The Super Admin must retain Settings and User Management access.")
                            if role == "super_admin" and not customer_statements:
                                raise ValueError("The Super Admin must retain customer statement access.")
                            policies[role] = {"editEnabled": edit_enabled, "editWindowDays": edit_days, "reportRangeDays": report_days, "customerStatements": customer_statements, "pages": sorted(set(pages))}
                        db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('role_policies',?)", (json_dump(policies),))
                        audit(db, user, "update", "settings", "role_policies", "Updated role edit and report access policies")
                    if "appConfig" in body:
                        with db_connection() as cfg_db:
                            current_config = app_config(cfg_db)
                        merged_config, changed_keys = sanitize_app_config(body["appConfig"], current_config)
                        db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('app_config',?)", (json_dump(merged_config),))
                        audit(db, user, "update", "settings", "app_config",
                              "Updated shared business settings for every device" + (f": {', '.join(changed_keys[:6])}" if changed_keys else ""))
                    audit(db, user, "update", "settings", "company_name", "Updated company name")
                with db_connection() as cfg_db:
                    final_config = app_config(cfg_db)
                return self.send_json(200, {"ok": True, "companyName": name, "appConfig": final_config})
            if path.startswith("/api/users/"):
                return self.user_update(path.rsplit("/", 1)[-1], user, self.read_json())
            return self.send_json(404, {"error": "Not found."})
        except PermissionError as exc:
            self.audit_denied_request(path)
            self.send_json(403, {"error": str(exc)})
        except ValueError as exc:
            self.send_json(400, {"error": str(exc)})
        except Exception as exc:
            print("API PUT error:", type(exc).__name__, file=sys.stderr)
            self.send_json(500, {"error": "The server could not complete that request."})

    def do_DELETE(self):
        path = unquote(urlparse(self.path).path)
        try:
            user = self.require_session(csrf=True)
            if not user:
                return
            if path.startswith("/api/users/"):
                return self.user_update(path.rsplit("/", 1)[-1], user, {"active": False})
            if path.startswith("/api/data/"):
                parts = [part for part in path.split("/") if part]
                if len(parts) >= 4:
                    collection, record_id = parts[2], unquote(parts[3])[:100]
                    with db_connection() as db:
                        db.execute("BEGIN IMMEDIATE")
                        try:
                            rows = [row for row in get_records(db, collection) if str(row.get("id")) != record_id]
                            apply_collection_change(db, user, collection, rows)
                            db.execute("COMMIT")
                        except Exception:
                            db.execute("ROLLBACK")
                            raise
                    return self.send_json(200, {"ok": True, "record": None})
            return self.send_json(404, {"error": "Not found."})
        except PermissionError as exc:
            self.audit_denied_request(path)
            self.send_json(403, {"error": str(exc)})
        except Exception as exc:
            print("API DELETE error:", type(exc).__name__, file=sys.stderr)
            self.send_json(500, {"error": "The server could not complete that request."})

    def api_get(self, path: str):
        if path == "/api/status":
            with db_connection() as db:
                count = db.execute("SELECT COUNT(*) FROM users WHERE role='super_admin'").fetchone()[0]
            return self.send_json(200, {"initialized": bool(count), "appName": "Guled Credit Management"})
        if path == "/api/session":
            token = self.cookie_token()
            with db_connection() as db:
                found = user_from_session(db, token) if token else None
                has_admin = bool(db.execute("SELECT 1 FROM users WHERE role='super_admin' AND active=1 LIMIT 1").fetchone())
            if not found:
                return self.send_json(401, {"initialized": has_admin})
            user, csrf = found
            return self.send_json(200, {"user": user, "csrf": csrf})
        user = self.require_session()
        if not user:
            return
        if path == "/api/bootstrap":
            with db_connection() as db:
                data = records_for_user(db, user)
                # Keep bootstrap lean: the app only reviews recent activity;
                # full history stays on the server for exports/audits.
                if isinstance(data.get("audit"), list) and len(data["audit"]) > 2500:
                    data["audit"] = data["audit"][-2500:]
                company = db.execute("SELECT value FROM app_meta WHERE key='company_name'").fetchone()
                profile_row = db.execute("SELECT value FROM app_meta WHERE key='company_profile'").fetchone()
                try:
                    company_profile = json.loads(profile_row[0]) if profile_row else {}
                except (TypeError, json.JSONDecodeError):
                    company_profile = {}
                policy = effective_policy(db, user, "editEnabled")
                policies = role_policies(db) if user["role"] in {"super_admin", "admin"} else None
                pages = effective_pages(db, user)
                shared = app_config(db)
                capabilities = role_capabilities(user["role"], bool(policy),
                                                 role_policies(db)[user["role"]].get("customerStatements", False))
                capabilities["createReceivable"] = capabilities["createReceivable"] and "receivables" in pages
                capabilities["editReceivable"] = capabilities["editReceivable"] and "receivables" in pages
                capabilities["collectPayment"] = capabilities["collectPayment"] and "payments" in pages
                capabilities["manageCustomers"] = capabilities["manageCustomers"] and "customers" in pages
                capabilities["manageRoutes"] = capabilities["manageRoutes"] and any(page in pages for page in ("customers", "salesmen", "deliverymen"))
                capabilities["manageUsers"] = capabilities["manageUsers"] and "users" in pages
                backup_health = {}
                if user["role"] in {"super_admin", "admin"}:
                    for key, name in (("backup_status", "backupStatus"), ("restore_failed", "restoreFailed")):
                        row = db.execute("SELECT value FROM app_meta WHERE key=?", (key,)).fetchone()
                        if row:
                            try:
                                backup_health[name] = json.loads(row["value"] or "{}")
                            except json.JSONDecodeError:
                                pass
            user["effectiveEditEnabled"] = bool(policy)
            return self.send_json(200, {"user": user, "capabilities": capabilities,
                                        "data": data, "companyName": company[0] if company else "Guled Credit Management",
                                        "companyProfile": company_profile, "rolePolicies": policies, "rolePages": pages,
                                        "appConfig": shared, **backup_health})
        if path.startswith("/api/users/") and path.endswith("/sessions"):
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("User management is available to administrators only.")
            target_id = path[len("/api/users/"):-len("/sessions")].strip("/")
            with db_connection() as db:
                if not page_allowed(db, user, "users"):
                    raise PermissionError("User Management is disabled for your role.")
                target = db.execute("SELECT * FROM users WHERE id=?", (target_id,)).fetchone()
                if not target:
                    raise ValueError("User not found.")
                now = int(time.time())
                sessions = []
                for row in db.execute("SELECT created_at,expires_at FROM sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC", (target_id, now)):
                    sessions.append({
                        "createdAt": datetime.fromtimestamp(row["created_at"], timezone.utc).isoformat(timespec="seconds"),
                        "expiresAt": datetime.fromtimestamp(row["expires_at"], timezone.utc).isoformat(timespec="seconds"),
                        "current": row["created_at"] == now,
                    })
            return self.send_json(200, {"sessions": sessions, "lastSeenAt": target["last_seen_at"] or ""})
        if path == "/api/users":
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("User management is available to administrators only.")
            with db_connection() as db:
                if not page_allowed(db, user, "users"):
                    raise PermissionError("User Management is disabled for your role.")
                users = []
                for row in db.execute("SELECT * FROM users ORDER BY full_name COLLATE NOCASE"):
                    team = [x[0] for x in db.execute("SELECT deliveryman_id FROM supervisor_team WHERE supervisor_user_id=?", (row["id"],))]
                    account = clean_user(row, team)
                    account["online"] = bool(account["lastSeenAt"] and account["lastSeenAt"] >= (datetime.now(timezone.utc) - timedelta(seconds=120)).isoformat(timespec="seconds"))
                    account["sessions"] = db.execute("SELECT COUNT(*) FROM sessions WHERE user_id=? AND expires_at>?", (row["id"], int(time.time()))).fetchone()[0]
                    users.append(account)
            return self.send_json(200, {"users": users})
        if path == "/api/backup":
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("Only an administrator can download a business-record backup.")
            with db_connection() as db:
                if not page_allowed(db, user, "settings"):
                    raise PermissionError("Settings are disabled for your role.")
                payload = business_backup_payload(db)
                audit(db, user, "backup", "system", "business_records", "Downloaded a full backup")
            return self.send_json(200, payload)
        return self.send_json(404, {"error": "Not found."})

    def api_post(self, path: str):
        if path == "/api/import":
            user = self.require_session(csrf=True)
            if not user:
                return
            body = self.read_json()
            content = str(body.get("contentBase64", ""))
            try:
                data = base64.b64decode(content, validate=True)
            except Exception:
                raise ValueError("The workbook could not be read. Save it again from Excel and retry.")
            if not data.startswith(b"PK"):
                raise ValueError("That file is not an Excel (.xlsx) workbook. In Excel use Save As → Excel Workbook (.xlsx).")
            report = import_workbook(user, str(body.get("filename", "")), data)
            return self.send_json(200, report)
        if path == "/api/import-debtors":
            user = self.require_session(csrf=True)
            if not user:
                return
            body = self.read_json()
            sheet_url = str(body.get("url", "")).strip()
            if not sheet_url:
                raise ValueError("Paste the Google Sheet link first.")
            report = import_debt_workbook(user, sheet_url)
            return self.send_json(200, report)
        if path == "/api/import-erp":
            user = self.require_session(csrf=True)
            if not user:
                return
            body = self.read_json(max_bytes=36 * 1024 * 1024)  # 25 MB file + base64 overhead
            content = str(body.get("contentBase64", ""))
            try:
                data = base64.b64decode(content, validate=True)
            except Exception:
                raise ValueError("The ERP sheet could not be read. Save it again and retry.")
            if len(data) > MAX_ERP_IMPORT_BYTES:
                raise ValueError("The ERP sheet is larger than 25 MB. Split the export or remove unused columns.")
            opts = {"autoRoutes": body.get("autoRoutes", True), "autoDsr": body.get("autoDsr", True)}
            report = import_erp_customers(user, str(body.get("filename", "")), data, opts)
            return self.send_json(200, report)
        if path == "/api/seed-demo":
            user = self.require_session(csrf=True)
            if not user:
                return
            self.read_json()
            report = load_demo(user)
            return self.send_json(200, report)
        if path == "/api/login":
            body = self.read_json()
            username = str(body.get("username", "")).strip().lower()[:80]
            password = str(body.get("password", ""))
            ip = self.client_address[0]
            key = (ip + ":" + username)[:180]
            recent = [stamp for stamp in LOGIN_FAILURES.get(key, []) if stamp > time.time() - 900]
            ip_recent = [stamp for stamp in LOGIN_IP_FAILURES.get(ip, []) if stamp > time.time() - 900]
            if len(recent) >= 8:
                return self.send_json(429, {"error": "Too many sign-in attempts. Wait 15 minutes and try again."})
            if len(ip_recent) >= 25:
                return self.send_json(429, {"error": "Too many failed sign-ins from this network. Wait 15 minutes."})
            with db_connection() as db:
                row = db.execute("SELECT * FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone()
                if row:
                    valid = bool(row["active"]) and hmac.compare_digest(password_hash(password, row["salt"]), row["password_hash"])
                else:
                    password_hash(password, DUMMY_SALT)  # burn the same scrypt cost for unknown users
                    valid = False
                if not valid:
                    LOGIN_FAILURES[key] = recent + [time.time()]
                    LOGIN_IP_FAILURES[ip] = ip_recent + [time.time()]
                    audit(db, {"id": "", "full_name": "Unknown", "role": "unknown"}, "login_failed", "session", username,
                          f"Failed sign-in for username {username} from {ip}")
                    return self.send_json(401, {"error": "Username or password is incorrect."})
                LOGIN_FAILURES.pop(key, None)
                LOGIN_IP_FAILURES.pop(ip, None)
                db.execute("UPDATE users SET last_seen_at=? WHERE id=?", (now_iso(), row["id"]))
                token, csrf = new_session(db, row["id"])
                user = clean_user(row)
                if user["role"] == "supervisor":
                    user["supervisorDeliveryIds"] = [x[0] for x in db.execute("SELECT deliveryman_id FROM supervisor_team WHERE supervisor_user_id=?", (user["id"],))]
                audit(db, user, "login", "session", user["id"], "Signed in")
            return self.send_json(200, {"user": user, "csrf": csrf}, {"Set-Cookie": session_cookie(token, self.secure_cookie, self.session_cookie_name)})
        if path == "/api/logout":
            user = self.require_session(csrf=True, allow_password_setup=True)
            if not user:
                return
            token = self.cookie_token()
            with db_connection() as db:
                db.execute("DELETE FROM sessions WHERE token_hash=?", (hashlib.sha256(token.encode()).hexdigest(),))
                audit(db, user, "logout", "session", user["id"], "Signed out")
            return self.send_json(200, {"ok": True}, {"Set-Cookie": f"{self.session_cookie_name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict"})
        if path == "/api/password":
            user = self.require_session(csrf=True, allow_password_setup=True)
            if not user:
                return
            body = self.read_json()
            current, new = str(body.get("currentPassword", "")), str(body.get("newPassword", ""))
            problem = validate_password(new)
            if problem:
                raise ValueError(problem)
            with db_connection() as db:
                row = db.execute("SELECT * FROM users WHERE id=?", (user["id"],)).fetchone()
                if not row or not hmac.compare_digest(password_hash(current, row["salt"]), row["password_hash"]):
                    return self.send_json(400, {"error": "Current password is incorrect."})
                salt = secrets.token_hex(16)
                db.execute("UPDATE users SET password_hash=?,salt=?,must_change_password=0,updated_at=? WHERE id=?",
                           (password_hash(new, salt), salt, now_iso(), user["id"]))
                db.execute("DELETE FROM sessions WHERE user_id=? AND token_hash<>?",
                           (user["id"], hashlib.sha256(self.cookie_token().encode()).hexdigest()))
                audit(db, user, "password", "user", user["id"], "Changed password")
            return self.send_json(200, {"ok": True})

        user = self.require_session(csrf=True)
        if not user:
            return
        if path.startswith("/api/users/") and path.endswith("/signout"):
            try:
                self.read_json()
            except Exception:
                pass
            target_id = path[len("/api/users/"):-len("/signout")].strip("/")
            return self.user_signout(user, target_id)
        if path == "/api/opening-balances/fix-math":
            try:
                self.read_json()
            except Exception:
                pass
            return self.opening_balance_fix_math(user)
        if path == "/api/opening-balances/sheet-sync":
            return self.opening_balance_sheet_sync(user, self.read_json())
        if path == "/api/opening-balances/resettle-sheet":
            try:
                self.read_json()
            except Exception:
                pass
            return self.opening_balance_resettle(user)
        if path == "/api/customers/merge":
            body = self.read_json()
            return self.merge_customers(user, body)
        if path == "/api/users":
            return self.user_create(user, self.read_json())
        if path == "/api/audit":
            body = self.read_json()
            with db_connection() as db:
                audit(db, user, str(body.get("action", "update"))[:40], str(body.get("entity", "system"))[:40],
                      str(body.get("entityId", ""))[:80], str(body.get("details", ""))[:500])
            return self.send_json(201, {"ok": True})
        if path == "/api/delete-records":
            user = self.require_session(csrf=True)
            if not user:
                return
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("Only an administrator can delete ledger records.")
            body = self.read_json()
            collection = str(body.get("collection", ""))
            ids = [str(x) for x in (body.get("ids") or [])][:500]
            if collection not in {"rcv", "pay"}:
                raise ValueError("Only receivables and payments can be deleted here.")
            with db_connection() as db:
                if not page_allowed(db, user, "receivables" if collection == "rcv" else "payments"):
                    raise PermissionError("That section is disabled for your role.")
                db.execute("BEGIN IMMEDIATE")
                try:
                    deleted = 0
                    for rid in ids:
                        row = db.execute("SELECT payload FROM records WHERE collection=? AND id=?", (collection, rid)).fetchone()
                        if not row:
                            continue
                        payload = json.loads(row[0])
                        db.execute("DELETE FROM records WHERE collection=? AND id=?", (collection, rid))
                        deleted += 1
                        label = payload.get("invoice") or _label_text(payload.get("amount"))
                        audit(db, user, "delete", collection, rid, f"Deleted {collection} {label}")
                        if collection == "pay":
                            parent_id = str(payload.get("receivableId") or "")
                            parent = get_record(db, "rcv", parent_id) if parent_id else None
                            if parent:
                                paid = float(parent.get("paid", 0) or 0)
                                balance = float(parent.get("balance", 0) or 0)
                                amount = float(payload.get("amount", 0) or 0)
                                if payload.get("type") != "goods_return":
                                    parent["paid"] = max(0.0, round(paid - amount, 2))
                                parent["balance"] = round(balance + amount, 2)
                                parent["status"] = "paid" if parent["balance"] <= 0 else ("partial" if parent.get("paid", 0) > 0 else "pending")
                                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(parent), parent_id))
                                audit(db, user, "update", "receivable", parent_id, f"Reopened balance by {_label_text(amount)} after removing a payment")
                        if collection == "rcv":
                            for pid, ppayload in db.execute("SELECT id,payload FROM records WHERE collection='pay'").fetchall():
                                payment = json.loads(ppayload)
                                if str(payment.get("receivableId") or "") == rid:
                                    db.execute("DELETE FROM records WHERE collection='pay' AND id=?", (pid,))
                                    audit(db, user, "delete", "pay", pid,
                                          f"Deleted payment {_label_text(payment.get('amount'))} linked to the removed receivable")
                    db.execute("COMMIT")
                except Exception:
                    db.execute("ROLLBACK")
                    raise
            return self.send_json(200, {"ok": True, "deleted": deleted})
        if path == "/api/payments":
            return self.record_payment(user, self.read_json())
        if path == "/api/payments/update":
            return self.update_payment(user, self.read_json())
        if path == "/api/payments/delete":
            return self.delete_payment(user, self.read_json())
        if path == "/api/shortages":
            return self.record_shortage(user, self.read_json())
        if path == "/api/shortages/status":
            return self.shortage_status(user, self.read_json())
        if path == "/api/delivery-status":
            return self.update_delivery_status(user, self.read_json())
        if path == "/api/backup":
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("Only an administrator can restore a backup.")
            with db_connection() as db:
                if not page_allowed(db, user, "settings"):
                    raise PermissionError("Settings are disabled for your role.")
            return self.restore_backup(user, self.read_json())
        if path == "/api/clear":
            if user["role"] not in {"super_admin", "admin"}:
                raise PermissionError("Only an administrator can clear application data.")
            with db_connection() as db:
                if not page_allowed(db, user, "settings"):
                    raise PermissionError("Settings are disabled for your role.")
            with db_connection() as db:
                db.execute("BEGIN IMMEDIATE")
                try:
                    db.execute("DELETE FROM records")
                    audit(db, user, "clear", "system", "all", "Cleared operational records")
                    db.execute("COMMIT")
                except Exception:
                    db.execute("ROLLBACK")
                    raise
            return self.send_json(200, {"ok": True})
        return self.send_json(404, {"error": "Not found."})

    def record_payment(self, user: dict, body: dict):
        if user["role"] not in {"super_admin", "admin", "deliveryman", "salesman", "supervisor"}:
            raise PermissionError("Only field staff or an administrator can record a collection.")
        with db_connection() as db:
            if not page_allowed(db, user, "payments"):
                raise PermissionError("Payment collection is disabled for your role.")
        amount = body.get("amount")
        try:
            amount = float(amount)
        except (TypeError, ValueError):
            raise ValueError("Enter a valid payment amount.")
        if not math.isfinite(amount) or amount <= 0 or amount > 10**12:
            raise ValueError("Payment amount must be greater than zero.")
        receivable_id = str(body.get("receivableId", ""))
        event_type = str(body.get("type", "cash"))
        if event_type not in {"cash", "goods_return"}:
            raise ValueError("Choose cash collection or goods returned.")
        return_item = re.sub(r"\s+", " ", str(body.get("returnItem", "")).strip())[:160]
        return_reason = re.sub(r"\s+", " ", str(body.get("returnReason", "")).strip())[:300]
        try:
            return_quantity = float(body.get("returnQuantity", 0) or 0)
        except (TypeError, ValueError):
            return_quantity = 0
        if event_type == "goods_return" and (not return_item or not return_reason or not math.isfinite(return_quantity) or return_quantity <= 0):
            raise ValueError("For a goods return, enter the item, quantity and reason.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = get_record(db, "rcv", receivable_id)
                if not row or not can_access_receivable(db, user, row):
                    raise PermissionError("That receivable is outside your assigned data.")
                requested_id = str(body.get("id") or "")
                if requested_id:
                    already = get_record(db, "pay", requested_id)
                    if already and str(already.get("receivableId")) == receivable_id:
                        db.execute("COMMIT")
                        return self.send_json(200, {"receivable": row, "payment": already, "duplicate": True})
                balance = float(row.get("balance", 0) or 0)
                if amount > balance:
                    raise ValueError("Payment exceeds the current balance.")
                if event_type == "cash":
                    row["paid"] = float(row.get("paid", 0) or 0) + amount
                row["balance"] = max(0, balance - amount)
                row["status"] = "paid" if row["balance"] <= 0 else "partial"
                collector_id, collector_name, collector_profile, collector_role = user["id"], (user.get("fullName") or ""), user.get("profileId", ""), user["role"]
                attributed = str(body.get("collectorProfileId", "") or "")
                if attributed and attributed == str(user.get("profileId") or ""):
                    attributed = ""  # the caller's own profile — a normal self-recorded collection
                if attributed:
                    if user["role"] not in {"super_admin", "admin"}:
                        raise PermissionError("Only an administrator can attribute a collection to another worker.")
                    profile = get_record(db, "deli", attributed) or get_record(db, "sales", attributed)
                    if not profile or not profile.get("name"):
                        raise ValueError("The worker profile for this collection was not found.")
                    collector_profile = attributed
                    collector_name = str(profile["name"])
                    collector_role = "deliveryman" if get_record(db, "deli", attributed) else "salesman"
                payment = {
                    "id": str(body.get("id") or new_id("p")), "receivableId": receivable_id,
                    "amount": amount, "type": event_type, "method": "Goods Return" if event_type == "goods_return" else str(body.get("method", "Cash"))[:60],
                    "date": str(body.get("date", ""))[:30], "reference": str(body.get("reference", ""))[:160],
                    "notes": str(body.get("notes", ""))[:500], "returnItem": return_item if event_type == "goods_return" else "",
                    "returnQuantity": return_quantity if event_type == "goods_return" else 0,
                    "returnReason": return_reason if event_type == "goods_return" else "",
                    "collectorUserId": collector_id, "collectorName": collector_name,
                    "collectorProfileId": collector_profile, "collectorRole": collector_role,
                    "createdBy": user["id"], "createdAt": now_iso(),
                }
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", payment["id"]):
                    raise ValueError("Payment record ID is invalid.")
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), receivable_id))
                db.execute("INSERT INTO records(collection,id,payload) VALUES('pay',?,?)", (payment["id"], json_dump(payment)))
                verb = "Recorded goods return" if event_type == "goods_return" else "Collected cash"
                description = f"{verb} {amount:g} for {row.get('invoice','')}"
                if event_type == "goods_return":
                    description += f"; {return_quantity:g} × {return_item}; reason: {return_reason}"
                audit(db, user, "goods_return" if event_type == "goods_return" else "payment", "receivable", receivable_id, description)
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(201, {"receivable": row, "payment": payment})

    def update_payment(self, user: dict, body: dict):
        if user["role"] not in {"super_admin", "admin", "deliveryman", "salesman", "supervisor"}:
            raise PermissionError("Only field staff or an administrator can modify a payment.")
        payment_id = str(body.get("id", ""))
        amount = body.get("amount")
        try:
            amount = float(amount)
        except (TypeError, ValueError):
            raise ValueError("Enter a valid payment amount.")
        if not math.isfinite(amount) or amount <= 0 or amount > 10**12:
            raise ValueError("Payment amount must be greater than zero.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                payment = get_record(db, "pay", payment_id)
                if not payment:
                    raise ValueError("That payment was not found.")
                row = get_record(db, "rcv", str(payment.get("receivableId", "")))
                if not row or not can_access_receivable(db, user, row):
                    raise PermissionError("That payment is outside your assigned data.")
                if not page_allowed(db, user, "payments"):
                    raise PermissionError("Payments are disabled for your role.")
                is_admin = user["role"] in {"super_admin", "admin"}
                if not is_admin:
                    if payment_age_hours(payment) > PAYMENT_FIELD_WINDOW_HOURS:
                        raise PermissionError("Payments can only be edited within 2 days of recording. Ask an administrator.")
                event_type = str(body.get("type") or payment.get("type") or "cash")
                if event_type not in {"cash", "goods_return"}:
                    raise ValueError("Choose cash collection or goods returned.")
                return_item = re.sub(r"\s+", " ", str(body.get("returnItem", payment.get("returnItem", ""))).strip())[:160]
                return_reason = re.sub(r"\s+", " ", str(body.get("returnReason", payment.get("returnReason", ""))).strip())[:300]
                try:
                    return_quantity = float(body.get("returnQuantity", payment.get("returnQuantity", 0)) or 0)
                except (TypeError, ValueError):
                    return_quantity = 0
                if event_type == "goods_return" and (not return_item or not return_reason or not math.isfinite(return_quantity) or return_quantity <= 0):
                    raise ValueError("For a goods return, enter the item, quantity and reason.")
                old_amount = float(payment.get("amount", 0) or 0)
                old_type = str(payment.get("type") or "cash")
                paid = float(row.get("paid", 0) or 0)
                balance = float(row.get("balance", 0) or 0)
                if old_type != "goods_return":
                    paid = max(0.0, round(paid - old_amount, 2))
                balance = round(balance + old_amount, 2)
                if amount > balance:
                    raise ValueError("Payment exceeds the current balance.")
                if event_type != "goods_return":
                    paid = round(paid + amount, 2)
                balance = round(balance - amount, 2)
                row["paid"] = paid
                row["balance"] = max(0.0, balance)
                row["status"] = "paid" if row["balance"] <= 0 else ("partial" if row.get("paid", 0) > 0 else "pending")
                payment["amount"] = amount
                payment["type"] = event_type
                payment["method"] = "Goods Return" if event_type == "goods_return" else str(body.get("method", payment.get("method", "Cash")))[:60]
                payment["date"] = str(body.get("date", payment.get("date", "")))[:30]
                payment["reference"] = str(body.get("reference", payment.get("reference", "")))[:160]
                payment["notes"] = str(body.get("notes", payment.get("notes", "")))[:500]
                payment["returnItem"] = return_item if event_type == "goods_return" else ""
                payment["returnQuantity"] = return_quantity if event_type == "goods_return" else 0
                payment["returnReason"] = return_reason if event_type == "goods_return" else ""
                payment["updatedAt"] = now_iso()
                payment["updatedBy"] = user["id"]
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), row["id"]))
                db.execute("UPDATE records SET payload=? WHERE collection='pay' AND id=?", (json_dump(payment), payment_id))
                verb = "goods return" if event_type == "goods_return" else "payment"
                audit(db, user, "update", "pay", payment_id,
                      f"Modified {verb} on {row.get('invoice', '')} to {_label_text(amount)}"
                      + (f" ({return_quantity:g} x {return_item})" if event_type == "goods_return" else f" via {payment['method']}"))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"receivable": row, "payment": payment})

    def delete_payment(self, user: dict, body: dict):
        """Delete one payment entry entirely and reverse its effect on the
        invoice (cash restores paid + balance; goods returns restore balance).
        Field staff (DSR, delivery man, supervisor) may edit or delete payments
        on invoices in their scope within 2 days of recording; administrators
        may edit or delete any payment at any time."""
        if user["role"] not in {"super_admin", "admin", "deliveryman", "salesman", "supervisor"}:
            raise PermissionError("Only field staff or an administrator can delete payments.")
        payment_id = str(body.get("id", ""))
        if not payment_id:
            raise ValueError("Choose the payment to delete.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                payment = get_record(db, "pay", payment_id)
                if not payment:
                    raise ValueError("That payment was not found.")
                parent = get_record(db, "rcv", str(payment.get("receivableId", "")))
                if not parent or not can_access_receivable(db, user, parent):
                    raise PermissionError("That payment is outside your assigned data.")
                is_admin = user["role"] in {"super_admin", "admin"}
                if not is_admin:
                    if not page_allowed(db, user, "payments"):
                        raise PermissionError("Payments are disabled for your role.")
                    if payment_age_hours(payment) > PAYMENT_FIELD_WINDOW_HOURS:
                        raise PermissionError("Payments can only be deleted within 2 days of recording. Ask an administrator.")
                amount = float(payment.get("amount", 0) or 0)
                is_return = payment.get("type") == "goods_return"
                paid = float(parent.get("paid", 0) or 0)
                balance = float(parent.get("balance", 0) or 0)
                if not is_return:
                    parent["paid"] = max(0.0, round(paid - amount, 2))
                parent["balance"] = round(balance + amount, 2)
                parent["status"] = "paid" if parent["balance"] <= 0 else ("partial" if parent.get("paid", 0) > 0 else "pending")
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(parent), parent["id"]))
                db.execute("DELETE FROM records WHERE collection='pay' AND id=?", (payment_id,))
                verb = "goods return" if is_return else "payment"
                audit(db, user, "delete", "pay", payment_id,
                      f"Deleted {verb} {_label_text(amount)} on {parent.get('invoice') or 'opening row'} — invoice balance restored to {_label_text(parent['balance'])}")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"ok": True, "deleted": payment_id, "receivable": parent})

    def record_shortage(self, user: dict, body: dict):
        if user["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can record a worker shortage.")
        with db_connection() as check_db:
            if not page_allowed(check_db, user, "payments"):
                raise PermissionError("Payments are disabled for your role.")
        worker_profile_id = str(body.get("workerProfileId", "") or "")
        category = re.sub(r"\s+", " ", str(body.get("category", "")).strip())[:80]
        notes = re.sub(r"\s+", " ", str(body.get("notes", "")).strip())[:500]
        date = re.sub(r"\s+", "", str(body.get("date", "")).strip())[:10] or now_iso()[:10]
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise ValueError("Use a valid shortage date (YYYY-MM-DD).")
        with db_connection() as cfg_db:
            reasons = {str(x).strip().lower(): str(x).strip() for x in app_config(cfg_db).get("shortageReasons", [])}
        if category.lower() not in reasons:
            raise ValueError("Choose a shortage reason from the configured list.")
        category = reasons[category.lower()]
        try:
            amount = float(body.get("amount"))
        except (TypeError, ValueError):
            raise ValueError("Enter a valid shortage amount.")
        if not math.isfinite(amount) or amount <= 0 or amount > 10**12:
            raise ValueError("The shortage amount must be greater than zero.")
        receivable_id = str(body.get("receivableId", "") or "")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                worker = get_record(db, "deli", worker_profile_id)
                worker_role = "deliveryman" if worker else None
                if not worker:
                    worker = get_record(db, "sales", worker_profile_id)
                    worker_role = "salesman" if worker else None
                if not worker or not worker.get("name"):
                    raise ValueError("Choose the delivery man or DSR salesman responsible.")
                invoice_label, customer_id, payment_id = "", "", ""
                if receivable_id:
                    row = get_record(db, "rcv", receivable_id)
                    if not row or not can_access_receivable(db, user, row):
                        raise PermissionError("That receivable is outside your assigned data.")
                    balance = float(row.get("balance", 0) or 0)
                    if amount > balance:
                        raise ValueError("The shortage exceeds the invoice balance.")
                    row["paid"] = float(row.get("paid", 0) or 0) + amount
                    row["balance"] = max(0, balance - amount)
                    row["status"] = "paid" if row["balance"] <= 0 else "partial"
                    payment_id = new_id("p")
                    payment = {
                        "id": payment_id, "receivableId": receivable_id, "amount": amount, "type": "cash",
                        "method": "Worker Collection", "date": date, "reference": "SHORTAGE",
                        "notes": f"Customer paid {worker['name']}; recorded with the shortage file.",
                        "returnItem": "", "returnQuantity": 0, "returnReason": "",
                        "collectorUserId": user["id"], "collectorName": str(worker["name"]),
                        "collectorProfileId": worker_profile_id, "collectorRole": worker_role,
                        "createdBy": user["id"], "createdAt": now_iso(),
                    }
                    db.execute("INSERT INTO records(collection,id,payload) VALUES('pay',?,?)", (payment_id, json_dump(payment)))
                    db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), receivable_id))
                    invoice_label = str(row.get("invoice") or "")
                    customer_id = str(row.get("customerId") or "")
                    audit(db, user, "payment", "receivable", receivable_id,
                          f"Customer payment of {amount:g} on {invoice_label} was collected by {worker['name']} and is held as a shortage")
                shortage = {
                    "id": new_id("sh"), "workerRole": worker_role, "workerProfileId": worker_profile_id,
                    "workerName": str(worker["name"]), "receivableId": receivable_id, "invoice": invoice_label,
                    "customerId": customer_id, "paymentId": payment_id, "amount": amount, "date": date,
                    "category": category, "notes": notes, "status": "open",
                    "recoveredAt": "", "recoveredBy": "", "createdBy": user["id"], "createdAt": now_iso(),
                }
                db.execute("INSERT INTO records(collection,id,payload) VALUES('short',?,?)", (shortage["id"], json_dump(shortage)))
                audit(db, user, "shortage", "worker", worker_profile_id,
                      f"Shortage of {amount:g} against {worker['name']} ({category})"
                      + (f" on invoice {invoice_label}" if invoice_label else ""))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(201, {"shortage": shortage})

    def shortage_status(self, user: dict, body: dict):
        if user["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can update a shortage.")
        shortage_id = str(body.get("id", "") or "")
        status = str(body.get("status", "") or "")
        if status not in SHORTAGE_STATUSES:
            raise ValueError("Choose open, recovered or written off.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = get_record(db, "short", shortage_id)
                if not row:
                    db.execute("ROLLBACK")
                    return self.send_json(404, {"error": "That shortage record was not found."})
                previous = str(row.get("status") or "open")
                row["status"] = status
                row["recoveredAt"] = now_iso()[:10] if status == "recovered" else ""
                row["recoveredBy"] = (user.get("fullName") or user["id"]) if status == "recovered" else ""
                db.execute("UPDATE records SET payload=? WHERE collection='short' AND id=?", (json_dump(row), shortage_id))
                labels = {"open": "reopened", "recovered": "marked recovered — the money reached the office",
                          "written_off": "written off after review"}
                if status == "recovered":
                    row["recoveredAt"] = now_iso()[:10]
                audit(db, user, "shortage_status", "worker", str(row.get("workerProfileId") or ""),
                      f"Shortage of {float(row.get('amount') or 0):g} against {row.get('workerName', 'worker')} {labels[status]}")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"shortage": row})

    def update_delivery_status(self, user: dict, body: dict):
        if user["role"] not in {"super_admin", "admin", "deliveryman", "supervisor"}:
            raise PermissionError("Only delivery staff, a supervisor or an administrator can update delivery status.")
        with db_connection() as db:
            if not page_allowed(db, user, "receivables"):
                raise PermissionError("Delivery updates are disabled for your role.")
        receivable_id = str(body.get("receivableId", ""))
        status = str(body.get("deliveryStatus", ""))
        allowed = {"pending", "out_for_delivery", "delivered", "partially_delivered", "returned"}
        if status not in allowed:
            raise ValueError("Choose a valid delivery status.")
        note = re.sub(r"\s+", " ", str(body.get("deliveryNotes", "")).strip())[:500]
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = get_record(db, "rcv", receivable_id)
                if not row:
                    raise ValueError("Receivable not found.")
                if not can_access_receivable(db, user, row):
                    raise PermissionError("This order is outside your role scope or allowed report history.")
                if user["role"] == "deliveryman" and row.get("deliveryManId") != user.get("profileId"):
                    raise PermissionError("This order is not assigned to your delivery route.")
                previous = row.get("deliveryStatus") or ("delivered" if row.get("isOpeningBalance") else "pending")
                row["deliveryStatus"] = status
                row["deliveryNotes"] = note
                row["deliveryUpdatedAt"] = now_iso()
                row["deliveryUpdatedBy"] = user["id"]
                if status in {"delivered", "partially_delivered"}:
                    row["deliveredAt"] = str(body.get("deliveredAt") or datetime.now(timezone.utc).date().isoformat())[:30]
                db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), receivable_id))
                audit(db, user, "delivery_status", "receivable", receivable_id,
                      f"{row.get('invoice','Order')}: delivery {previous} → {status}" + (f"; {note}" if note else ""))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"receivable": row})

    def opening_balance_fix_math(self, actor: dict):
        """House rule: DENI - collected = BALANCE. Recalculate any receivable
        whose stored balance drifted from amount - paid - goods returns."""
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can fix opening balances.")
        fixed = []
        total_delta = 0.0
        applied = 0
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                returns_by = {}
                for p in get_records(db, "pay"):
                    if p.get("type") == "goods_return":
                        rid = str(p.get("receivableId") or "")
                        returns_by[rid] = returns_by.get(rid, 0.0) + float(p.get("amount") or 0)
                for r in get_records(db, "rcv"):
                    amount = float(r.get("amount") or 0)
                    paid = float(r.get("paid") or 0)
                    ret = returns_by.get(str(r.get("id")), 0.0)
                    expected = round(amount - paid - ret, 2)
                    current = float(r.get("balance") or 0)
                    drift = round(current - expected, 2)
                    if abs(drift) < 0.5:
                        continue
                    updated = dict(r)
                    updated["balance"] = expected
                    updated["status"] = "paid" if expected <= 0 else ("partial" if paid > 0 else "pending")
                    db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(updated), r["id"]))
                    applied += 1
                    total_delta += drift
                    if len(fixed) < 80:
                        fixed.append({"id": r["id"], "invoice": r.get("invoice") or "(opening row)", "customerId": r.get("customerId"),
                                      "old": current, "new": expected, "delta": drift, "salesmanId": r.get("salesmanId"),
                                      "opening": bool(r.get("isOpeningBalance") or r.get("debtImport"))})
                    audit(db, actor, "fix_math", "receivable", r["id"], f"Balance corrected: {current:g} → DENI − collected = {expected:g}")
                if applied:
                    audit(db, actor, "fix_math", "receivable", "", f"Applied DENI − collected = balance to {applied} receivables (net change {total_delta:g})")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"ok": True, "fixed": applied, "totalDelta": total_delta, "rows": fixed})

    def opening_balance_sheet_sync(self, actor: dict, body: dict):
        """Compare the opening balances with the live CREDITS Google Sheet.
        dryRun=true (default) only reports; dryRun=false applies the sheet's
        DENI/MALIPO to matched existing rows (DENI − collected = balance).
        New sheet rows and existing rows missing from the sheet are only
        reported - nothing is created or deleted automatically."""
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can re-sync opening balances.")
        url = str(body.get("url") or DEBT_SHEET_DEFAULT_URL)
        dry_run = bool(body.get("dryRun", True))
        parsed = _parse_debt_sheet_blocks(url)
        sheet_rows = []
        for sh in parsed:
            for r in sh["rows"]:
                sheet_rows.append(r)
        with db_connection() as db:
            opening = [r for r in get_records(db, "rcv") if r.get("isOpeningBalance") or r.get("debtImport")]
            cash_by, ret_by = {}, {}
            for p in get_records(db, "pay"):
                rid = str(p.get("receivableId") or "")
                if p.get("type") == "goods_return":
                    ret_by[rid] = ret_by.get(rid, 0.0) + float(p.get("amount") or 0)
                else:
                    cash_by[rid] = cash_by.get(rid, 0.0) + float(p.get("amount") or 0)
            customers = {c["id"]: c for c in get_records(db, "cust")}

            def norm(value):
                return re.sub(r"\s+", " ", str(value or "").strip().lower())

            by_key, by_name = {}, {}
            for r in opening:
                ref = r.get("debtSheet") or {}
                sh, dsr = str(ref.get("sheet") or ""), str(ref.get("dsr") or "UNNAMED DSR")
                sn = ref.get("sn")
                if sn is not None:
                    by_key.setdefault((sh, dsr, str(sn)), r)
                cname = norm((customers.get(r.get("customerId")) or {}).get("name"))
                if cname:
                    by_name.setdefault((sh, dsr, cname), []).append(r)
            claimed = set()
            matched = 0
            updated = []
            new_rows = []
            to_apply = []
            for row in sheet_rows:
                key = (row["sheet"], row["dsr"], str(row["sn"]))
                norm_name = norm(row["name"])
                target = None
                cand = by_key.get(key)
                if cand and cand["id"] not in claimed:
                    cname = norm((customers.get(cand.get("customerId")) or {}).get("name"))
                    if cname == norm_name or not norm_name:
                        target = cand
                if target is None and norm_name:
                    for c in by_name.get((row["sheet"], row["dsr"], norm_name), []):
                        if c["id"] not in claimed:
                            target = c
                            break
                if target is None:
                    new_rows.append({"sheet": row["sheet"], "dsr": row["dsr"], "sn": row["sn"], "name": row["name"], "deni": row["deni"], "malipo": row["malipo"]})
                    continue
                claimed.add(target["id"])
                matched += 1
                rid = str(target["id"])
                cash = cash_by.get(rid, 0.0)
                ret = ret_by.get(rid, 0.0)
                new_amount = row["deni"] if row["deni"] else row["malipo"]
                new_paid = row["malipo"] + cash
                new_balance = round(new_amount - new_paid - ret, 2)
                old_amount, old_paid, old_balance = float(target.get("amount") or 0), float(target.get("paid") or 0), float(target.get("balance") or 0)
                if abs(old_amount - new_amount) > 0.01 or abs(old_paid - new_paid) > 0.01 or abs(old_balance - new_balance) > 0.01:
                    updated.append({"id": target["id"], "sheet": row["sheet"], "dsr": row["dsr"], "name": row["name"] or norm_name,
                                    "old": {"amount": old_amount, "paid": old_paid, "balance": old_balance},
                                    "new": {"amount": new_amount, "paid": new_paid, "balance": new_balance}})
                    updated_row = dict(target)
                    updated_row["amount"] = new_amount
                    updated_row["paid"] = new_paid
                    updated_row["balance"] = new_balance
                    updated_row["status"] = "paid" if new_balance <= 0 else ("partial" if new_paid > 0 else "pending")
                    to_apply.append(updated_row)
            missing = [r for r in opening if r["id"] not in claimed]
            if not dry_run and to_apply:
                db.execute("BEGIN IMMEDIATE")
                try:
                    for updated_row in to_apply:
                        db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(updated_row), updated_row["id"]))
                        audit(db, actor, "resync_sheet", "receivable", updated_row["id"], "Opening balance re-synced from Google Sheet (DENI − collected = balance)")
                    audit(db, actor, "resync_sheet", "receivable", "", f"Re-synced {len(to_apply)} opening balances from the Google Sheet")
                    db.execute("COMMIT")
                except Exception:
                    db.execute("ROLLBACK")
                    raise
        present = {sh["sheet"] for sh in parsed}
        existing_sheets = sorted({str((r.get("debtSheet") or {}).get("sheet") or "") for r in opening} - present - {""})
        return self.send_json(200, {
            "ok": True, "dryRun": dry_run, "applied": 0 if dry_run else len(to_apply),
            "sheets": [{"sheet": sh["sheet"], "delivery": sh["delivery"], "rows": len(sh["rows"])} for sh in parsed],
            "totalSheetRows": len(sheet_rows), "matched": matched,
            "unchanged": matched - len(updated),
            "updatedCount": len(updated), "updated": updated[:80],
            "newRowsCount": len(new_rows), "newRows": new_rows[:40],
            "missingCount": len(missing), "missing": [{"sheet": (r.get("debtSheet") or {}).get("sheet") or "", "dsr": (r.get("debtSheet") or {}).get("dsr") or "",
                                                       "sn": (r.get("debtSheet") or {}).get("sn"), "balance": float(r.get("balance") or 0)} for r in missing[:40]],
            "sheetsNotInSheet": existing_sheets,
        })

    def opening_balance_resettle(self, actor: dict):
        """Full resettle: remove every imported opening-balance row (plus any
        payments linked to those rows) and rebuild them from the live CREDITS
        Google Sheet using DENI − MALIPO = BALANCE. Manually created invoices
        and payments on them are never touched."""
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can resettle opening balances.")
        url = DEBT_SHEET_DEFAULT_URL
        parsed = _parse_debt_sheet_blocks(url)
        if sum(len(sh["rows"]) for sh in parsed) <= 0:
            raise ValueError("The Google Sheet returned no opening rows — nothing was changed.")
        with db_connection() as db:
            if not (page_allowed(db, actor, "receivables") and page_allowed(db, actor, "customers")):
                raise PermissionError("Your role needs Receivables and Customers access to resettle opening balances.")
            db.execute("BEGIN IMMEDIATE")
            try:
                old_rows = [r for r in get_records(db, "rcv") if r.get("isOpeningBalance") or r.get("debtImport")]
                old_ids = {str(r["id"]) for r in old_rows}
                removed_payments = 0
                for p in get_records(db, "pay"):
                    if str(p.get("receivableId") or "") in old_ids:
                        db.execute("DELETE FROM records WHERE collection='pay' AND id=?", (p["id"],))
                        removed_payments += 1
                for r in old_rows:
                    db.execute("DELETE FROM records WHERE collection='rcv' AND id=?", (r["id"],))
                audit(db, actor, "resettle", "receivable", "",
                      f"Removed {len(old_rows)} old opening-balance rows and {removed_payments} payment(s) linked to them before re-importing the live Google Sheet")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        report = import_debt_workbook(actor, url)
        with db_connection() as db:
            opening = [r for r in get_records(db, "rcv") if r.get("isOpeningBalance") or r.get("debtImport")]
            totals = {"rows": len(opening), "balance": round(sum(float(r.get("balance") or 0) for r in opening), 2)}
            audit(db, actor, "resettle", "receivable", "",
                  f"Resettled opening balances from the live Google Sheet: {totals['rows']} rows, total DENI − MALIPO = {totals['balance']:g}")
        return self.send_json(200, {"ok": True, "removedRows": len(old_rows), "removedPayments": removed_payments,
                                     "totals": totals, "report": report})

    def merge_customers(self, actor: dict, body: dict):
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("Only an administrator can merge customers.")
        with db_connection() as db:
            if not page_allowed(db, actor, "customers"):
                raise PermissionError("Customers are disabled for your role.")
            keep_id = str(body.get("keepId") or "")
            merge_ids = [str(x) for x in (body.get("mergeIds") or [])][:50]
            merge_ids = [x for x in merge_ids if x and x != keep_id]
            if not keep_id or not merge_ids:
                raise ValueError("Choose the customer to keep and at least one duplicate.")
            db.execute("BEGIN IMMEDIATE")
            try:
                keep = get_record(db, "cust", keep_id)
                if not keep:
                    raise ValueError("The customer to keep was not found.")
                merged_records = []
                aliases = list(keep.get("aliases") or [])
                for merge_id in merge_ids:
                    dup = get_record(db, "cust", merge_id)
                    if not dup:
                        continue
                    linked_login = db.execute("SELECT username FROM users WHERE role='customer' AND profile_id=? LIMIT 1", (merge_id,)).fetchone()
                    if linked_login:
                        raise ValueError(f"A portal login ({linked_login['username']}) is linked to {dup.get('name', 'a duplicate')}. Re-assign that login first.")
                    merged_records.append(dup)
                if not merged_records:
                    raise ValueError("The selected duplicates no longer exist. Refresh and try again.")
                moved = 0
                for dup in merged_records:
                    for row in get_records(db, "rcv"):
                        if str(row.get("customerId") or "") == str(dup.get("id")):
                            row = dict(row)
                            row["customerId"] = keep_id
                            db.execute("UPDATE records SET payload=? WHERE collection='rcv' AND id=?", (json_dump(row), row.get("id")))
                            moved += 1
                    name = re.sub(r"\s+", " ", str(dup.get("name") or "")).strip()
                    if name and name != str(keep.get("name") or "") and name not in aliases:
                        aliases.append(name)
                    for field in ("phone", "city", "routeName", "village", "address"):
                        if not keep.get(field) and dup.get(field):
                            keep[field] = dup[field]
                    db.execute("DELETE FROM records WHERE collection='cust' AND id=?", (dup.get("id"),))
                keep["aliases"] = aliases[:30]
                db.execute("UPDATE records SET payload=? WHERE collection='cust' AND id=?", (json_dump(keep), keep_id))
                audit(db, actor, "merge", "cust", keep_id,
                      f"Merged {len(merged_records)} duplicate customer(s) into {keep.get('name', keep_id)}; moved {moved} receivable(s)")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"ok": True, "merged": len(merged_records), "moved": moved})

    def user_signout(self, actor: dict, target_id: str):
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("User management is available to administrators only.")
        with db_connection() as db:
            if not page_allowed(db, actor, "users"):
                raise PermissionError("User Management is disabled for your role.")
            target = db.execute("SELECT * FROM users WHERE id=?", (target_id,)).fetchone()
            if not target:
                raise ValueError("User not found.")
            if actor["role"] != "super_admin" and target["role"] in {"super_admin", "admin"}:
                raise PermissionError("Only a super admin can sign out admin accounts.")
            if target_id == actor["id"]:
                raise PermissionError("Use Sign out in the app header for your own session.")
            db.execute("DELETE FROM sessions WHERE user_id=?", (target_id,))
            audit(db, actor, "signout", "user", target_id, f"Signed out every device for {target['username']}")
        return self.send_json(200, {"ok": True})

    def user_create(self, actor: dict, body: dict):
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("User management is available to administrators only.")
        with db_connection() as db:
            if not page_allowed(db, actor, "users"):
                raise PermissionError("User Management is disabled for your role.")
        username = str(body.get("username", "")).strip().lower()
        full_name = re.sub(r"\s+", " ", str(body.get("fullName", "")).strip())[:100]
        role = str(body.get("role", ""))
        password = str(body.get("password", ""))
        if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", username):
            raise ValueError("Username must be 3–40 characters using letters, numbers, dots, underscores or dashes.")
        if not full_name:
            raise ValueError("Full name is required.")
        if role not in ROLES:
            raise ValueError("Choose a valid role.")
        if actor["role"] != "super_admin" and role in {"super_admin", "admin"}:
            raise PermissionError("Only a super admin can create admins or super admins.")
        problem = validate_password(password)
        if problem:
            raise ValueError(problem)
        profile_id = str(body.get("profileId", ""))
        edit_enabled = body.get("editEnabled")
        if edit_enabled is not None and not isinstance(edit_enabled, bool):
            raise ValueError("Individual edit permission must be inherited or enabled or blocked.")
        edit_enabled_db = -1 if edit_enabled is None else int(bool(edit_enabled))
        try:
            edit_window_days = int(body.get("editWindowDays", -1))
            report_range_days = int(body.get("reportRangeDays", -1))
        except (TypeError, ValueError):
            raise ValueError("Per-user edit and report windows must be whole days.")
        if any(value < -1 or value > 3650 for value in (edit_window_days, report_range_days)):
            raise ValueError("Per-user windows must be -1 (role default) or from 0 to 3650 days.")
        teams = body.get("supervisorDeliveryIds", [])
        if not isinstance(teams, list) or any(not isinstance(item, str) for item in teams):
            raise ValueError("Choose a valid supervisor team.")
        self.validate_profile(role, profile_id, teams)
        salt = secrets.token_hex(16)
        user_id, timestamp = new_id("u"), now_iso()
        with db_connection() as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                db.execute("INSERT INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at,edit_enabled,edit_window_days,report_range_days) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                           (user_id, username, full_name, password_hash(password, salt), salt, role, profile_id, 1, 1, timestamp, timestamp, edit_enabled_db, edit_window_days, report_range_days))
                if role == "supervisor":
                    db.executemany("INSERT INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)",
                                   [(user_id, item) for item in set(teams)])
                audit(db, actor, "create", "user", user_id, f"Created {role} account {username}")
                db.execute("COMMIT")
            except sqlite3.IntegrityError:
                db.execute("ROLLBACK")
                raise ValueError("That username or linked profile is already in use.")
            except Exception:
                db.execute("ROLLBACK")
                raise
            row = db.execute("SELECT * FROM users WHERE id=?", (user_id,)).fetchone()
            return self.send_json(201, {"user": clean_user(row, list(set(teams)) if role == "supervisor" else [])})

    def validate_profile(self, role: str, profile_id: str, teams: list[str], require_team: bool = True, exclude_user_id: str = ""):
        if role in {"salesman", "deliveryman", "customer"}:
            collection = {"salesman": "sales", "deliveryman": "deli", "customer": "cust"}[role]
            if not profile_id:
                raise ValueError("Link this login to its existing profile.")
            with db_connection() as db:
                linked_profile = get_record(db, collection, profile_id)
                if not linked_profile or linked_profile.get("active") is False or (role == "customer" and not valid_customer_name(linked_profile.get("name"))):
                    raise ValueError("Choose an existing active profile.")
                duplicate = db.execute("SELECT 1 FROM users WHERE role=? AND profile_id=? AND active=1 AND id<>?", (role, profile_id, exclude_user_id)).fetchone()
                if duplicate:
                    raise ValueError("That team profile already has an active login.")
        if role == "supervisor":
            with db_connection() as db:
                available = {str(row.get("id")) for row in get_records(db, "deli") if row.get("active") is not False}
            if (require_team and not teams) or any(item not in available for item in teams):
                raise ValueError("Select at least one valid delivery man for this supervisor.")

    def user_update(self, target_id: str, actor: dict, body: dict):
        if actor["role"] not in {"super_admin", "admin"}:
            raise PermissionError("User management is available to administrators only.")
        with db_connection() as check_db:
            if not page_allowed(check_db, actor, "users"):
                raise PermissionError("User Management is disabled for your role.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                target = db.execute("SELECT * FROM users WHERE id=?", (target_id,)).fetchone()
                if not target:
                    db.execute("ROLLBACK")
                    return self.send_json(404, {"error": "User not found."})
                if actor["role"] != "super_admin" and target["role"] in {"super_admin", "admin"}:
                    raise PermissionError("Only a super admin can change admin accounts.")
                if target_id == actor["id"] and any(k in body for k in ("role", "active", "profileId", "supervisorDeliveryIds")):
                    raise PermissionError("You cannot change your own role, status or team assignment.")
                role = str(body.get("role", target["role"]))
                if role not in ROLES:
                    raise ValueError("Choose a valid role.")
                if actor["role"] != "super_admin" and role in {"super_admin", "admin"}:
                    raise PermissionError("Only a super admin can assign admin roles.")
                full_name = re.sub(r"\s+", " ", str(body.get("fullName", target["full_name"])).strip())[:100]
                if not full_name:
                    raise ValueError("Full name is required.")
                active_value = body.get("active", bool(target["active"]))
                if not isinstance(active_value, bool):
                    raise ValueError("Account status must be enabled or disabled.")
                active = int(active_value)
                profile = str(body.get("profileId", target["profile_id"]))
                old_team = [x[0] for x in db.execute("SELECT deliveryman_id FROM supervisor_team WHERE supervisor_user_id=?", (target_id,))]
                teams = body.get("supervisorDeliveryIds", old_team)
                if not isinstance(teams, list) or any(not isinstance(item, str) for item in teams):
                    raise ValueError("Choose a valid supervisor team.")
                if role != target["role"] or profile != target["profile_id"] or (active and not target["active"]):
                    self.validate_profile(role, profile, teams, require_team=bool(active), exclude_user_id=target_id)
                if role == "supervisor" and active:
                    available = {str(row.get("id")) for row in get_records(db, "deli") if row.get("active") is not False}
                    if not teams or any(item not in available for item in teams):
                        raise ValueError("Select at least one valid delivery man for this supervisor.")
                if target["role"] == "super_admin" and target["active"] and (role != "super_admin" or not active):
                    other_active = db.execute("SELECT 1 FROM users WHERE role='super_admin' AND active=1 AND id<>? LIMIT 1", (target_id,)).fetchone()
                    if not other_active:
                        raise PermissionError("Create or enable another super admin before disabling or changing this account.")
                password = str(body.get("password", ""))
                if password:
                    problem = validate_password(password)
                    if problem:
                        raise ValueError(problem)
                    salt = secrets.token_hex(16)
                    db.execute("UPDATE users SET password_hash=?,salt=?,must_change_password=1 WHERE id=?",
                               (password_hash(password, salt), salt, target_id))
                edit_enabled = body.get("editEnabled", None if target["edit_enabled"] == -1 else bool(target["edit_enabled"]))
                if edit_enabled is not None and not isinstance(edit_enabled, bool):
                    raise ValueError("Individual edit permission must be inherited or enabled or blocked.")
                edit_enabled_db = -1 if edit_enabled is None else int(bool(edit_enabled))
                try:
                    edit_window_days = int(body.get("editWindowDays", target["edit_window_days"]))
                    report_range_days = int(body.get("reportRangeDays", target["report_range_days"]))
                except (TypeError, ValueError):
                    raise ValueError("Per-user edit and report windows must be whole days.")
                if any(value < -1 or value > 3650 for value in (edit_window_days, report_range_days)):
                    raise ValueError("Per-user windows must be -1 (role default) or from 0 to 3650 days.")
                db.execute("UPDATE users SET full_name=?,role=?,profile_id=?,active=?,edit_enabled=?,edit_window_days=?,report_range_days=?,updated_at=? WHERE id=?",
                           (full_name, role, profile, active, edit_enabled_db, edit_window_days, report_range_days, now_iso(), target_id))
                db.execute("DELETE FROM supervisor_team WHERE supervisor_user_id=?", (target_id,))
                if role == "supervisor":
                    db.executemany("INSERT INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)",
                                   [(target_id, item) for item in set(teams)])
                if not active or password or role != target["role"] or profile != target["profile_id"] or set(teams) != set(old_team):
                    db.execute("DELETE FROM sessions WHERE user_id=?", (target_id,))
                change_parts = []
                if target["role"] != role: change_parts.append(f"role {target['role']} → {role}")
                if target["profile_id"] != profile: change_parts.append(f"profile {target['profile_id'] or '—'} → {profile or '—'}")
                if bool(target["active"]) != bool(active): change_parts.append(f"active {bool(target['active'])} → {bool(active)}")
                if target["edit_enabled"] != edit_enabled_db: change_parts.append(f"edit permission {target['edit_enabled']} → {edit_enabled_db}")
                if target["edit_window_days"] != edit_window_days: change_parts.append(f"edit window {target['edit_window_days']} → {edit_window_days} days")
                if target["report_range_days"] != report_range_days: change_parts.append(f"report history {target['report_range_days']} → {report_range_days} days")
                if password: change_parts.append("temporary password reset; change required at next sign-in")
                if set(teams) != set(old_team): change_parts.append("supervisor delivery team changed")
                action = "account_disabled" if target["active"] and not active else "password_reset" if password else "role_change" if target["role"] != role else "update"
                audit(db, actor, action, "user", target_id, f"Updated account {target['username']}: " + ("; ".join(change_parts) or "profile details saved"))
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
            row = db.execute("SELECT * FROM users WHERE id=?", (target_id,)).fetchone()
            team = [x[0] for x in db.execute("SELECT deliveryman_id FROM supervisor_team WHERE supervisor_user_id=?", (target_id,))]
            return self.send_json(200, {"user": clean_user(row, team)})

    def restore_backup(self, user: dict, body: dict):
        mapping = {"receivables": "rcv", "customers": "cust", "salesmen": "sales", "deliverymen": "deli",
                   "assignments": "assign", "payments": "pay", "audit": "audit", "shortages": "short"}
        parsed = {}
        count = 0
        for source, target in mapping.items():
            rows = body.get(source)
            if rows is None:
                continue
            if not isinstance(rows, list) or any(not isinstance(r, dict) or not r.get("id") for r in rows):
                raise ValueError(f"Backup section {source} is invalid.")
            ids = [str(row["id"]) for row in rows]
            if any(not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", record_id) for record_id in ids):
                raise ValueError(f"Backup section {source} contains an invalid record ID.")
            if len(ids) != len(set(ids)):
                raise ValueError(f"Backup section {source} contains duplicate IDs.")
            parsed[target] = rows
            count += len(rows)
        if not parsed:
            raise ValueError("The backup file has no recognized record lists.")
        with db_connection() as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                candidate = {collection: parsed.get(collection, get_records(db, collection))
                             for collection in ("cust", "sales", "deli", "assign", "rcv")}
                customers = {str(row.get("id")): row for row in candidate["cust"]}
                sales_ids = {str(row.get("id")) for row in candidate["sales"]}
                delivery_ids = {str(row.get("id")) for row in candidate["deli"]}
                assignment_pairs = {(str(row.get("salesmanId") or ""), str(row.get("deliveryManId") or ""))
                                    for row in candidate["assign"]}
                if any(not valid_customer_name(row.get("name")) for row in candidate["cust"]):
                    raise ValueError("Backup contains an unnamed or placeholder customer.")
                for row in candidate["rcv"]:
                    customer = customers.get(str(row.get("customerId") or ""))
                    salesman_id = str(row.get("salesmanId") or "")
                    delivery_id = str(row.get("deliveryManId") or "")
                    if not customer or not valid_customer_name(customer.get("name")):
                        raise ValueError("Backup receivables must link to named customers.")
                    if salesman_id not in sales_ids or delivery_id not in delivery_ids:
                        raise ValueError("Backup receivables must link to a DSR and delivery route.")
                    if (salesman_id, delivery_id) not in assignment_pairs:
                        raise ValueError("Backup receivables must use an assigned DSR-route pair.")
                for collection, rows in parsed.items():
                    db.execute("DELETE FROM records WHERE collection=?", (collection,))
                    db.executemany("INSERT INTO records(collection,id,payload) VALUES(?,?,?)",
                                   [(collection, str(row["id"]), json_dump(row)) for row in rows])
                if "deli" in parsed:
                    valid_delivery_ids = {str(row["id"]) for row in parsed["deli"]}
                    for team_row in db.execute("SELECT supervisor_user_id,deliveryman_id FROM supervisor_team").fetchall():
                        if team_row["deliveryman_id"] not in valid_delivery_ids:
                            db.execute("DELETE FROM supervisor_team WHERE supervisor_user_id=? AND deliveryman_id=?",
                                       (team_row["supervisor_user_id"], team_row["deliveryman_id"]))
                count += _restore_users_and_settings(db, body)
                audit(db, user, "restore", "system", "all", f"Restored {count} records from backup")
                db.execute("COMMIT")
            except Exception:
                db.execute("ROLLBACK")
                raise
        return self.send_json(200, {"ok": True, "count": count})

    def static_get(self, path: str):
        if path == "/robots.txt":
            return self.send_plaintext(200, "User-agent: *\nDisallow: /\n")
        if path == "/security.txt":
            return self.send_plaintext(200, "Contact: mailto:abdarazack21@gmail.com\nPreferred-Languages: en, sw\nCanonical: https://guled-credit-management.onrender.com/security.txt\n")
        if path == "/":
            path = "/index.html"
        protected = {"/assets/credits_seed.csv", "/assets/credits_seed.json", "/assets/seed_data.js"}
        protected_db = {Path(str(DB_PATH.resolve()) + suffix) for suffix in ("", "-wal", "-shm")}
        protected_assets = {(ROOT / "assets" / name).resolve() for name in ("credits_seed.csv", "credits_seed.json", "seed_data.js")}
        if path in protected or path.startswith("/data/") or path.endswith((".sqlite3", ".sqlite3-wal", ".sqlite3-shm")):
            return self.send_json(404, {"error": "Not found."})
        target = (ROOT / path.lstrip("/")).resolve()
        if ROOT not in target.parents and target != ROOT:
            return self.send_json(404, {"error": "Not found."})
        if target in protected_db or target in protected_assets or (ROOT / "data").resolve() in target.parents:
            return self.send_json(404, {"error": "Not found."})
        if target not in {ROOT / "index.html", ROOT / "manifest.json", ROOT / "sw.js",
                          ROOT / "assets" / "guled_initial_data_template.xlsx",
                          ROOT / "assets" / "guled_demo_data.xlsx",
                          ROOT / "assets" / "guled_master_data_template.xlsx"} \
                and (ROOT / "src").resolve() not in target.parents \
                and (ROOT / "assets" / "icons").resolve() not in target.parents:
            return self.send_json(404, {"error": "Not found."})
        if not target.is_file():
            return self.send_json(404, {"error": "Not found."})
        try:
            body = target.read_bytes()
        except OSError:
            return self.send_json(404, {"error": "Not found."})
        content_type = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send_response(200)
        if target.name == "sw.js":
            self.send_header("Service-Worker-Allowed", "/")
        self.send_headers(content_type + ("; charset=utf-8" if content_type.startswith(("text/", "application/javascript")) else ""), len(body), "no-cache")
        self.end_headers()
        self.wfile.write(body)


def cli_create_super_admin() -> int:
    init_db()
    with db_connection() as db:
        if db.execute("SELECT 1 FROM users WHERE role='super_admin' LIMIT 1").fetchone():
            print("A super admin account already exists.")
            return 1
    username = input("Super admin username: ").strip().lower()
    full_name = input("Full name: ").strip()
    password = __import__("getpass").getpass(f"Password (at least {PASSWORD_MIN} characters): ")
    verify = __import__("getpass").getpass("Confirm password: ")
    if password != verify:
        print("Passwords did not match.")
        return 1
    if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", username) or not full_name:
        print("Enter a valid username and full name.")
        return 1
    problem = validate_password(password)
    if problem:
        print(problem)
        return 1
    salt, user_id, timestamp = secrets.token_hex(16), new_id("u"), now_iso()
    with db_connection() as db:
        try:
            db.execute("INSERT INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,?,'super_admin','',1,0,?,?)",
                       (user_id, username, full_name, password_hash(password, salt), salt, timestamp, timestamp))
            audit(db, None, "setup", "user", user_id, "Created initial super admin")
        except sqlite3.IntegrityError:
            print("That username is already in use.")
            return 1
    print("Super admin created. Sign in to Guled Credit Management.")
    return 0


BACKUP_MAP = {"receivables": "rcv", "customers": "cust", "salesmen": "sales",
              "deliverymen": "deli", "assignments": "assign", "payments": "pay", "shortages": "short",
              "audit": "audit"}


def business_backup_payload(db: sqlite3.Connection) -> dict:
    """The full business dataset (records, user accounts, teams, audit) for off-site backups."""
    data = records_for_user(db, {"role": "admin"})
    users = []
    for row in db.execute("SELECT * FROM users ORDER BY username COLLATE NOCASE"):
        users.append({k: row[k] for k in row.keys() if k != "id"} | {"id": row["id"]})
    teams = [{"supervisor_user_id": r[0], "deliveryman_id": r[1]}
             for r in db.execute("SELECT supervisor_user_id, deliveryman_id FROM supervisor_team")]
    return {"meta": {"app": "Guled Credit Management", "version": "4.0.0", "exported": now_iso()},
            "receivables": data["rcv"], "customers": data["cust"], "salesmen": data["sales"],
            "deliverymen": data["deli"], "assignments": data["assign"], "payments": data["pay"],
            "audit": data.get("audit", []), "shortages": data.get("short", []),
            "users": users, "supervisorTeams": teams, "appConfig": app_config(db)}


def _restore_users_and_settings(db: sqlite3.Connection, payload: dict) -> int:
    """Shared by boot restore and manual JSON restore: user accounts, supervisor teams, shared settings."""
    count = 0
    user_ids = {}
    for row in payload.get("users", []) if isinstance(payload.get("users"), list) else []:
        if not isinstance(row, dict) or not row.get("username") or not row.get("password_hash"):
            continue
        uid = str(row.get("id") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", uid):
            continue
        existing = db.execute("SELECT id FROM users WHERE username=? COLLATE NOCASE", (str(row.get("username")),)).fetchone()
        target_uid = existing["id"] if existing else uid
        db.execute("INSERT OR REPLACE INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at,edit_enabled,edit_window_days,report_range_days,last_seen_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                   (target_uid, str(row.get("username")), str(row.get("full_name") or ""),
                    str(row.get("password_hash")), str(row.get("salt") or ""),
                    str(row.get("role") or "customer"), str(row.get("profile_id") or ""),
                    1 if row.get("active", True) else 0, 1 if row.get("must_change_password") else 0,
                    str(row.get("created_at") or now_iso()), str(row.get("updated_at") or now_iso()),
                    -1 if row.get("edit_enabled") is None else (1 if row.get("edit_enabled") else 0),
                    int(row.get("edit_window_days") or -1), int(row.get("report_range_days") or -1),
                    str(row.get("last_seen_at") or "")))
        user_ids[uid] = target_uid
        count += 1
    for team in payload.get("supervisorTeams", []) if isinstance(payload.get("supervisorTeams"), list) else []:
        if not isinstance(team, dict):
            continue
        sup = user_ids.get(str(team.get("supervisor_user_id") or ""), str(team.get("supervisor_user_id") or ""))
        deli = str(team.get("deliveryman_id") or "")
        if sup and deli:
            db.execute("INSERT OR REPLACE INTO supervisor_team(supervisor_user_id,deliveryman_id) VALUES(?,?)", (sup, deli))
            count += 1
    if payload.get("appConfig") and isinstance(payload["appConfig"], dict):
        db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('app_config',?)", (json_dump(payload["appConfig"]),))
    return count


def restore_business_payload(db: sqlite3.Connection, payload: dict) -> int:
    if not isinstance(payload, dict):
        raise ValueError("Backup payload is not an object.")
    count = 0
    db.execute("BEGIN IMMEDIATE")
    try:
        for source, target in BACKUP_MAP.items():
            rows = payload.get(source)
            if not isinstance(rows, list):
                continue
            for row in rows:
                record_id = str(row.get("id") or "")
                if not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", record_id) or not isinstance(row, dict):
                    continue
                db.execute("INSERT OR REPLACE INTO records(collection,id,payload) VALUES(?,?,?)",
                           (target, record_id, json_dump(row)))
                count += 1
        count += _restore_users_and_settings(db, payload)
        db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('opening_snapshot_loaded','1')")
        db.execute("COMMIT")
    except Exception:
        db.execute("ROLLBACK")
        raise
    return count


def _download_json(url: str, token: str | None) -> dict:
    request = urllib.request.Request(url)
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read().decode("utf-8"))


def backup_is_usable(payload) -> bool:
    """True when a backup actually carries the business: real accounts and/or records.

    Guards two failure modes: a wiped container must never overwrite the good
    remote backup with an empty state, and boot restore must never 'restore'
    a degenerate backup when older history still holds the real data."""
    if not isinstance(payload, dict):
        return False
    users = [u for u in (payload.get("users") or [])
             if isinstance(u, dict) and u.get("username") and u.get("password_hash")]
    records = sum(len(payload.get(k) or []) for k in
                  ("receivables", "customers", "payments", "salesmen", "deliverymen", "shortages"))
    return len(users) >= 2 or (len(users) >= 1 and records > 0)


def _backup_commit_refs(repo: str, path: str, token: str | None, limit: int = 100) -> list[str]:
    """Commit shas that touched the backup file, newest first."""
    url = f"https://api.github.com/repos/{repo}/commits?path={urllib.parse.quote(path)}&per_page={limit}"
    try:
        commits = _download_json(url, token)
    except Exception:
        return []
    return [str(c.get("sha") or "") for c in commits if isinstance(c, dict) and c.get("sha")]


def _github_raw_get(url: str, token: str | None, timeout: int = 120) -> bytes:
    """Download the raw bytes of a repo file (works up to 100 MB via the
    contents API raw media type)."""
    request = urllib.request.Request(url)
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    request.add_header("Accept", "application/vnd.github.raw")
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def _decode_backup_bytes(data: bytes):
    """Backup files are gzipped since the large-ledger fix; older commits
    hold plain JSON — both stay readable."""
    try:
        if data[:2] == b"\x1f\x8b":
            data = gzip.decompress(data)
        return json.loads(data.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError, OSError):
        return None


def _fetch_backup(url: str, token: str | None):
    """Fetch and decode the backup at url. Small files come back through the
    ordinary contents JSON; anything over 1 MB is only served raw, so fall
    back to the raw media type."""
    try:
        payload = _download_json(url, token)
        if isinstance(payload, dict) and payload.get("encoding") == "base64" and payload.get("content"):
            return _decode_backup_bytes(base64.b64decode("".join(payload["content"].split())))
    except urllib.error.HTTPError:
        pass
    return _decode_backup_bytes(_github_raw_get(url, token))


def _backup_file_sha(api_url: str, repo: str, path: str, token: str | None) -> str | None:
    """The contents GET refuses files over 1 MB, so the sha needed to update
    the file is looked up through the latest commit's file list instead."""
    try:
        payload = _download_json(api_url, token)
        if isinstance(payload, dict) and payload.get("sha"):
            return str(payload["sha"])
    except urllib.error.HTTPError:
        pass
    try:
        commits = _download_json(
            f"https://api.github.com/repos/{repo}/commits?path={urllib.parse.quote(path)}&per_page=1", token)
        if isinstance(commits, list) and commits:
            detail = _download_json(f"https://api.github.com/repos/{repo}/commits/{commits[0].get('sha')}", token)
            for entry in detail.get("files") or []:
                if entry.get("filename") == path and entry.get("sha"):
                    return str(entry["sha"])
    except Exception:
        pass
    return None


def start_boot_restore() -> None:
    """On ephemeral hosts: if the database is empty, restore the latest GitHub backup.

    Self-healing: if the newest backup is degenerate (an empty container
    overwrote it), walk back through commit history to the last good backup."""
    url = os.environ.get("GCM_SEED_URL")
    if not url:
        return
    token = os.environ.get("GCM_SEED_TOKEN")
    try:
        with db_connection() as db:
            has_records = db.execute("SELECT 1 FROM records WHERE collection IN ('rcv','cust') LIMIT 1").fetchone()
        if has_records:
            print("Boot restore skipped: business records already present.", file=sys.stderr)
            return
        latest = _fetch_backup(url, token)
        if backup_is_usable(latest):
            with db_connection() as db:
                count = restore_business_payload(db, latest)
            _clear_restore_failure()
            print(f"Boot restore: recovered {count} business records from the backup.", file=sys.stderr)
            return
        # Latest backup is empty/broken — recover from commit history instead.
        repo = os.environ.get("GCM_BACKUP_REPO") or ""
        path = os.environ.get("GCM_BACKUP_PATH", "backups/guled_backup.json")
        if not repo:
            match = re.search(r"/repos/([^/]+/[^/]+)/contents/", url)
            repo = match.group(1) if match else ""
        if repo:
            sep = "&" if "?" in url else "?"
            for ref in _backup_commit_refs(repo, path, token):
                try:
                    candidate = _fetch_backup(f"{url}{sep}ref={ref}", token)
                except Exception:
                    continue
                if backup_is_usable(candidate):
                    with db_connection() as db:
                        count = restore_business_payload(db, candidate)
                    _clear_restore_failure()
                    print(f"Boot restore: the latest backup was empty; recovered {count} records "
                          f"from commit {ref[:8]} in the backup history.", file=sys.stderr)
                    return
        if isinstance(latest, dict) and latest:
            with db_connection() as db:
                count = restore_business_payload(db, latest)
            _clear_restore_failure()
            print(f"Boot restore: history had no usable backup; loaded the latest ({count} records).", file=sys.stderr)
            return
        _record_restore_failure("No backup content was found in the private repo.")
        print("Boot restore: no backup content found; starting with an empty ledger.", file=sys.stderr)
    except Exception as exc:
        reason = f"{type(exc).__name__}: {exc}"
        _record_restore_failure(reason + " — likely an expired or revoked GitHub token (GCM_SEED_TOKEN).")
        print(f"Boot restore failed ({reason}); starting with an empty ledger.", file=sys.stderr)


def _record_backup_health(*, last_ok: str | None = None, error: str | None = None) -> None:
    """Track backup health so the UI can warn BEFORE a restart loses data
    (e.g. an expired GitHub token stops the backup loop silently)."""
    try:
        with db_connection() as db:
            status = {}
            row = db.execute("SELECT value FROM app_meta WHERE key='backup_status'").fetchone()
            if row:
                try:
                    status = json.loads(row["value"] or "{}")
                except json.JSONDecodeError:
                    status = {}
            if last_ok:
                status["lastOk"] = last_ok
                status.pop("lastError", None)
                status.pop("failedAt", None)
            if error:
                status["lastError"] = error[:200]
                status["failedAt"] = now_iso()
            db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('backup_status',?)", (json_dump(status),))
    except Exception:
        pass


def _record_restore_failure(reason: str) -> None:
    try:
        with db_connection() as db:
            db.execute("INSERT OR REPLACE INTO app_meta(key,value) VALUES('restore_failed',?)",
                       (json_dump({"failedAt": now_iso(), "reason": reason[:200]}),))
    except Exception:
        pass


def _clear_restore_failure() -> None:
    try:
        with db_connection() as db:
            db.execute("DELETE FROM app_meta WHERE key='restore_failed'")
    except Exception:
        pass


def github_backup_loop() -> None:
    """Keeps a live JSON backup of business data in a private GitHub repo."""
    token = os.environ.get("GCM_BACKUP_TOKEN")
    repo = os.environ.get("GCM_BACKUP_REPO")
    if not token or not repo:
        return
    path = os.environ.get("GCM_BACKUP_PATH", "backups/guled_backup.json")
    interval = max(60, int(os.environ.get("GCM_BACKUP_SECONDS", "300")))
    api_url = f"https://api.github.com/repos/{repo}/contents/{path}"
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json",
               "User-Agent": "guled-credit-management"}
    last_synced = -1
    while True:
        time.sleep(interval)
        if _write_counter["n"] == last_synced:
            continue
        try:
            with db_connection() as db:
                payload = business_backup_payload(db)
            if not backup_is_usable(payload):
                # A wiped or half-bootstrapped container must never erase the
                # good remote backup (e.g. failed-login audits bump the write
                # counter on an empty ledger — push nothing in that state).
                print("GitHub backup skipped: local ledger is empty; remote backup preserved.",
                      file=sys.stderr)
                last_synced = _write_counter["n"]
                continue
            # gzip keeps large ledgers well inside GitHub's API limits:
            # a 15 MB dataset compresses to ~1-2 MB, so the contents API
            # never rejects the read or the write.
            raw = json_dump(payload).encode("utf-8")
            content = base64.b64encode(gzip.compress(raw, compresslevel=6)).decode("ascii")
            sha = _backup_file_sha(api_url, repo, path, token)
            body = {"message": "Automated Guled ledger backup", "content": content}
            if sha:
                body["sha"] = sha
            request = urllib.request.Request(api_url, data=json_dump(body).encode("utf-8"), headers=headers, method="PUT")
            with urllib.request.urlopen(request, timeout=60) as response:
                response.read()
            last_synced = _write_counter["n"]
            _record_backup_health(last_ok=now_iso())
            print(f"GitHub backup saved ({path}).", file=sys.stderr)
        except Exception as exc:
            _record_backup_health(error=f"{type(exc).__name__}: {exc}")
            print(f"GitHub backup failed ({type(exc).__name__}); retrying next cycle.", file=sys.stderr)


def bootstrap_admin_from_env() -> None:
    """Hands-off cloud setup: create the first super admin from GCM_ADMIN_* env vars."""
    username = os.environ.get("GCM_ADMIN_USERNAME", "").strip().lower()
    full_name = os.environ.get("GCM_ADMIN_FULLNAME", "").strip() or "Super Admin"
    password = os.environ.get("GCM_ADMIN_PASSWORD", "")
    if not username or not password:
        return
    try:
        with db_connection() as db:
            if db.execute("SELECT 1 FROM users WHERE role='super_admin' LIMIT 1").fetchone():
                return
            if not re.fullmatch(r"[a-z0-9][a-z0-9._-]{2,39}", username):
                print("GCM_ADMIN_USERNAME is invalid; skipping admin bootstrap.", file=sys.stderr)
                return
            problem = validate_password(password)
            if problem:
                print(f"GCM_ADMIN_PASSWORD rejected: {problem}", file=sys.stderr)
                return
            if db.execute("SELECT 1 FROM users WHERE username=? COLLATE NOCASE", (username,)).fetchone():
                print("GCM_ADMIN_USERNAME already in use; skipping admin bootstrap.", file=sys.stderr)
                return
            salt = secrets.token_hex(16)
            db.execute("INSERT INTO users(id,username,full_name,password_hash,salt,role,profile_id,active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,?,'super_admin','',1,0,?,?)",
                        (new_id("u"), username, full_name, password_hash(password, salt), salt, now_iso(), now_iso()))
            audit(db, None, "setup", "user", username, f"Bootstrapped super admin {username} from environment")
        print(f"Super admin '{username}' created from GCM_ADMIN_* environment.", file=sys.stderr)
    except Exception as exc:
        print(f"Admin bootstrap failed: {type(exc).__name__}", file=sys.stderr)


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "create-super-admin":
        return cli_create_super_admin()
    init_db()
    start_boot_restore()
    bootstrap_admin_from_env()
    threading.Thread(target=github_backup_loop, daemon=True, name="gcm-backup").start()
    host = os.environ.get("GCM_HOST", "127.0.0.1")
    port = int(os.environ.get("GCM_PORT", "8080"))
    cert, key = os.environ.get("GCM_TLS_CERT"), os.environ.get("GCM_TLS_KEY")
    allow_plain = os.environ.get("GCM_ALLOW_PLAIN") == "1"
    if host not in LOCAL_HOSTS and not (cert and key) and not allow_plain:
        print("Refusing to expose sign-in over plain HTTP. Set GCM_TLS_CERT and GCM_TLS_KEY for LAN access.", file=sys.stderr)
        return 2
    httpd = ThreadingHTTPServer((host, port), Handler)
    httpd.daemon_threads = True
    httpd.gcm_tls = bool(cert and key)
    scheme = "http"
    if cert and key:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.load_cert_chain(certfile=cert, keyfile=key)
        httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
        scheme = "https"
    print(f"{scheme}://{host}:{port} — Guled Credit Management")
    http_port = os.environ.get("GCM_HTTP_PORT")
    if cert and key and http_port:
        httpd_http = ThreadingHTTPServer((host, int(http_port)), Handler)
        httpd_http.daemon_threads = True
        httpd_http.gcm_tls = False
        threading.Thread(target=httpd_http.serve_forever, name="gcm-http", daemon=True).start()
        print(f"http://{host}:{http_port} — plaintext Wi-Fi test access")
    httpd.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
