// SettingsPanel — consent toggles + DPDP data-subject rights (Download / Delete).
// Embedded in MeRoute (/me). Does NOT need to be behind an auth gate — device-level rights.

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getConsent, setConsent, clearConsent } from '../../lib/consent'
import { useFinderAPI } from '../../hooks/useFinderAPI'
import { AlertTriangle, X , Check } from 'lucide-react'

export function SettingsPanel() {
  const api   = useFinderAPI()
  const saved = getConsent()

  // Live toggle state — initialise from stored consent (or safe defaults if null)
  const [ai,        setAi]        = useState(saved?.ai        ?? true)
  const [location,  setLocation]  = useState(saved?.location  ?? false)
  const [analytics, setAnalytics] = useState(saved?.analytics ?? false)
  const [improveAi, setImproveAi] = useState(saved?.improve_ai ?? false)

  // UI states
  const [exportState, setExportState] = useState('idle')   // idle | loading | done | error
  const [deleteState, setDeleteState] = useState('idle')   // idle | confirm | loading | done | error

  // ── consent toggles ──────────────────────────────────────────────────────────
  function handleToggle(key, value) {
    const next = { ai, location, analytics, improve_ai: improveAi, [key]: value }
    setConsent(next)
    if (key === 'ai')         setAi(value)
    if (key === 'location')   setLocation(value)
    if (key === 'analytics')  setAnalytics(value)
    if (key === 'improve_ai') setImproveAi(value)
  }

  // ── download my data ─────────────────────────────────────────────────────────
  async function handleExport() {
    setExportState('loading')
    try {
      const data = await api.post('/me/export')
      // Trigger a JSON download in-browser
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
      const url  = URL.createObjectURL(blob)
      const a    = document.createElement('a')
      a.href     = url
      a.download = 'restrobomb-my-data.json'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
      setExportState('done')
    } catch {
      setExportState('error')
    }
  }

  // ── delete my data ───────────────────────────────────────────────────────────
  async function handleDelete() {
    if (deleteState === 'idle') {
      setDeleteState('confirm')
      return
    }
    if (deleteState !== 'confirm') return
    setDeleteState('loading')
    try {
      await api.post('/me/delete')
      clearConsent()
      setDeleteState('done')
    } catch {
      setDeleteState('error')
    }
  }

  if (deleteState === 'done') {
    return (
      <div className="surface px-5 py-7 text-center">
        <span className="sticker bg-acid text-canvas inline-flex mb-4" style={{ '--sticker-tilt': '-2deg' }}>
          done
        </span>
        <p className="display text-h2 tight text-cream">your data was deleted.</p>
        <p className="mt-3 text-lead text-cream-muted">
          consent cleared. refresh the page to start fresh.
        </p>
        <button
          onClick={() => window.location.reload()}
          className="mt-6 inline-flex items-center gap-2 min-h-[48px] px-6 rounded-chip bg-canvas-700 hover:bg-canvas-600 border border-acid/40 text-cream transition"
        >
          <span className="display text-h3 lowercase tight">reload</span>
        </button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* ── consent toggles ── */}
      <div className="surface px-5 py-6">
        <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">
          ↓ data consent
        </p>

        <div className="flex flex-col gap-4">
          <Toggle
            id="settings-ai"
            label="AI-powered search"
            detail="send search text to AI providers for better results"
            checked={ai}
            accentClass="text-acid"
            onChange={(v) => handleToggle('ai', v)}
          />
          <Toggle
            id="settings-location"
            label="Use my location"
            detail="find restaurants near you"
            checked={location}
            accentClass="text-flame"
            onChange={(v) => handleToggle('location', v)}
          />
          <Toggle
            id="settings-analytics"
            label="Anonymous analytics"
            detail="help improve the app with anonymous usage data"
            checked={analytics}
            accentClass="text-cyan"
            onChange={(v) => handleToggle('analytics', v)}
          />
          <Toggle
            id="settings-improve-ai"
            label="Help improve our AI"
            detail="use my anonymized data to improve recommendations and, in future, train our own models — your identity is removed"
            checked={improveAi}
            accentClass="text-magenta"
            onChange={(v) => handleToggle('improve_ai', v)}
          />
        </div>

        <p className="mt-5 text-micro font-mono uppercase tracking-[0.15em] text-cream-dim leading-relaxed">
          changes apply immediately.{' '}
          <Link to="/privacy" className="text-magenta hover:text-cream underline decoration-magenta/40 hover:decoration-magenta transition">
            privacy policy
          </Link>
          {' '}·{' '}
          <Link to="/terms" className="text-magenta hover:text-cream underline decoration-magenta/40 hover:decoration-magenta transition">
            terms
          </Link>
        </p>
      </div>

      {/* ── data rights ── */}
      <div className="surface px-5 py-6">
        <p className="text-micro font-mono uppercase tracking-[0.22em] text-cream-dim mb-4">
          ↓ your rights · dpdp act 2023
        </p>

        <div className="flex flex-col gap-3">
          {/* Download */}
          <button
            onClick={handleExport}
            disabled={exportState === 'loading' || exportState === 'done'}
            className="w-full min-h-[56px] px-5 py-3 rounded-card bg-canvas-700 hover:bg-canvas-600 border border-acid/30 hover:border-acid/60 text-left flex items-center justify-between gap-3 transition disabled:opacity-60"
          >
            <span>
              <span className="display text-h3 lowercase tight text-cream block">download my data</span>
              <span className="text-micro font-mono uppercase tracking-[0.15em] text-acid/80 mt-0.5 block">
                {exportState === 'idle'    && 'json export of your device data'}
                {exportState === 'loading' && 'preparing…'}
                {exportState === 'done'    && <><Check size={13} aria-hidden /> downloaded</>}
                {exportState === 'error'   && 'try again — server error'}
              </span>
            </span>
            <span className="text-acid text-xl shrink-0">↓</span>
          </button>

          {/* Delete */}
          <button
            onClick={handleDelete}
            disabled={deleteState === 'loading'}
            className={`w-full min-h-[56px] px-5 py-3 rounded-card text-left flex items-center justify-between gap-3 transition disabled:opacity-60 border ${
              deleteState === 'confirm'
                ? 'bg-magenta/10 border-magenta/60 hover:bg-magenta/20'
                : 'bg-canvas-700 hover:bg-canvas-600 border-magenta/20 hover:border-magenta/50'
            }`}
          >
            <span>
              <span className="display text-h3 lowercase tight text-cream block">
                {deleteState === 'confirm' ? 'tap again to confirm delete' : 'delete my data'}
              </span>
              <span className="text-micro font-mono uppercase tracking-[0.15em] text-magenta/80 mt-0.5 block">
                {deleteState === 'idle'    && 'erases all data tied to this device'}
                {deleteState === 'confirm' && 'this cannot be undone'}
                {deleteState === 'loading' && 'deleting…'}
                {deleteState === 'error'   && 'try again — server error'}
              </span>
            </span>
            <span className="text-magenta text-xl shrink-0 flex items-center">
              {deleteState === 'confirm' ? <AlertTriangle size={18} aria-hidden /> : <X size={18} aria-hidden />}
            </span>
          </button>

          {deleteState === 'confirm' && (
            <button
              onClick={() => setDeleteState('idle')}
              className="text-center text-caption font-mono uppercase tracking-[0.16em] text-cream-dim hover:text-cream transition"
            >
              cancel
            </button>
          )}
        </div>

        <p className="mt-5 text-micro font-mono uppercase tracking-[0.15em] text-cream-dim leading-relaxed">
          grievances:{' '}
          <a href="mailto:privacy@restrobomb.com" className="text-magenta hover:text-cream transition">
            privacy@restrobomb.com
          </a>
        </p>
      </div>
    </div>
  )
}

function Toggle({ id, label, detail, checked, accentClass, onChange }) {
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-4 cursor-pointer group">
      <span className="flex-1 min-w-0">
        <span className={`display text-h3 lowercase tight block ${accentClass}`}>{label}</span>
        <span className="text-micro font-mono uppercase tracking-[0.14em] text-cream-dim mt-0.5 block">{detail}</span>
      </span>
      <div className="relative flex-shrink-0">
        <input
          id={id}
          type="checkbox"
          className="sr-only"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
        />
        <div
          className={`w-10 h-6 rounded-full transition-colors ${checked ? 'bg-magenta' : 'bg-canvas-600'}`}
          style={checked ? { boxShadow: '0 0 8px rgba(255,0,122,0.5)' } : {}}
        >
          <div
            className={`absolute top-1 h-4 w-4 rounded-full bg-cream transition-transform ${checked ? 'translate-x-5' : 'translate-x-1'}`}
          />
        </div>
      </div>
    </label>
  )
}
