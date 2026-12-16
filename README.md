# 🔔 Apprise Hub – Proxmox-Installer

Ein-Klick-Installer für **[Apprise](https://github.com/caronc/apprise)** – die
Push-Notification-Bibliothek mit über 190 unterstützten Diensten (ntfy,
Telegram, Discord, E-Mail, Home Assistant, Gotify, Slack, Pushover, Matrix …) –
als **LXC-Container** auf Proxmox VE, im Stil der Proxmox VE Community Scripts.

> **Abgrenzung:** `community-scripts/ProxmoxVE` hat nur
> [`ct/apprise-api.sh`](https://github.com/community-scripts/ProxmoxVE/blob/main/ct/apprise-api.sh)
> (installiert **[caronc/apprise-api](https://github.com/caronc/apprise-api)**,
> den REST-Wrapper). Dieses Repo baut auf dem von dir verlinkten
> **[caronc/apprise](https://github.com/caronc/apprise)** (Library + CLI) auf und
> ergänzt eine eigene, deutsche Web-UI (**Apprise Hub**) mit Dienstverwaltung,
> Tags, Testfunktion, Verlauf, Dienst-Katalog und Export/Import.

Dieser Installer macht daraus einen immer-laufenden **Benachrichtigungs-Gateway
auf dem Proxmox-Host**: Web-UI + REST-API + `apprise`-CLI im LXC, Dienste und
Verlauf in SQLite im Container, Reboot-sicher per systemd.

## Installieren (Einzeiler auf dem Proxmox-Host als root)

```bash
bash -c "$(wget -qLO - https://raw.githubusercontent.com/HatchetMan111/AppRiseNotificationServer/main/install/apprise-hub.sh)"
```

**Was das Script tut:** Es lädt das Debian-Template (12 bevorzugt, sonst 13),
legt einen unprivilegierten LXC-Container an (Standard: 2 vCPU, 1024 MB RAM,
4 GB Disk, Thin-Pool bevorzugt), installiert im Container Python-venv +
Apprise aus PyPI + FastAPI/uvicorn, baut das React/Vite-Frontend einmalig mit
`npm ci && npm run build`, richtet den systemd-Service `apprise-hub` mit eigenem
User `apprise` ein, prüft `/health` (HTTP 200) vom Host aus und gibt URL,
CT-ID, Passwort und Update-Befehle aus.

Am Ende steht z. B.:

```
━━━ 🔔 Apprise Hub ist bereit! ━━━

  ════════════════════════════════════════════════════════════
  🌐 Web-UI:      http://10.120.1.210:8789
  🔌 API-Health:  http://10.120.1.210:8789/health
  🐚 Terminal:    pct enter 210
  🔑 Root-PW:     **********
  📦 Apprise:     v2.4.0 (caronc/apprise)
  📊 Ressourcen:  2 vCPU, 1024 MB RAM, 4 GB Disk (local-lvm)
  💾 Daten:       /var/lib/apprise-hub (im CT, bleibt bei --update)
  🔧 Installer:   v1.0.0
  ════════════════════════════════════════════════════════════
```

## Optionen (hinter dem schließenden Anführungszeichen anhängen)

```bash
bash -c "$(wget -qLO - https://raw.githubusercontent.com/HatchetMan111/AppRiseNotificationServer/main/install/apprise-hub.sh)" --id 210 --port 8789 --memory 1024
```

| Option | Default | Bedeutung |
|---|---|---|
| `--id ID` | nächste freie ID (`pvesh nextid`) | Container-ID (prüft `pct` **und** `qm`) |
| `--hostname NAME` | `apprise` | CT-Hostname |
| `--storage NAME` | automatisch | Rootfs-Storage; **Thin-Pools** (`lvmthin`, `zfspool`, `btrfs`) vor `dir`/`lvm` |
| `--rootfs GB` | 4 | Disk-Größe (Debian + venv + einmaliger Node-Build) |
| `--cores N` | 2 | vCPUs |
| `--memory MB` | 1024 | RAM (Apprise/FastAPI brauchen ~60–100 MB, Build-Spitze ist größer) |
| `--swap MB` | 512 | Swap-Puffer für den `npm`-Build |
| `--bridge BR` | `vmbr0` | Linux-Bridge |
| `--ip CIDR` | DHCP | statische IP, z. B. `--ip 192.168.1.50/24` |
| `--gateway GW` | – | Gateway (nur mit `--ip`) |
| `--password PW` | generiert | Root-Passwort des CTs |
| `--sshkey PFAD\|URL` | – | Public-Key für SSH-Login als root im CT |
| `--privileged` | unprivileged | Privileged Container (nicht empfohlen) |
| `--force` | – | vorhandenen CT gleichen Hostnamens löschen + neu anlegen |
| `--port PORT` | 8789 | Web-UI/API-Port (≥ 1024, Dienst läuft als non-root) |
| `--version TAG` | PyPI aktuell | Apprise-Release pinnen, z. B. `2.4.0` / `v2.4.0` |
| `--update` | – | Code + Frontend neu bauen, **Daten bleiben** (`/var/lib/apprise-hub`) |
| `--uninstall` | – | CT stoppen + löschen (**Daten gehen verloren**) |
| `--status` | – | CT-/Service-/Version-/HTTP-Status |
| `--non-interactive`, `--yes` | – | keine Rückfragen (Defaults + Env-Vars) |
| `--debug` | – | vollständiges `bash -x`-Trace |

Ohne `--yes`/`--non-interactive` fragt der Installer auf einem Terminal nach
CT-ID, CPU, RAM, Disk, unprivileged, statischer IP, Gateway und Root-Passwort
(Enter übernimmt den Standardwert).

## Was im Container läuft

- **Backend:** FastAPI + uvicorn (`app/backend/main.py`, Port `8789`, bindet
  `0.0.0.0`), nutzt die **Apprise-Bibliothek** (`caronc/apprise` aus PyPI) und
  liefert das gebaute Frontend unter `/` aus.
- **Frontend:** React + Vite (`app/frontend/`), beim Install einmalig im CT
  gebaut (`npm ci && npm run build` → `app/backend/static/`). Kein Vite-Dev-Server
  als Dienst.
- **CLI:** `apprise` → `/usr/local/bin/apprise` und `/usr/bin/apprise` (beide → `.venv/bin/apprise`; funktioniert auch in `pct exec` mit minimalem PATH).
- **systemd:** `apprise-hub.service` (`User=apprise`, `Restart=always`,
  `After=network-online.target`, `EnvironmentFile=/opt/apprise-hub/.env.runtime`,
  `ProtectSystem=full`, `PrivateTmp=true`, `NoNewPrivileges=true`).
- **Daten:** SQLite `/var/lib/apprise-hub/apprise-hub.sqlite3` (Dienste + bis zu
  500 Verlaufs-Einträge). Updates ersetzen nur `/opt/apprise-hub/app`, die Daten
  bleiben.
- **Kein Docker**, kein Build von Apprise selbst – nur `pip install` + Vite-Build.

### Funktionen der Web-UI

- **Übersicht:** Statistiken (aktive Dienste, unterstützte Dienste, Zustellquote),
  Schnell-Senden an alle aktiven Dienste, letzte Sendungen.
- **Dienste:** Apprise-URLs mit Name und Tags anlegen/bearbeiten/löschen,
  Live-Validierung der URL über Apprise, Vorlagen für ntfy, Telegram, Discord,
  Gotify, Slack, E-Mail, Home Assistant, JSON-Webhook, Test-Button pro Dienst.
- **Senden:** Titel, Text, Typ (`info`/`success`/`warning`/`failure`), Format
  (`text`/`html`/`markdown`), Empfänger: alle aktiven Dienste, nach Tags oder
  bestimmte Dienste; Ergebnis pro Dienst inkl. Fehlermeldung/Protokoll.
- **Verlauf:** letzte Sendungen inkl. Detail pro Dienst.
- **Katalog:** durchsuchbare Liste aller von Apprise unterstützten Dienste mit
  URL-Vorlagen und Doku-Link (live aus `Apprise().details()`).
- **Export/Import:** Apprise-Textformat (`tags=url` bzw. nur `url`), kopieren,
  herunterladen, einfügen und importieren.

### REST-API (Auszug)

| Methode | Pfad | Zweck |
|---|---|---|
| `GET` | `/health` | Healthcheck (`200`, Versionen) |
| `GET` | `/api/status` | Apprise-Version, Python, Anzahl Dienste/Historie |
| `GET`/`POST` | `/api/services` | Dienste auflisten / anlegen |
| `PUT`/`DELETE` | `/api/services/{id}` | Dienst ändern / löschen |
| `POST` | `/api/services/validate` | Apprise-URL prüfen (ohne Speichern) |
| `POST` | `/api/services/{id}/test` | Testnachricht an einen Dienst |
| `POST` | `/api/notify` | `{title, body, notify_type, body_format, tags[], service_ids[]}` |
| `GET`/`DELETE` | `/api/history` | Verlauf lesen / leeren |
| `GET` | `/api/services/templates` | Dienst-Katalog (optional `?q=`) |
| `GET` | `/api/export` · `POST` `/api/import` | Apprise-Textformat |

Beispiel:

```bash
curl -X POST http://10.120.1.210:8789/api/notify \
  -H 'Content-Type: application/json' \
  -d '{"title":"Backup","body":"Nachtbackup fertig","notify_type":"success","tags":["ops"]}'
```

CLI im Container:

```bash
pct exec 210 -- apprise -t "Hinweis" -b "Text" ntfy://ntfy.sh/mein-thema
```

## Ressourcen-Tabelle

| Lastprofil | vCPU | RAM | Disk |
|---|---|---|---|
| leicht (Apprise + UI, wenige Dienste) | 1 | 512–1024 MB | 4 GB |
| **Default dieses Installers** | **2** | **1024 MB** | **4 GB** |
| Build-/datenintensiv (viele parallele Ziele) | 2–4 | 2048 MB+ | 8 GB+ |

Der Default ist auf den einmaligen `npm`/Vite-Build und flüssige Bedienung
ausgelegt; im Leerlauf liegt der RAM-Bedarf bei ca. 60–100 MB.

## Nach dem Paste: Schritt für Schritt

1. Das Script prüft Umgebung/Argumente, wählt Storage (Thin-Pool bevorzugt) und
   Template (vorhandenes Debian-12/13-Template in `local`, sonst Download).
2. `pct create` legt den unprivilegierten CT an (`nesting=1,keyctl=1`,
   `onboot=1`, `start=1`), wartet auf Start und IPv4, prüft DNS (bei Störung
   Fallback-Nameserver + dhclient-Hook).
3. Im CT: Pakete installieren, Repo-Tarball laden, Python-venv + Abhängigkeiten,
   Frontend bauen, Dienstuser/Env/Unit einrichten, `apprise-hub` aktivieren.
4. Verifikation: `systemctl is-active`, `static/index.html`, HTTP 200 auf
   `/health` im CT **und** vom Proxmox-Host über die CT-IP.
5. Zusammenfassung mit URL `http://<CT-IP>:8789`, Root-Passwort (einmalig
   angezeigt), Ressourcen, Update/Status/Deinstall-Befehlen.

## Update / Status / Deinstall

```bash
# Update (neuester Stand aus main, Daten unter /var/lib/apprise-hub bleiben)
bash -c "$(wget -qLO - https://raw.githubusercontent.com/HatchetMan111/AppRiseNotificationServer/main/install/apprise-hub.sh)" --update

# Status (CT, Service, Apprise-Version, Web-UI)
bash -c "$(wget -qLO - https://raw.githubusercontent.com/HatchetMan111/AppRiseNotificationServer/main/install/apprise-hub.sh)" --status

# Deinstall (stoppt + löscht CT inkl. Daten)
bash -c "$(wget -qLO - https://raw.githubusercontent.com/HatchetMan111/AppRiseNotificationServer/main/install/apprise-hub.sh)" --uninstall

# Manuell
pct stop 210 && pct destroy 210 --purge
```

## Bekannte Stolpersteine auf LXC

| Thema | Hinweis |
|---|---|
| DNS im CT | DHCP-DNS war in Tests unzuverlässig; der Installer prüft 3×, schreibt bei Bedarf Fallback-Nameserver und schützt `/etc/resolv.conf` per dhclient-Hook. |
| Node.js für den Build | Debian 12/13 bringt Node ≥ 18 mit; ist das Debian-Node zu alt, installiert das Setup automatisch Node.js 22 von NodeSource. Kein Node im Dienstbetrieb nötig (nur statischer Build). |
| Port < 1024 | Abgelehnt: der Dienst läuft als User `apprise`, daher Port ≥ 1024 (Default 8789). |
| Apprise-URLs enthalten Secrets | Webhook-URLs/Bot-Tokens stecken in der Apprise-URL. Die UI maskiert sie standardmäßig; der Dienst hat **kein Login** – nur im LAN betreiben (keine Portfreigabe ins Internet). |
| Kein Login | Bewusst wie bei den anderen lokalen Tools: im LAN erreichbar. Bei Bedarf Reverse-Proxy mit Auth davor oder PVE-Firewall-Regel. |
| `--version` | Pinnt die Apprise-Bibliothek in der venv (`pip install apprise==TAG`). Ohne Angabe wird die aktuelle Version von PyPI installiert; die installierte Version wird aus `apprise.__version__` gelesen. |
| Privileged | Nicht nötig; Standard ist unprivileged. `--privileged` nur bewusst einsetzen. |
| Apprise API | Wer die fertige REST-API von `caronc/apprise-api` (inkl. Reminders/Mobile-App) sucht, kann das Community-Script `apprise-api.sh` nutzen – dieses Repo ist die eigenständige UI+API auf Basis von `caronc/apprise`. |

## Sicherheitshinweis

Vor dem Anlegen/Ändern von CTs/VMs auf dem Proxmox-Host ein **Backup bzw.
Snapshot** der laufenden Container und der PVE-Konfiguration machen. Das Script
löscht nur mit `--force` bzw. `--uninstall` (mit Bestätigung oder `--yes`).
Root-Passwörter werden nur einmal in der Zusammenfassung ausgegeben – danach
ändern. Webhook-URLs und Tokens nicht in Screenshots/Logs teilen.

## Entwicklung & Tests

```bash
# Installer-Syntax + Lint
bash -n install/apprise-hub.sh
shellcheck -S warning install/apprise-hub.sh

# Mock-Harness (gemockte Proxmox-Umgebung, unshare -rm, ohne echten PVE-Host)
bash test/mock-harness.sh
```

Frontend/Backend lokal:

```bash
cd app/frontend
npm ci
npm run dev          # Vite auf 5173, proxied /api + /health auf 127.0.0.1:8789

# Backend (benötigt fastapi, uvicorn, apprise – siehe app/backend/requirements.txt)
APPRISE_HUB_DATA=/tmp/apprise-hub-data python3 -m uvicorn main:app --host 0.0.0.0 --port 8789
```

## Lizenz

MIT (siehe [LICENSE](LICENSE)). Apprise selbst steht unter BSD-2-Clause und
wird zur Laufzeit aus PyPI installiert.
