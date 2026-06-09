// AdminRoute (/admin) — token-gated marketing console. Compose + send a web-push
// to all finder subscribers (or a segment). Auth is the FINDER_ADMIN_TOKEN, sent
// as the x-finder-admin-token header and verified server-side (brain).
import { useEffect, useState } from 'react'
import { Send, Users, RefreshCw } from 'lucide-react'

const BASE = import.meta.env.VITE_FINDER_API || ''
const TOKEN_KEY = 'rf_admin_token'

const SEGMENTS = [
  { value: '', label: 'everyone' },
  { value: 'group', label: 'group' },
  { value: 'reengage', label: 're-engage' },
  { value: 'activity', label: 'activity' },
  { value: 'place', label: 'saved places' },
]

export default function AdminRoute() {
  const [token, setToken] = useState(() => { try { return localStorage.getItem(TOKEN_KEY) || '' } catch { return '' } })
  const [authed, setAuthed] = useState(false)
  const [stats, setStats] = useState(null)
  const [form, setForm] = useState({ title: '', body: '', url: '/', topic: '' })
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState(null)
  const [err, setErr] = useState('')

  async function loadStats(tok) {
    setErr('')
    try {
      const res = await fetch(`${BASE}/finder/admin/push/stats`, { headers: { 'x-finder-admin-token': tok } })
      if (res.status === 403) { setAuthed(false); setErr('invalid admin token'); return }
      const data = await res.json()
      setStats(data); setAuthed(true)
      try { localStorage.setItem(TOKEN_KEY, tok) } catch { /* ignore */ }
    } catch { setErr('could not reach the server') }
  }

  useEffect(() => { if (token) loadStats(token) /* eslint-disable-next-line */ }, [])

  async function send() {
    if (!form.title.trim()) { setErr('title required'); return }
    setSending(true); setResult(null); setErr('')
    try {
      const res = await fetch(`${BASE}/finder/admin/push/broadcast`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-finder-admin-token': token },
        body: JSON.stringify({ ...form, topic: form.topic || undefined }),
      })
      if (res.status === 403) { setErr('invalid admin token'); setAuthed(false); return }
      setResult(await res.json())
      loadStats(token)
    } catch { setErr('send failed') } finally { setSending(false) }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  return (
    <section className="stage flex flex-col min-h-screen">
      <div className="relative z-10 max-w-xl mx-auto w-full px-5 py-8">
        <span className="sticker bg-acid text-canvas inline-flex mb-5" style={{ '--sticker-tilt': '-2deg' }}>
          ✦ marketing console
        </span>
        <h1 className="display text-h1 tight text-cream mb-8 leading-tight">
          send a<br /><span className="text-flame">push.</span>
        </h1>

        {!authed ? (
          <div className="surface px-5 py-6">
            <label className="block text-micro font-mono uppercase tracking-[0.2em] text-cream-dim mb-2">admin token</label>
            <input
              type="password" value={token} onChange={(e) => setToken(e.target.value)}
              placeholder="FINDER_ADMIN_TOKEN"
              className="w-full bg-canvas-800 border border-canvas-500 rounded-chip px-4 py-3 text-cream placeholder-cream-dim outline-none focus:border-acid" />
            <button onClick={() => loadStats(token)} disabled={!token}
              className="mt-4 btn-pill w-full bg-flame text-canvas hover:bg-flame-500 disabled:opacity-50">
              unlock
            </button>
            {err && <p className="text-flame text-caption mt-3">{err}</p>}
          </div>
        ) : (
          <>
            {/* subscriber count */}
            <div className="surface px-5 py-4 mb-6 flex items-center justify-between">
              <span className="flex items-center gap-2 text-cream">
                <Users size={18} className="text-acid" />
                <span className="font-mono text-lead font-bold tabular-nums">{stats?.subscribers ?? '—'}</span>
                <span className="text-cream-muted text-caption">subscribers</span>
              </span>
              <button onClick={() => loadStats(token)} className="text-cream-dim hover:text-cream p-1.5" aria-label="Refresh">
                <RefreshCw size={15} />
              </button>
            </div>
            {!stats?.configured && (
              <p className="text-flame text-caption mb-6 -mt-2">⚠ VAPID keys aren’t set on the server — sends will no-op until configured.</p>
            )}

            {/* composer */}
            <div className="surface px-5 py-6 space-y-4">
              <Field label="title">
                <input value={form.title} onChange={set('title')} maxLength={80}
                  placeholder="weekend picks are live 🍜"
                  className="w-full bg-canvas-800 border border-canvas-500 rounded-chip px-4 py-3 text-cream placeholder-cream-dim outline-none focus:border-flame" />
              </Field>
              <Field label="body">
                <textarea value={form.body} onChange={set('body')} maxLength={180} rows={2}
                  placeholder="3 new spots near you this weekend — tap to explore."
                  className="w-full bg-canvas-800 border border-canvas-500 rounded-card px-4 py-3 text-cream placeholder-cream-dim outline-none focus:border-flame resize-none" />
              </Field>
              <Field label="link (opens on tap)">
                <input value={form.url} onChange={set('url')}
                  placeholder="/find"
                  className="w-full bg-canvas-800 border border-canvas-500 rounded-chip px-4 py-3 text-cream placeholder-cream-dim outline-none focus:border-flame" />
              </Field>
              <Field label="segment">
                <div className="flex flex-wrap gap-2">
                  {SEGMENTS.map((s) => (
                    <button key={s.value} type="button" onClick={() => setForm((f) => ({ ...f, topic: s.value }))}
                      className={`chip ${form.topic === s.value ? 'chip--cyan chip--accent' : ''}`}>
                      {s.label}
                    </button>
                  ))}
                </div>
              </Field>

              <button onClick={send} disabled={sending || !form.title.trim()}
                className="btn-pill w-full bg-flame text-canvas hover:bg-flame-500 disabled:opacity-50 flex items-center justify-center gap-2">
                <Send size={16} strokeWidth={2.2} />
                {sending ? 'sending…' : 'send push'}
              </button>
              {err && <p className="text-flame text-caption">{err}</p>}
              {result && (
                <div className="rounded-card bg-canvas-800 px-4 py-3 text-caption text-cream-muted font-mono">
                  {result.library === false
                    ? '⚠ pywebpush not installed on the server — install it to send.'
                    : result.configured === false
                      ? '⚠ VAPID keys not configured on the server.'
                      : `sent ${result.sent} · failed ${result.failed} · pruned ${result.pruned} (of ${result.total})`}
                </div>
              )}
            </div>
          </>
        )}

        <a href="/" className="mt-8 block text-center text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition">
          ← exit
        </a>
      </div>
    </section>
  )
}

function Field({ label, children }) {
  return (
    <div>
      <label className="block text-micro font-mono uppercase tracking-[0.2em] text-cream-dim mb-2">{label}</label>
      {children}
    </div>
  )
}
