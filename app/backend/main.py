#!/usr/bin/env python3
"""
Apprise Hub – lokale Weboberfläche & REST-API für die Apprise-Bibliothek.

Dünne FastAPI-Anwendung, die:
  - gespeicherte Apprise-URLs (Dienste) mit Namen und Tags verwaltet,
  - Benachrichtigungen über die Apprise-Bibliothek (caronc/apprise) versendet,
  - eine Sende-Historie führt,
  - die Konfiguration im Apprise-Textformat exportiert/importiert,
  - das React/Vite-Frontend aus static/ ausliefert.

Daten liegen in SQLite unter $APPRISE_HUB_DATA (Default: /var/lib/apprise-hub).
Läuft vollständig lokal – Nachrichten gehen direkt vom Server an den jeweiligen
Zieldienst, ohne Drittanbieter dazwischen.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import apprise as apprise_pkg
from apprise import Apprise, NotifyFormat, NotifyType
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_VERSION = "1.0.0"
BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
DATA_DIR = Path(os.environ.get("APPRISE_HUB_DATA", "/var/lib/apprise-hub")).expanduser()
DB_PATH = DATA_DIR / "apprise-hub.sqlite3"

NOTIFY_TYPES = [t.value for t in NotifyType]
BODY_FORMATS = [f.value for f in NotifyFormat]
TAG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
HISTORY_LIMIT = 500
SEND_TIMEOUT = float(os.environ.get("APPRISE_HUB_TIMEOUT", "12"))

app = FastAPI(title="Apprise Hub", version=APP_VERSION, docs_url="/api/docs", redoc_url=None)

_db_lock = threading.Lock()
_schemas_cache: list[dict[str, Any]] | None = None


# ── Datenbank ───────────────────────────────────────────────────────────────
def _connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA busy_timeout=5000")
    return con


def init_db() -> None:
    with _db_lock, _connect() as con:
        con.executescript(
            """
            CREATE TABLE IF NOT EXISTS services (
                id           TEXT PRIMARY KEY,
                name         TEXT NOT NULL,
                url          TEXT NOT NULL,
                scheme       TEXT NOT NULL DEFAULT '',
                service_type TEXT NOT NULL DEFAULT '',
                tags         TEXT NOT NULL DEFAULT '[]',
                enabled      INTEGER NOT NULL DEFAULT 1,
                created_at   TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS history (
                id           TEXT PRIMARY KEY,
                ts           TEXT NOT NULL,
                title        TEXT NOT NULL DEFAULT '',
                body         TEXT NOT NULL DEFAULT '',
                notify_type  TEXT NOT NULL DEFAULT 'info',
                body_format  TEXT NOT NULL DEFAULT 'text',
                tags         TEXT NOT NULL DEFAULT '[]',
                source       TEXT NOT NULL DEFAULT 'web',
                success      INTEGER NOT NULL DEFAULT 0,
                total        INTEGER NOT NULL DEFAULT 0,
                results      TEXT NOT NULL DEFAULT '[]'
            );
            CREATE INDEX IF NOT EXISTS idx_history_ts ON history(ts DESC);
            """
        )


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


# ── Hilfsfunktionen ─────────────────────────────────────────────────────────
def normalize_tags(raw: list[str] | str | None) -> list[str]:
    """Tags klein schreiben, splitten, deduplizieren und validieren."""
    if raw is None:
        return []
    parts: list[str] = []
    if isinstance(raw, str):
        parts = re.split(r"[,\s]+", raw)
    else:
        for item in raw:
            parts.extend(re.split(r"[,\s]+", str(item)))
    result: list[str] = []
    for part in parts:
        tag = part.strip().lower()
        if not tag:
            continue
        if not TAG_RE.match(tag):
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Ungültiger Tag '{tag}': erlaubt sind a–z, 0–9, _ und - "
                    "(Beginn mit Buchstabe/Zahl, max. 32 Zeichen)."
                ),
            )
        if tag not in result:
            result.append(tag)
    if len(result) > 12:
        raise HTTPException(status_code=400, detail="Maximal 12 Tags pro Dienst.")
    return result


def inspect_url(url: str) -> tuple[str, str, str]:
    """Apprise-URL prüfen. Liefert (url, service_type, scheme) oder wirft 400."""
    url = (url or "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="Apprise-URL darf nicht leer sein.")
    if len(url) > 2048:
        raise HTTPException(status_code=400, detail="Apprise-URL ist zu lang (max. 2048 Zeichen).")
    if "://" not in url:
        raise HTTPException(
            status_code=400,
            detail="Apprise-URL muss ein Schema enthalten, z. B. ntfy://host/topic oder discord://id/token.",
        )
    scheme = url.split("://", 1)[0].lower()
    service_type = scheme.upper()
    probe = Apprise()
    try:
        accepted = probe.add(url)
    except Exception as exc:  # Apprise wirft bei kaputten URLs gern breit
        raise HTTPException(status_code=400, detail=f"Ungültige Apprise-URL: {exc}") from exc
    if not accepted:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Apprise erkennt das Schema '{scheme}://' nicht oder die URL ist unvollständig. "
                "Prüfe die Beispielvorlagen oder die Apprise-Dokumentation."
            ),
        )
    for server in probe.services:
        service_type = getattr(server, "service_name", None) or scheme.upper()
        break
    return url, str(service_type), scheme


def mask_url(url: str) -> str:
    """URL für die Anzeige unkenntlich machen (Tokens stehen in Pfad/Query)."""
    scheme = url.split("://", 1)[0] if "://" in url else "url"
    return f"{scheme}://••••••••"


def _service_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "name": row["name"],
        "url": row["url"],
        "url_masked": mask_url(row["url"]),
        "scheme": row["scheme"],
        "service_type": row["service_type"],
        "tags": json.loads(row["tags"] or "[]"),
        "enabled": bool(row["enabled"]),
        "created_at": row["created_at"],
    }


def _history_row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "ts": row["ts"],
        "title": row["title"],
        "body": row["body"],
        "notify_type": row["notify_type"],
        "body_format": row["body_format"],
        "tags": json.loads(row["tags"] or "[]"),
        "source": row["source"],
        "success": row["success"],
        "total": row["total"],
        "results": json.loads(row["results"] or "[]"),
    }


def list_services(enabled_only: bool = False) -> list[dict[str, Any]]:
    with _connect() as con:
        if enabled_only:
            rows = con.execute("SELECT * FROM services WHERE enabled = 1 ORDER BY name COLLATE NOCASE, created_at").fetchall()
        else:
            rows = con.execute("SELECT * FROM services ORDER BY name COLLATE NOCASE, created_at").fetchall()
    return [_service_row_to_dict(r) for r in rows]


def get_service(sid: str) -> dict[str, Any]:
    with _connect() as con:
        row = con.execute("SELECT * FROM services WHERE id = ?", (sid,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Dienst nicht gefunden.")
    return _service_row_to_dict(row)


def supported_schemas() -> list[dict[str, Any]]:
    """Katalog der von Apprise unterstützten Dienste (gecacht)."""
    global _schemas_cache
    if _schemas_cache is None:
        try:
            details = Apprise().details()
            schemas: list[dict[str, Any]] = []
            for item in details.get("schemas", []):
                det = item.get("details", {}) or {}
                templates = [str(t) for t in (det.get("templates") or ())][:4]
                schemas.append(
                    {
                        "name": str(item.get("service_name") or "Unbekannt"),
                        "url": str(item.get("service_url") or ""),
                        "setup_url": str(item.get("setup_url") or ""),
                        "templates": templates,
                        "category": str(item.get("category") or ""),
                    }
                )
            schemas.sort(key=lambda s: s["name"].casefold())
            _schemas_cache = schemas
        except Exception:
            _schemas_cache = []
    return _schemas_cache


# ── Versand ─────────────────────────────────────────────────────────────────
def send_one(
    service: dict[str, Any],
    title: str,
    body: str,
    notify_type: str = "info",
    body_format: str = "text",
) -> dict[str, Any]:
    """Nachricht an genau einen gespeicherten Dienst senden."""
    started = time.monotonic()
    result_entry: dict[str, Any] = {
        "service_id": service["id"],
        "name": service["name"],
        "service_type": service.get("service_type", ""),
        "status": "failure",
        "elapsed": 0.0,
        "error": "",
        "logs": [],
    }
    try:
        client = Apprise()
        if not client.add(service["url"]):
            result_entry["error"] = "Gespeicherte URL wird von Apprise nicht akzeptiert."
            result_entry["elapsed"] = round(time.monotonic() - started, 3)
            return result_entry
        result = client.notify(
            body=body,
            title=title,
            notify_type=NotifyType(notify_type),
            body_format=NotifyFormat(body_format),
            timeout=SEND_TIMEOUT,
        )
    except Exception as exc:
        result_entry["error"] = f"{type(exc).__name__}: {exc}"
        result_entry["elapsed"] = round(time.monotonic() - started, 3)
        return result_entry

    logs: list[str] = []
    for res in getattr(result, "results", ()) or ():
        for attempt in getattr(res, "attempts", ()) or ():
            for entry in getattr(attempt, "logs", ()) or ():
                message = getattr(entry, "message", "") or str(entry)
                level = getattr(entry, "level", "INFO")
                logs.append(f"{level}: {message}")
        if not result_entry["service_type"]:
            result_entry["service_type"] = getattr(res, "name", "")
    if not logs and hasattr(result, "call_logs"):
        try:
            for entry in result.call_logs():
                logs.append(f"{getattr(entry, 'level', 'INFO')}: {getattr(entry, 'message', entry)}")
        except Exception:
            pass

    ok = bool(getattr(result, "success_count", 0)) and not getattr(result, "failed_count", 0)
    result_entry["status"] = "success" if ok else "failure"
    result_entry["elapsed"] = round(float(getattr(result, "elapsed", time.monotonic() - started) or 0), 3)
    result_entry["logs"] = logs[-8:]
    if not ok:
        errors = [line for line in logs if line.startswith(("ERROR", "WARNING", "CRITICAL"))]
        result_entry["error"] = (errors[-1] if errors else (logs[-1] if logs else "Zustellung fehlgeschlagen."))
    return result_entry


def dispatch(
    services: list[dict[str, Any]],
    title: str,
    body: str,
    notify_type: str,
    body_format: str,
) -> tuple[list[dict[str, Any]], int, int]:
    """Dienste parallel benachrichtigen; Reihenfolge bleibt erhalten."""
    if not services:
        return [], 0, 0
    if len(services) == 1:
        results = [send_one(services[0], title, body, notify_type, body_format)]
    else:
        workers = min(8, len(services))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [
                pool.submit(send_one, svc, title, body, notify_type, body_format)
                for svc in services
            ]
            results = [f.result() for f in futures]
    success = sum(1 for r in results if r["status"] == "success")
    return results, success, len(results)


def record_history(
    title: str,
    body: str,
    notify_type: str,
    body_format: str,
    tags: list[str],
    source: str,
    results: list[dict[str, Any]],
    success: int,
    total: int,
) -> dict[str, Any]:
    entry = {
        "id": uuid.uuid4().hex[:12],
        "ts": _now(),
        "title": title,
        "body": body,
        "notify_type": notify_type,
        "body_format": body_format,
        "tags": tags,
        "source": source,
        "success": success,
        "total": total,
        "results": results,
    }
    with _db_lock, _connect() as con:
        con.execute(
            "INSERT INTO history (id, ts, title, body, notify_type, body_format, tags, source, success, total, results) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                entry["id"], entry["ts"], entry["title"], entry["body"], entry["notify_type"],
                entry["body_format"], json.dumps(entry["tags"]), entry["source"],
                entry["success"], entry["total"], json.dumps(entry["results"]),
            ),
        )
        con.execute(
            "DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY ts DESC LIMIT ?)",
            (HISTORY_LIMIT,),
        )
    return entry


# ── Request-Modelle ─────────────────────────────────────────────────────────
class ServiceCreate(BaseModel):
    name: str = Field(default="", max_length=100)
    url: str = Field(min_length=3, max_length=2048)
    tags: list[str] | str = Field(default_factory=list)
    enabled: bool = True


class ServiceUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=100)
    url: str | None = Field(default=None, min_length=3, max_length=2048)
    tags: list[str] | str | None = None
    enabled: bool | None = None


class ValidateIn(BaseModel):
    url: str = Field(min_length=3, max_length=2048)


class NotifyIn(BaseModel):
    title: str = Field(default="", max_length=200)
    body: str = Field(min_length=1, max_length=10000)
    notify_type: str = "info"
    body_format: str = "text"
    tags: list[str] | str = Field(default_factory=list)
    service_ids: list[str] = Field(default_factory=list)


class TestIn(BaseModel):
    title: str = Field(default="Apprise Hub Test", max_length=200)
    body: str = Field(
        default="Dies ist eine Testnachricht von Apprise Hub.",
        min_length=1,
        max_length=10000,
    )
    notify_type: str = "info"
    body_format: str = "text"


class ImportIn(BaseModel):
    content: str = Field(min_length=1, max_length=200000)


# ── Endpunkte ───────────────────────────────────────────────────────────────
@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "app": "apprise-hub",
        "version": APP_VERSION,
        "apprise_version": apprise_pkg.__version__,
    }


@app.get("/api/status")
def status() -> dict[str, Any]:
    with _connect() as con:
        total = con.execute("SELECT COUNT(*) FROM services").fetchone()[0]
        enabled = con.execute("SELECT COUNT(*) FROM services WHERE enabled = 1").fetchone()[0]
        history = con.execute("SELECT COUNT(*) FROM history").fetchone()[0]
    return {
        "app": "apprise-hub",
        "version": APP_VERSION,
        "apprise_version": apprise_pkg.__version__,
        "python_version": sys.version.split()[0],
        "services_total": total,
        "services_enabled": enabled,
        "history_count": history,
        "supported_services": len(supported_schemas()),
        "notify_types": NOTIFY_TYPES,
        "body_formats": BODY_FORMATS,
        "data_dir": str(DATA_DIR),
    }


@app.get("/api/services")
def api_list_services() -> list[dict[str, Any]]:
    return list_services()


@app.post("/api/services", status_code=201)
def api_create_service(payload: ServiceCreate) -> dict[str, Any]:
    url, service_type, scheme = inspect_url(payload.url)
    tags = normalize_tags(payload.tags)
    name = payload.name.strip() or service_type
    with _db_lock, _connect() as con:
        dup = con.execute("SELECT id, name FROM services WHERE url = ?", (url,)).fetchone()
        if dup is not None:
            raise HTTPException(
                status_code=409,
                detail=f"Diese Apprise-URL ist bereits als Dienst '{dup['name']}' gespeichert.",
            )
        sid = uuid.uuid4().hex[:12]
        con.execute(
            "INSERT INTO services (id, name, url, scheme, service_type, tags, enabled, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (sid, name, url, scheme, service_type, json.dumps(tags), 1 if payload.enabled else 0, _now()),
        )
        row = con.execute("SELECT * FROM services WHERE id = ?", (sid,)).fetchone()
    return _service_row_to_dict(row)


@app.put("/api/services/{sid}")
def api_update_service(sid: str, payload: ServiceUpdate) -> dict[str, Any]:
    current = get_service(sid)
    name = current["name"]
    url = current["url"]
    scheme = current["scheme"]
    service_type = current["service_type"]
    tags = current["tags"]
    enabled = current["enabled"]

    if payload.name is not None:
        name = payload.name.strip() or service_type
    if payload.url is not None:
        new_url, service_type, scheme = inspect_url(payload.url)
        if new_url != url:
            with _connect() as con:
                dup = con.execute(
                    "SELECT id, name FROM services WHERE url = ? AND id != ?", (new_url, sid)
                ).fetchone()
            if dup is not None:
                raise HTTPException(
                    status_code=409,
                    detail=f"Diese Apprise-URL ist bereits als Dienst '{dup['name']}' gespeichert.",
                )
            url = new_url
    if payload.tags is not None:
        tags = normalize_tags(payload.tags)
    if payload.enabled is not None:
        enabled = payload.enabled

    with _db_lock, _connect() as con:
        con.execute(
            "UPDATE services SET name = ?, url = ?, scheme = ?, service_type = ?, tags = ?, enabled = ? WHERE id = ?",
            (name, url, scheme, service_type, json.dumps(tags), 1 if enabled else 0, sid),
        )
        row = con.execute("SELECT * FROM services WHERE id = ?", (sid,)).fetchone()
    return _service_row_to_dict(row)


@app.delete("/api/services/{sid}", status_code=204)
def api_delete_service(sid: str) -> Response:
    get_service(sid)
    with _db_lock, _connect() as con:
        con.execute("DELETE FROM services WHERE id = ?", (sid,))
    return Response(status_code=204)


@app.post("/api/services/validate")
def api_validate_url(payload: ValidateIn) -> dict[str, Any]:
    try:
        url, service_type, scheme = inspect_url(payload.url)
    except HTTPException as exc:
        return {"valid": False, "error": exc.detail}
    return {"valid": True, "service_type": service_type, "scheme": scheme, "url_masked": mask_url(url)}


@app.post("/api/services/{sid}/test")
def api_test_service(sid: str, payload: TestIn | None = None) -> dict[str, Any]:
    service = get_service(sid)
    data = payload or TestIn()
    ntype = _check_notify_type(data.notify_type)
    bformat = _check_body_format(data.body_format)
    result = send_one(service, data.title, data.body, ntype, bformat)
    entry = record_history(
        title=data.title,
        body=data.body,
        notify_type=ntype,
        body_format=bformat,
        tags=["test"],
        source="test",
        results=[result],
        success=1 if result["status"] == "success" else 0,
        total=1,
    )
    return {"history": entry, "result": result}


def _check_notify_type(value: str) -> str:
    value = (value or "info").lower()
    if value not in NOTIFY_TYPES:
        raise HTTPException(status_code=400, detail=f"Ungültiger notify_type '{value}' (erlaubt: {', '.join(NOTIFY_TYPES)}).")
    return value


def _check_body_format(value: str | None) -> str:
    value = (value or "text").lower()
    if value not in BODY_FORMATS:
        raise HTTPException(status_code=400, detail=f"Ungültiges body_format '{value}' (erlaubt: {', '.join(BODY_FORMATS)}).")
    return value


@app.post("/api/notify")
def api_notify(payload: NotifyIn) -> dict[str, Any]:
    ntype = _check_notify_type(payload.notify_type)
    bformat = _check_body_format(payload.body_format)
    body = payload.body.strip()
    if not body:
        raise HTTPException(status_code=400, detail="Nachrichtentext darf nicht leer sein.")
    title = payload.title.strip()
    all_services = list_services(enabled_only=True)

    if payload.service_ids:
        wanted = set(payload.service_ids)
        targets = [s for s in all_services if s["id"] in wanted]
        if not targets:
            raise HTTPException(status_code=400, detail="Keiner der gewählten Dienste ist aktiv oder vorhanden.")
    elif payload.tags:
        wanted_tags = set(normalize_tags(payload.tags))
        targets = [s for s in all_services if wanted_tags.intersection(s["tags"])]
        if not targets:
            raise HTTPException(status_code=400, detail="Kein aktiver Dienst passt zu den gewählten Tags.")
    else:
        targets = all_services
        if not targets:
            raise HTTPException(status_code=400, detail="Keine aktiven Dienste vorhanden – bitte zuerst einen Dienst anlegen.")

    results, success, total = dispatch(targets, title, body, ntype, bformat)
    entry = record_history(
        title=title,
        body=body,
        notify_type=ntype,
        body_format=bformat,
        tags=normalize_tags(payload.tags),
        source="web",
        results=results,
        success=success,
        total=total,
    )
    return entry


@app.get("/api/history")
def api_history(limit: int = Query(default=50, ge=1, le=200)) -> list[dict[str, Any]]:
    with _connect() as con:
        rows = con.execute("SELECT * FROM history ORDER BY ts DESC, rowid DESC LIMIT ?", (limit,)).fetchall()
    return [_history_row_to_dict(r) for r in rows]


@app.delete("/api/history", status_code=204)
def api_clear_history() -> Response:
    with _db_lock, _connect() as con:
        con.execute("DELETE FROM history")
    return Response(status_code=204)


@app.get("/api/services/templates")
def api_templates(q: str = Query(default="", max_length=100)) -> list[dict[str, Any]]:
    schemas = supported_schemas()
    needle = q.strip().casefold()
    if not needle:
        return schemas
    return [
        s for s in schemas
        if needle in s["name"].casefold()
        or any(needle in t.casefold() for t in s["templates"])
        or needle in s.get("category", "").casefold()
    ]


@app.get("/api/export", response_class=PlainTextResponse)
def api_export() -> PlainTextResponse:
    services = [s for s in list_services() if s["enabled"]]
    lines = [
        "# Apprise Hub – Konfigurations-Export",
        f"# Erstellt: {_now()} – {len(services)} aktive Dienste",
        "# Format: <Tags>=<Apprise-URL>  (ohne Tags steht die URL allein in der Zeile)",
        "",
    ]
    for svc in services:
        tag_part = ",".join(svc["tags"])
        lines.append(f"{tag_part}={svc['url']}" if tag_part else svc["url"])
    return PlainTextResponse("\n".join(lines) + "\n")


def _parse_config_text(content: str) -> list[tuple[str, list[str]]]:
    entries: list[tuple[str, list[str]]] = []
    for raw in content.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or line.startswith(";"):
            continue
        if line.lower().startswith("include "):
            continue
        if "=" in line and "://" in line:
            left, right = line.split("=", 1)
            if "://" in left:
                entries.append((line, []))
            else:
                tags = [t for t in re.split(r"[,\s]+", left.strip()) if t]
                entries.append((right.strip(), tags))
        else:
            entries.append((line, []))
    return entries


@app.post("/api/import")
def api_import(payload: ImportIn) -> dict[str, Any]:
    entries = _parse_config_text(payload.content)
    imported = 0
    skipped = 0
    errors: list[str] = []
    with _db_lock, _connect() as con:
        existing = {row["url"] for row in con.execute("SELECT url FROM services").fetchall()}
        for raw_url, raw_tags in entries:
            try:
                url, service_type, scheme = inspect_url(raw_url)
                tags = normalize_tags(raw_tags)
            except HTTPException as exc:
                errors.append(f"{raw_url[:60]}: {exc.detail}")
                continue
            if url in existing:
                skipped += 1
                continue
            name = service_type
            base = name
            suffix = 2
            while con.execute("SELECT 1 FROM services WHERE name = ?", (name,)).fetchone():
                name = f"{base} {suffix}"
                suffix += 1
            con.execute(
                "INSERT INTO services (id, name, url, scheme, service_type, tags, enabled, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, 1, ?)",
                (uuid.uuid4().hex[:12], name, url, scheme, service_type, json.dumps(tags), _now()),
            )
            existing.add(url)
            imported += 1
    return {"imported": imported, "skipped": skipped, "errors": errors[:20], "total_lines": len(entries)}


# ── Frontend (statischer Build) ─────────────────────────────────────────────
if (STATIC_DIR / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=STATIC_DIR / "assets"), name="assets")


@app.get("/", include_in_schema=False)
def index():
    index_file = STATIC_DIR / "index.html"
    if index_file.is_file():
        return FileResponse(index_file)
    return JSONResponse(
        {
            "app": "Apprise Hub",
            "hint": "Frontend ist noch nicht gebaut. Im Repo: cd app/frontend && npm ci && npm run build",
            "api_docs": "/api/docs",
            "health": "/health",
        }
    )


@app.get("/favicon.svg", include_in_schema=False)
def favicon():
    fav = STATIC_DIR / "favicon.svg"
    if fav.is_file():
        return FileResponse(fav, media_type="image/svg+xml")
    raise HTTPException(status_code=404)


init_db()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "main:app",
        host=os.environ.get("APPRISE_HUB_HOST", "0.0.0.0"),
        port=int(os.environ.get("APPRISE_HUB_PORT", "8789")),
    )
