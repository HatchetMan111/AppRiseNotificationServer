import { useCallback, useEffect, useMemo, useState } from 'react'

// ── API-Helfer ──────────────────────────────────────────────────────────────
async function api(path, options = {}) {
  const { headers, ...rest } = options
  const res = await fetch(path, {
    ...rest,
    headers: {
      ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
      ...(headers || {}),
    },
  })
  if (res.status === 204) return null
  const ctype = res.headers.get('content-type') || ''
  const data = ctype.includes('application/json')
    ? await res.json().catch(() => null)
    : await res.text()
  if (!res.ok) {
    let message = ''
    if (data && typeof data === 'object') {
      if (Array.isArray(data.detail)) message = data.detail.map((d) => d.msg).join('; ')
      else message = data.detail || data.error || ''
    } else if (typeof data === 'string') {
      message = data
    }
    throw new Error(message || `HTTP ${res.status}`)
  }
  return data
}

// ── Metadaten ───────────────────────────────────────────────────────────────
const TYPE_META = {
  info: { label: 'Info', icon: 'ℹ️' },
  success: { label: 'Erfolg', icon: '✅' },
  warning: { label: 'Warnung', icon: '⚠️' },
  failure: { label: 'Fehler', icon: '⛔' },
}

const FORMAT_LABELS = { text: 'Text', html: 'HTML', markdown: 'Markdown' }

const EXAMPLES = [
  { name: 'ntfy', url: 'ntfy://ntfy.sh/mein-thema' },
  { name: 'Telegram', url: 'tgram://123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/123456789' },
  { name: 'Discord', url: 'discord://123456789012345678/abcdefghijklmnopqrstuvwxyz123456' },
  { name: 'Gotify', url: 'gotify://gotify.example.com/AaBbCcDdEeFf' },
  { name: 'Slack', url: 'slack://TokenA/TokenB/TokenC/#alerts' },
  { name: 'E-Mail', url: 'mailto://user:pass@example.com?to=empfaenger@example.com' },
  { name: 'Home Assistant', url: 'hassio://homeassistant.local:8123/long-lived-token' },
  { name: 'JSON-Webhook', url: 'json://webhook.example.com/hook' },
]

const TABS = [
  { id: 'overview', label: 'Übersicht', icon: 'overview' },
  { id: 'services', label: 'Dienste', icon: 'services' },
  { id: 'send', label: 'Senden', icon: 'send' },
  { id: 'history', label: 'Verlauf', icon: 'history' },
  { id: 'catalog', label: 'Katalog', icon: 'catalog' },
  { id: 'export', label: 'Export', icon: 'export' },
]

// ── Icons (inline SVG, keine externe Bibliothek) ────────────────────────────
function Icon({ name, size = 18 }) {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  }
  switch (name) {
    case 'overview':
      return <svg {...common}><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></svg>
    case 'services':
    case 'list':
      return <svg {...common}><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="3.5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="3.5" cy="18" r="1" fill="currentColor" stroke="none" /></svg>
    case 'send':
      return <svg {...common}><path d="M22 2 11 13" /><path d="M22 2 15 22l-4-9-9-4 20-7z" /></svg>
    case 'history':
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    case 'catalog':
      return <svg {...common}><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" /></svg>
    case 'export':
      return <svg {...common}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
    case 'bell':
      return <svg {...common}><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 21a2 2 0 0 1-3.4 0" /></svg>
    case 'plus':
      return <svg {...common}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
    case 'trash':
      return <svg {...common}><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6M14 11v6" /><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" /></svg>
    case 'edit':
      return <svg {...common}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z" /></svg>
    case 'eye':
      return <svg {...common}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>
    case 'eye-off':
      return <svg {...common}><path d="M17.9 17.9A10.9 10.9 0 0 1 12 20c-7 0-11-8-11-8a20.3 20.3 0 0 1 5.1-6.1M9.9 4.2A10.8 10.8 0 0 1 12 4c7 0 11 8 11 8a20.4 20.4 0 0 1-3.2 4.3" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
    case 'play':
      return <svg {...common}><polygon points="6 4 20 12 6 20 6 4" /></svg>
    case 'search':
      return <svg {...common}><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.6" y2="16.6" /></svg>
    case 'check':
      return <svg {...common}><polyline points="20 6 9 17 4 12" /></svg>
    case 'x':
      return <svg {...common}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
    case 'external':
      return <svg {...common}><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /><polyline points="15 3 21 3 21 9" /><line x1="10" y1="14" x2="21" y2="3" /></svg>
    case 'copy':
      return <svg {...common}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
    case 'refresh':
      return <svg {...common}><polyline points="23 4 23 10 17 10" /><path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10" /></svg>
    case 'upload':
      return <svg {...common}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>
    case 'tag':
      return <svg {...common}><path d="M20.6 13.4 12 22 2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z" /><circle cx="7" cy="7" r="1.4" fill="currentColor" stroke="none" /></svg>
    default:
      return <svg {...common}><circle cx="12" cy="12" r="9" /></svg>
  }
}

// ── Kleine Bausteine ────────────────────────────────────────────────────────
function Pill({ tone = 'neutral', children }) {
  return <span className={`pill pill-${tone}`}>{children}</span>
}

function Toast({ toast, onClose }) {
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(onClose, 4500)
    return () => clearTimeout(timer)
  }, [toast, onClose])
  if (!toast) return null
  return (
    <div className={`toast toast-${toast.kind || 'ok'}`} role="status">
      <span>{toast.text}</span>
      <button type="button" className="toast-close" onClick={onClose} aria-label="Schließen">
        <Icon name="x" size={15} />
      </button>
    </div>
  )
}

function formatTime(iso) {
  if (!iso) return '–'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function ResultsList({ entry }) {
  if (!entry) return null
  return (
    <div className="results">
      <div className="results-head">
        <Pill tone={entry.success === entry.total && entry.total > 0 ? 'success' : entry.success > 0 ? 'warning' : 'failure'}>
          {entry.success}/{entry.total} erfolgreich
        </Pill>
        {entry.source && <span className="muted small">Quelle: {entry.source === 'test' ? 'Test' : entry.source === 'web' ? 'Web-UI' : entry.source}</span>}
      </div>
      <ul className="result-list">
        {entry.results.map((r) => (
          <li key={`${entry.id}-${r.service_id}`} className={`result-item result-${r.status}`}>
            <div className="result-row">
              <span className={`status-dot status-${r.status}`} />
              <strong>{r.name}</strong>
              <span className="muted small">{r.service_type}</span>
              <span className="result-timing">{r.elapsed != null ? `${Number(r.elapsed).toFixed(2)} s` : ''}</span>
              <Pill tone={r.status === 'success' ? 'success' : 'failure'}>
                {r.status === 'success' ? 'Zugestellt' : 'Fehlgeschlagen'}
              </Pill>
            </div>
            {r.error && <div className="result-error">{r.error}</div>}
            {r.logs && r.logs.length > 0 && (
              <details className="result-logs">
                <summary>Protokoll ({r.logs.length})</summary>
                <pre>{r.logs.join('\n')}</pre>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

// ── Dienst-Formular ─────────────────────────────────────────────────────────
function ServiceForm({ editing, onSaved, onCancel, notify }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [tags, setTags] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [check, setCheck] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (editing) {
      setName(editing.name || '')
      setUrl(editing.url || '')
      setTags((editing.tags || []).join(', '))
      setEnabled(editing.enabled)
    } else {
      setName('')
      setUrl('')
      setTags('')
      setEnabled(true)
    }
    setError('')
    setCheck(null)
  }, [editing])

  useEffect(() => {
    const value = url.trim()
    if (value.length < 5 || !value.includes('://')) {
      setCheck(null)
      return undefined
    }
    let cancelled = false
    setCheck({ state: 'checking' })
    const timer = setTimeout(async () => {
      try {
        const r = await api('/api/services/validate', {
          method: 'POST',
          body: JSON.stringify({ url: value }),
        })
        if (cancelled) return
        setCheck(r.valid ? { state: 'ok', label: r.service_type } : { state: 'error', message: r.error })
      } catch {
        if (!cancelled) setCheck(null)
      }
    }, 450)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [url])

  function applyExample(example) {
    setUrl(example.url)
    if (!name.trim()) setName(example.name)
    setError('')
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (!url.trim()) {
      setError('Bitte eine Apprise-URL eingeben.')
      return
    }
    const payload = {
      name: name.trim(),
      url: url.trim(),
      tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
      enabled,
    }
    setSaving(true)
    try {
      if (editing) {
        await api(`/api/services/${editing.id}`, { method: 'PUT', body: JSON.stringify(payload) })
        notify('Dienst aktualisiert.')
      } else {
        await api('/api/services', { method: 'POST', body: JSON.stringify(payload) })
        notify('Dienst gespeichert.')
        setName('')
        setUrl('')
        setTags('')
        setEnabled(true)
        setCheck(null)
      }
      onSaved()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="card form-card" onSubmit={submit}>
      <div className="card-head">
        <div>
          <h2>{editing ? 'Dienst bearbeiten' : 'Dienst hinzufügen'}</h2>
          <p className="muted small">Eine Apprise-URL beschreibt den Zieldienst inklusive Zugangsdaten.</p>
        </div>
        {editing && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
            Abbrechen
          </button>
        )}
      </div>

      <label className="field">
        <span>Name <em>(optional)</em></span>
        <input
          type="text"
          value={name}
          maxLength={100}
          placeholder="z. B. Handy-Alarm, Team-Chat, Haustür"
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <label className="field">
        <span>Apprise-URL</span>
        <input
          type="text"
          value={url}
          maxLength={2048}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="ntfy://ntfy.sh/mein-thema"
          onChange={(e) => setUrl(e.target.value)}
          className={check?.state === 'error' ? 'input-error' : ''}
        />
        {check?.state === 'checking' && <span className="field-hint muted">Prüfe URL …</span>}
        {check?.state === 'ok' && (
          <span className="field-hint ok">
            <Icon name="check" size={14} /> Gültige Apprise-URL – erkannt als <strong>{check.label}</strong>
          </span>
        )}
        {check?.state === 'error' && <span className="field-hint err">{check.message}</span>}
      </label>

      <div className="examples">
        <span className="muted small">Vorlagen:</span>
        <div className="chip-row">
          {EXAMPLES.map((ex) => (
            <button key={ex.name} type="button" className="chip chip-button" onClick={() => applyExample(ex)} title={ex.url}>
              {ex.name}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Tags <em>(kommagetrennt, optional)</em></span>
        <input
          type="text"
          value={tags}
          placeholder="z. B. handy, crit, familie"
          onChange={(e) => setTags(e.target.value)}
        />
        <span className="field-hint muted">Mit Tags lässt sich eine Nachricht gezielt an eine Gruppe senden.</span>
      </label>

      <label className="checkbox-line">
        <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
        <span>Dienst aktiv (nimmt an Benachrichtigungen teil)</span>
      </label>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={saving}>
          {saving ? 'Speichere …' : editing ? 'Änderungen speichern' : 'Dienst speichern'}
        </button>
      </div>
    </form>
  )
}

// ── Dienst-Karte ────────────────────────────────────────────────────────────
function ServiceCard({ service, onEdit, onChanged, notify }) {
  const [showUrl, setShowUrl] = useState(false)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [busy, setBusy] = useState(false)

  async function toggleEnabled() {
    setBusy(true)
    try {
      await api(`/api/services/${service.id}`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: !service.enabled }),
      })
      notify(service.enabled ? 'Dienst deaktiviert.' : 'Dienst aktiviert.')
      onChanged()
    } catch (err) {
      notify(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  async function runTest() {
    setTesting(true)
    setTestResult(null)
    try {
      const r = await api(`/api/services/${service.id}/test`, { method: 'POST', body: '{}' })
      setTestResult(r.result)
      notify(
        r.result.status === 'success' ? `Test an „${service.name}“ erfolgreich.` : `Test an „${service.name}“ fehlgeschlagen.`,
        r.result.status === 'success' ? 'ok' : 'warn',
      )
      onChanged()
    } catch (err) {
      setTestResult({ status: 'failure', error: err.message })
    } finally {
      setTesting(false)
    }
  }

  async function remove() {
    if (!window.confirm(`Dienst „${service.name}“ wirklich löschen?`)) return
    setBusy(true)
    try {
      await api(`/api/services/${service.id}`, { method: 'DELETE' })
      notify('Dienst gelöscht.')
      onChanged()
    } catch (err) {
      notify(err.message, 'err')
      setBusy(false)
    }
  }

  return (
    <article className={`service-card ${service.enabled ? '' : 'service-disabled'}`}>
      <div className="service-top">
        <div className="service-identity">
          <span className="service-badge">{service.service_type || service.scheme.toUpperCase()}</span>
          <div>
            <h3>{service.name}</h3>
            <div className="chip-row tight">
              {service.tags.length > 0
                ? service.tags.map((t) => <span key={t} className="chip chip-tag">{t}</span>)
                : <span className="muted small">ohne Tags</span>}
            </div>
          </div>
        </div>
        <label className="switch" title={service.enabled ? 'Aktiv' : 'Deaktiviert'}>
          <input type="checkbox" checked={service.enabled} disabled={busy} onChange={toggleEnabled} />
          <span className="switch-track"><span className="switch-thumb" /></span>
        </label>
      </div>

      <div className="url-line">
        <code>{showUrl ? service.url : service.url_masked}</code>
        <button
          type="button"
          className="icon-btn"
          onClick={() => setShowUrl((v) => !v)}
          aria-label={showUrl ? 'URL verbergen' : 'URL anzeigen'}
          title={showUrl ? 'URL verbergen' : 'URL anzeigen'}
        >
          <Icon name={showUrl ? 'eye-off' : 'eye'} size={16} />
        </button>
      </div>

      <div className="service-actions">
        <button type="button" className="btn btn-soft btn-sm" onClick={runTest} disabled={testing || busy}>
          <Icon name="play" size={14} /> {testing ? 'Teste …' : 'Testen'}
        </button>
        <button type="button" className="btn btn-soft btn-sm" onClick={() => onEdit(service)} disabled={busy}>
          <Icon name="edit" size={14} /> Bearbeiten
        </button>
        <button type="button" className="btn btn-danger-soft btn-sm" onClick={remove} disabled={busy}>
          <Icon name="trash" size={14} /> Löschen
        </button>
      </div>

      {testResult && (
        <div className={`test-result ${testResult.status === 'success' ? 'is-ok' : 'is-err'}`}>
          <span>
            {testResult.status === 'success'
              ? `✓ Test zugestellt (${Number(testResult.elapsed || 0).toFixed(2)} s)`
              : `✗ Test fehlgeschlagen: ${testResult.error || 'Unbekannter Fehler'}`}
          </span>
          <button type="button" className="icon-btn" onClick={() => setTestResult(null)} aria-label="Meldung schließen">
            <Icon name="x" size={13} />
          </button>
        </div>
      )}
    </article>
  )
}

// ── Senden-Formular ─────────────────────────────────────────────────────────
function SendForm({ services, compact = false, onSent, notify }) {
  const enabled = useMemo(() => services.filter((s) => s.enabled), [services])
  const allTags = useMemo(
    () => Array.from(new Set(enabled.flatMap((s) => s.tags))).sort(),
    [enabled],
  )
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [type, setType] = useState('info')
  const [format, setFormat] = useState('text')
  const [mode, setMode] = useState('all')
  const [selTags, setSelTags] = useState([])
  const [selIds, setSelIds] = useState([])
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  function toggleTag(tag) {
    setSelTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]))
  }
  function toggleService(id) {
    setSelIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (!body.trim()) {
      setError('Bitte einen Nachrichtentext eingeben.')
      return
    }
    if (enabled.length === 0) {
      setError('Keine aktiven Dienste vorhanden – bitte zuerst einen Dienst anlegen und aktivieren.')
      return
    }
    const payload = { title: title.trim(), body, notify_type: type, body_format: format }
    if (!compact) {
      if (mode === 'tags') {
        if (selTags.length === 0) {
          setError('Bitte mindestens einen Tag auswählen.')
          return
        }
        payload.tags = selTags
      } else if (mode === 'services') {
        if (selIds.length === 0) {
          setError('Bitte mindestens einen Dienst auswählen.')
          return
        }
        payload.service_ids = selIds
      }
    }
    setSending(true)
    try {
      const entry = await api('/api/notify', { method: 'POST', body: JSON.stringify(payload) })
      setResult(entry)
      const allOk = entry.total > 0 && entry.success === entry.total
      notify(
        allOk
          ? `Nachricht an ${entry.success} von ${entry.total} Diensten zugestellt.`
          : `Nachricht gesendet: ${entry.success} von ${entry.total} Diensten erfolgreich.`,
        allOk ? 'ok' : 'warn',
      )
      if (allOk) setBody('')
      onSent?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <form className={`card send-card ${compact ? 'send-compact' : ''}`} onSubmit={submit}>
      {!compact && (
        <div className="card-head">
          <div>
            <h2>Benachrichtigung senden</h2>
            <p className="muted small">Eine Nachricht an alle oder gezielt an Dienste mit bestimmten Tags.</p>
          </div>
        </div>
      )}

      <label className="field">
        <span>Titel <em>(optional)</em></span>
        <input
          type="text"
          value={title}
          maxLength={200}
          placeholder="z. B. Backuptask abgeschlossen"
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>

      <label className="field">
        <span>Nachricht</span>
        <textarea
          value={body}
          rows={compact ? 3 : 5}
          maxLength={10000}
          placeholder="Dein Nachrichtentext …"
          onChange={(e) => setBody(e.target.value)}
        />
      </label>

      <div className="send-options">
        <div className="field">
          <span>Typ</span>
          <div className="pill-group">
            {Object.entries(TYPE_META).map(([key, meta]) => (
              <button
                key={key}
                type="button"
                className={`type-pill type-${key} ${type === key ? 'active' : ''}`}
                onClick={() => setType(key)}
              >
                <span>{meta.icon}</span> {meta.label}
              </button>
            ))}
          </div>
        </div>

        {!compact && (
          <label className="field field-narrow">
            <span>Format</span>
            <select value={format} onChange={(e) => setFormat(e.target.value)}>
              {Object.entries(FORMAT_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {!compact && (
        <div className="targeting">
          <span className="field-label">Empfänger</span>
          <div className="pill-group">
            <button type="button" className={`mode-btn ${mode === 'all' ? 'active' : ''}`} onClick={() => setMode('all')}>
              Alle aktiven Dienste ({enabled.length})
            </button>
            <button type="button" className={`mode-btn ${mode === 'tags' ? 'active' : ''}`} onClick={() => setMode('tags')}>
              Nach Tags
            </button>
            <button type="button" className={`mode-btn ${mode === 'services' ? 'active' : ''}`} onClick={() => setMode('services')}>
              Bestimmte Dienste
            </button>
          </div>

          {mode === 'tags' && (
            <div className="target-panel">
              {allTags.length === 0 ? (
                <span className="muted small">Keine Tags vergeben – weise Diensten Tags zu, um hier zu filtern.</span>
              ) : (
                <div className="chip-row">
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`chip chip-button ${selTags.includes(tag) ? 'chip-selected' : ''}`}
                      onClick={() => toggleTag(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              )}
              <span className="muted small">Ein Dienst wird benachrichtigt, wenn er mindestens einen der gewählten Tags hat.</span>
            </div>
          )}

          {mode === 'services' && (
            <div className="target-panel">
              {enabled.length === 0 ? (
                <span className="muted small">Keine aktiven Dienste vorhanden.</span>
              ) : (
                <div className="service-checklist">
                  {enabled.map((s) => (
                    <label key={s.id} className="check-item">
                      <input
                        type="checkbox"
                        checked={selIds.includes(s.id)}
                        onChange={() => toggleService(s.id)}
                      />
                      <span>
                        {s.name} <em className="muted small">({s.service_type})</em>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={sending}>
          <Icon name="send" size={16} />
          {sending ? 'Sende …' : compact ? 'An alle aktiven Dienste senden' : 'Benachrichtigung senden'}
        </button>
      </div>

      {result && <ResultsList entry={result} />}
    </form>
  )
}

// ── Verlauf ─────────────────────────────────────────────────────────────────
function HistoryList({ entries }) {
  const [open, setOpen] = useState(() => new Set())
  function toggle(id) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  if (entries.length === 0) {
    return (
      <div className="empty-state">
        <Icon name="history" size={28} />
        <p>Noch keine Nachrichten gesendet.</p>
        <span className="muted small">Sobald du eine Nachricht oder einen Test sendest, erscheint sie hier.</span>
      </div>
    )
  }
  return (
    <ul className="history-list">
      {entries.map((entry) => {
        const meta = TYPE_META[entry.notify_type] || TYPE_META.info
        const isOpen = open.has(entry.id)
        const ok = entry.total > 0 && entry.success === entry.total
        return (
          <li key={entry.id} className="history-item">
            <button type="button" className="history-summary" onClick={() => toggle(entry.id)} aria-expanded={isOpen}>
              <span className={`type-badge type-${entry.notify_type}`} title={meta.label}>{meta.icon}</span>
              <span className="history-main">
                <strong>{entry.title || <em className="muted">(ohne Titel)</em>}</strong>
                <span className="history-body">{entry.body}</span>
              </span>
              <span className="history-meta">
                <Pill tone={ok ? 'success' : entry.success > 0 ? 'warning' : 'failure'}>
                  {entry.success}/{entry.total}
                </Pill>
                <span className="muted small">{formatTime(entry.ts)}</span>
              </span>
            </button>
            {isOpen && (
              <div className="history-detail">
                <div className="history-full">
                  <div className="muted small">
                    {meta.label} · Format: {FORMAT_LABELS[entry.body_format] || entry.body_format}
                    {entry.tags?.length > 0 && ` · Tags: ${entry.tags.join(', ')}`}
                  </div>
                  <pre className="body-preview">{entry.body}</pre>
                </div>
                <ResultsList entry={entry} />
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// ── Katalog ─────────────────────────────────────────────────────────────────
function CatalogTab({ notify }) {
  const [items, setItems] = useState(null)
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    api('/api/services/templates')
      .then((data) => {
        if (!cancelled) setItems(data)
      })
      .catch((err) => {
        if (!cancelled) setError(err.message)
        notify(err.message, 'err')
      })
    return () => {
      cancelled = true
    }
  }, [notify])

  const filtered = useMemo(() => {
    if (!items) return []
    const needle = query.trim().toLowerCase()
    if (!needle) return items
    return items.filter(
      (s) =>
        s.name.toLowerCase().includes(needle) ||
        s.templates.some((t) => t.toLowerCase().includes(needle)) ||
        (s.category || '').toLowerCase().includes(needle),
    )
  }, [items, query])

  return (
    <div className="stack">
      <div className="card catalog-toolbar">
        <div>
          <h2>Unterstützte Dienste</h2>
          <p className="muted small">
            Apprise spricht über 190 Dienste mit einer einheitlichen URL-Syntax. Die Platzhalter in den
            Vorlagen werden durch deine Werte ersetzt (z. B. <code>{'{schema}'}://{'{host}'}/{'{token}'}</code>).
          </p>
        </div>
        <div className="search-box">
          <Icon name="search" size={16} />
          <input
            type="search"
            placeholder="Dienst suchen …"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Dienst suchen"
          />
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {items === null ? (
        <div className="empty-state"><p>Lade Katalog …</p></div>
      ) : (
        <>
          <p className="muted small catalog-count">{filtered.length} von {items.length} Diensten</p>
          <div className="catalog-grid">
            {filtered.map((item) => (
              <article key={item.name} className="catalog-card">
                <div className="catalog-top">
                  <h3>{item.name}</h3>
                  {item.setup_url && (
                    <a href={item.setup_url} target="_blank" rel="noreferrer" className="icon-link" title="Apprise-Dokumentation öffnen">
                      <Icon name="external" size={15} />
                    </a>
                  )}
                </div>
                {item.templates.length > 0 ? (
                  <ul className="template-list">
                    {item.templates.map((t) => <li key={t}><code>{t}</code></li>)}
                  </ul>
                ) : (
                  <span className="muted small">Keine Vorlage verfügbar – siehe Dokumentation.</span>
                )}
                {item.category && <span className="muted small category-tag">{item.category}</span>}
              </article>
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="empty-state">
              <Icon name="search" size={26} />
              <p>Kein Dienst zu „{query}“ gefunden.</p>
            </div>
          )}
        </>
      )}
    </div>
  )
}

// ── Export / Import ─────────────────────────────────────────────────────────
function ExportTab({ onChanged, notify }) {
  const [exportText, setExportText] = useState('')
  const [importText, setImportText] = useState('')
  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState(null)
  const [error, setError] = useState('')

  const loadExport = useCallback(() => {
    api('/api/export')
      .then((text) => setExportText(text))
      .catch((err) => notify(err.message, 'err'))
  }, [notify])

  useEffect(() => {
    loadExport()
  }, [loadExport])

  async function copyExport() {
    try {
      await navigator.clipboard.writeText(exportText)
      notify('Konfiguration in die Zwischenablage kopiert.')
    } catch {
      notify('Kopieren nicht möglich – bitte manuell markieren.', 'warn')
    }
  }

  function downloadExport() {
    const blob = new Blob([exportText], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'apprise-hub-export.conf'
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  async function runImport() {
    setError('')
    setImportResult(null)
    if (!importText.trim()) {
      setError('Bitte Apprise-Konfiguration (Textformat) einfügen.')
      return
    }
    setImporting(true)
    try {
      const result = await api('/api/import', {
        method: 'POST',
        body: JSON.stringify({ content: importText }),
      })
      setImportResult(result)
      notify(`${result.imported} Dienste importiert, ${result.skipped} übersprungen.`, result.imported > 0 ? 'ok' : 'warn')
      setImportText('')
      loadExport()
      onChanged?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className="stack two-col">
      <section className="card">
        <div className="card-head">
          <div>
            <h2>Konfiguration exportieren</h2>
            <p className="muted small">
              Apprise-Textformat (<code>tags=url</code>) – direkt mit der <code>apprise</code>-CLI nutzbar:
              <code> apprise -c datei.conf -t "Titel" -b "Text"</code>
            </p>
          </div>
        </div>
        <textarea className="code-area" readOnly rows={12} value={exportText} aria-label="Exportierte Konfiguration" />
        <div className="form-actions">
          <button type="button" className="btn btn-soft" onClick={copyExport}>
            <Icon name="copy" size={15} /> Kopieren
          </button>
          <button type="button" className="btn btn-soft" onClick={downloadExport}>
            <Icon name="export" size={15} /> Herunterladen
          </button>
        </div>
        <p className="muted small">Exportiert werden aktive Dienste. Deaktivierte Dienste sind nicht enthalten.</p>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2>Konfiguration importieren</h2>
            <p className="muted small">Zeilen im Apprise-Textformat: <code>tag1,tag2=url</code> oder nur <code>url</code>.</p>
          </div>
        </div>
        <textarea
          className="code-area"
          rows={12}
          placeholder={'# Kommentar\nalerts,ops=ntfy://ntfy.sh/mein-thema\ntgram://BOT_TOKEN/CHAT_ID'}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          aria-label="Konfiguration zum Importieren"
        />
        {error && <div className="alert alert-error">{error}</div>}
        {importResult && (
          <div className="alert alert-ok">
            {importResult.imported} von {importResult.total_lines} Zeilen importiert, {importResult.skipped} übersprungen
            {importResult.errors.length > 0 && (
              <ul className="import-errors">
                {importResult.errors.map((msg, idx) => <li key={idx}>{msg}</li>)}
              </ul>
            )}
          </div>
        )}
        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={runImport} disabled={importing}>
            <Icon name="upload" size={15} /> {importing ? 'Importiere …' : 'Importieren'}
          </button>
        </div>
      </section>
    </div>
  )
}

// ── Haupt-App ───────────────────────────────────────────────────────────────
export default function App() {
  const [tab, setTab] = useState('overview')
  const [status, setStatus] = useState(null)
  const [services, setServices] = useState([])
  const [history, setHistory] = useState([])
  const [editing, setEditing] = useState(null)
  const [toast, setToast] = useState(null)
  const [fatal, setFatal] = useState('')
  const [booting, setBooting] = useState(true)

  const notify = useCallback((text, kind = 'ok') => {
    setToast({ text, kind, id: Date.now() })
  }, [])

  const refresh = useCallback(async () => {
    const [st, sv, hi] = await Promise.all([
      api('/api/status'),
      api('/api/services'),
      api('/api/history?limit=50'),
    ])
    setStatus(st)
    setServices(sv)
    setHistory(hi)
  }, [])

  useEffect(() => {
    refresh()
      .catch((err) => setFatal(err.message))
      .finally(() => setBooting(false))
  }, [refresh])

  const handleServicesChanged = useCallback(async () => {
    try {
      await refresh()
    } catch (err) {
      notify(err.message, 'err')
    }
  }, [refresh, notify])

  const historyStats = useMemo(() => {
    const totals = history.reduce(
      (acc, h) => ({ ok: acc.ok + (h.success || 0), total: acc.total + (h.total || 0) }),
      { ok: 0, total: 0 },
    )
    return {
      rate: totals.total > 0 ? `${Math.round((100 * totals.ok) / totals.total)} %` : '–',
      ok: totals.ok,
      total: totals.total,
    }
  }, [history])

  const enabledCount = services.filter((s) => s.enabled).length

  if (booting) {
    return (
      <div className="boot-screen">
        <div className="boot-logo"><Icon name="bell" size={30} /></div>
        <p>Apprise Hub wird geladen …</p>
      </div>
    )
  }

  if (fatal) {
    return (
      <div className="boot-screen">
        <div className="boot-logo error"><Icon name="bell" size={30} /></div>
        <p><strong>Backend nicht erreichbar</strong></p>
        <p className="muted small">{fatal}</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>Erneut versuchen</button>
      </div>
    )
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark"><Icon name="bell" size={21} /></span>
            <div className="brand-text">
              <strong>Apprise Hub</strong>
              <span className="muted small">Benachrichtigungen · lokal &amp; direkt</span>
            </div>
          </div>
          <nav className="nav" aria-label="Bereiche">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-btn ${tab === item.id ? 'active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <Icon name={item.icon} size={16} />
                <span>{item.label}</span>
                {item.id === 'services' && services.length > 0 && <span className="nav-count">{services.length}</span>}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="content">
        {tab === 'overview' && (
          <div className="stack">
            <section className="hero">
              <div className="hero-copy">
                <span className="hero-eyebrow">Selfhosted Notification Gateway</span>
                <h1>Ein Endpunkt für alle Benachrichtigungen.</h1>
                <p>
                  Dienste einmal hinterlegen, dann per Web-UI, REST-API oder <code>apprise</code>-CLI an
                  Telegram, ntfy, Discord, E-Mail, Home Assistant und viele weitere Ziele senden – ohne Cloud
                  dazwischen.
                </p>
                <div className="hero-actions">
                  <button type="button" className="btn btn-light" onClick={() => setTab('send')}>
                    <Icon name="send" size={16} /> Nachricht senden
                  </button>
                  <button type="button" className="btn btn-ghost-light" onClick={() => { setEditing(null); setTab('services') }}>
                    <Icon name="plus" size={16} /> Dienst hinzufügen
                  </button>
                </div>
              </div>
              <div className="hero-stats">
                <div className="hero-stat">
                  <strong>{status?.supported_services ?? '–'}</strong>
                  <span>unterstützte Dienste</span>
                </div>
                <div className="hero-stat">
                  <strong>{enabledCount}</strong>
                  <span>aktive Dienste</span>
                </div>
                <div className="hero-stat">
                  <strong>{historyStats.rate}</strong>
                  <span>Zustellquote</span>
                </div>
              </div>
            </section>

            <div className="stat-grid">
              <div className="stat-card">
                <span className="stat-icon"><Icon name="services" size={18} /></span>
                <div>
                  <span className="stat-label">Dienste</span>
                  <strong>{enabledCount} <span className="muted small">/ {services.length} aktiv</span></strong>
                </div>
              </div>
              <div className="stat-card">
                <span className="stat-icon"><Icon name="send" size={18} /></span>
                <div>
                  <span className="stat-label">Zustellungen</span>
                  <strong>{historyStats.total} <span className="muted small">Versuche</span></strong>
                </div>
              </div>
              <div className="stat-card">
                <span className="stat-icon"><Icon name="check" size={18} /></span>
                <div>
                  <span className="stat-label">Erfolgreich</span>
                  <strong>{historyStats.ok}</strong>
                </div>
              </div>
              <div className="stat-card">
                <span className="stat-icon"><Icon name="bell" size={18} /></span>
                <div>
                  <span className="stat-label">Apprise</span>
                  <strong>v{status?.apprise_version || '–'}</strong>
                </div>
              </div>
            </div>

            <div className="overview-grid">
              <section className="card quick-send">
                <div className="card-head">
                  <div>
                    <h2>Schnell senden</h2>
                    <p className="muted small">Geht an alle {enabledCount} aktiven Dienste.</p>
                  </div>
                </div>
                <SendForm services={services} compact onSent={handleServicesChanged} notify={notify} />
              </section>

              <section className="card recent-card">
                <div className="card-head">
                  <div>
                    <h2>Zuletzt gesendet</h2>
                    <p className="muted small">Die letzten Nachrichten aus dem Verlauf.</p>
                  </div>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTab('history')}>Alle anzeigen</button>
                </div>
                <HistoryList entries={history.slice(0, 4)} />
              </section>
            </div>
          </div>
        )}

        {tab === 'services' && (
          <div className="services-layout">
            <ServiceForm
              editing={editing}
              onSaved={() => { setEditing(null); handleServicesChanged() }}
              onCancel={() => setEditing(null)}
              notify={notify}
            />
            <section className="stack">
              <div className="section-head">
                <div>
                  <h2>Gespeicherte Dienste</h2>
                  <p className="muted small">{services.length} Dienste · {enabledCount} aktiv</p>
                </div>
              </div>
              {services.length === 0 ? (
                <div className="empty-state card">
                  <Icon name="services" size={28} />
                  <p>Noch keine Dienste angelegt.</p>
                  <span className="muted small">Wähle links eine Vorlage oder füge deine eigene Apprise-URL hinzu.</span>
                </div>
              ) : (
                <div className="service-list">
                  {services.map((service) => (
                    <ServiceCard
                      key={service.id}
                      service={service}
                      onEdit={(svc) => { setEditing(svc); window.scrollTo({ top: 0, behavior: 'smooth' }) }}
                      onChanged={handleServicesChanged}
                      notify={notify}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'send' && (
          <div className="narrow">
            <SendForm services={services} onSent={handleServicesChanged} notify={notify} />
          </div>
        )}

        {tab === 'history' && (
          <div className="stack">
            <div className="section-head">
              <div>
                <h2>Verlauf</h2>
                <p className="muted small">Die letzten {history.length} Sendungen inklusive Ergebnis pro Dienst.</p>
              </div>
              {history.length > 0 && (
                <button
                  type="button"
                  className="btn btn-danger-soft btn-sm"
                  onClick={async () => {
                    if (!window.confirm('Gesamten Verlauf löschen?')) return
                    try {
                      await api('/api/history', { method: 'DELETE' })
                      await refresh()
                      notify('Verlauf gelöscht.')
                    } catch (err) {
                      notify(err.message, 'err')
                    }
                  }}
                >
                  <Icon name="trash" size={14} /> Verlauf leeren
                </button>
              )}
            </div>
            <div className="card">
              <HistoryList entries={history} />
            </div>
          </div>
        )}

        {tab === 'catalog' && <CatalogTab notify={notify} />}

        {tab === 'export' && <ExportTab onChanged={handleServicesChanged} notify={notify} />}
      </main>

      <footer className="footer">
        <span>
          Apprise Hub v{status?.version || '1.0.0'} · Apprise v{status?.apprise_version || '–'} · Python {status?.python_version || '–'}
        </span>
        <a href="https://appriseit.com/services/" target="_blank" rel="noreferrer">Apprise-Dokumentation <Icon name="external" size={12} /></a>
      </footer>

      <Toast toast={toast} onClose={() => setToast(null)} />
    </div>
  )
}
