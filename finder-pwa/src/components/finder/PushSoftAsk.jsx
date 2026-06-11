// PushSoftAsk — the double opt-in card. Mounted globally so it appears shortly
// after the app loads (push is the product's main re-engagement lever, so we ask
// assertively — daily, until enabled or opted out).
//
// We NEVER fire the OS permission prompt cold — it only fires from the Enable tap
// (a real user gesture). That keeps the irreversible native prompt away from
// reflex-dismissers (a block is permanent) and keeps Safari/Firefox/Chrome happy.
// Cadence + escape-hatch gating live in lib/pushAsk.
import { useEffect, useRef, useState } from 'react'
import { Bell, X } from 'lucide-react'
import { pushSupported, getPushState, enablePush } from '../../lib/push'
import {
  shouldShowPushAsk, recordPushAskSnoozed, recordPushAskNever, recordPushAskResolved,
} from '../../lib/pushAsk'
import { notify } from '../../lib/notifications'
import { track } from '../../lib/track'

const SHOW_DELAY_MS = 2500          // let the app settle, then slide in
const SESSION_KEY = 'rf_pushask_seen'   // show at most once per session (cross-session cadence is the ~daily snooze)

export function PushSoftAsk({ lift = false, onShownChange }) {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const timerRef = useRef(null)

  // keep the parent informed so it can hide the InstallPrompt while we're up
  useEffect(() => { onShownChange?.(show) }, [show, onShownChange])

  useEffect(() => {
    if (!pushSupported()) return undefined
    if (sessionStorage.getItem(SESSION_KEY)) return undefined   // already shown this session
    let alive = true
    getPushState().then((st) => {
      if (alive && shouldShowPushAsk(st)) {
        timerRef.current = setTimeout(() => {
          try { sessionStorage.setItem(SESSION_KEY, '1') } catch { /* private mode */ }
          setShow(true)
          track('push_softask_shown', {})
        }, SHOW_DELAY_MS)
      }
    })
    return () => { alive = false; if (timerRef.current) clearTimeout(timerRef.current) }
  }, [])

  async function enable() {
    setBusy(true); setMsg('')
    // enablePush can hang forever after the OS grant (e.g. push service /
    // VAPID config unreachable) — live-tested. Cap it so the card never
    // wedges on the spinner.
    const r = await Promise.race([
      enablePush(),
      new Promise((res) => setTimeout(() => res({ ok: false, reason: 'timeout' }), 12000)),
    ])
    track('push_softask_enable', { ok: r.ok, reason: r.reason })
    if (r.ok) {
      recordPushAskResolved()
      notify({ type: 'success', title: 'notifications on', body: 'we’ll ping you about new deals + tables near you.' })
      setShow(false)
      return
    }
    // Declined at the OS level (or unavailable) — snooze, we'll ask again next day.
    recordPushAskSnoozed()
    setMsg(
      r.reason === 'denied' ? 'no worries — you can turn it on later in settings.'
      : r.reason === 'timeout' ? 'taking too long — we’ll try again another time.'
      : r.reason === 'not-configured' ? 'not available right now.'
      : 'couldn’t enable — try again later.',
    )
    setBusy(false)
    setTimeout(() => setShow(false), 2400)
  }

  function snooze() {
    recordPushAskSnoozed()
    track('push_softask_snooze', {})
    setShow(false)
  }

  function never() {
    recordPushAskNever()
    track('push_softask_never', {})
    setShow(false)
  }

  if (!show) return null

  return (
    <div className={`fixed inset-x-0 ${lift ? 'bottom-20' : 'bottom-0'} z-50 px-4 pb-5 pointer-events-none`}>
      <div className="pointer-events-auto mx-auto max-w-md surface px-5 py-4 shadow-xl animate-[msgIn_.25s_ease-out]">
        <div className="flex items-start gap-3">
          <Bell size={18} className="text-acid mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-cream font-medium">want a heads-up?</p>
            <p className="text-cream-muted text-caption mt-1 leading-snug">
              get pinged when new deals or tables open near you — even when the app’s closed.
            </p>
            {msg && <p className="text-flame text-micro mt-2 leading-snug">{msg}</p>}
            <div className="flex items-center gap-2 mt-3">
              <button
                onClick={enable}
                disabled={busy}
                className="btn-pill !min-h-[38px] !px-4 text-caption bg-flame text-canvas hover:bg-flame-500 disabled:opacity-50">
                {busy ? '…' : 'enable'}
              </button>
              <button
                onClick={snooze}
                disabled={busy}
                className="btn-pill !min-h-[38px] !px-4 text-caption bg-canvas-700 text-cream hover:bg-canvas-600 disabled:opacity-50">
                not now
              </button>
              <button
                onClick={never}
                disabled={busy}
                className="ml-auto text-cream-dim hover:text-cream text-micro underline underline-offset-2">
                don’t ask again
              </button>
            </div>
          </div>
          <button onClick={snooze} aria-label="dismiss" className="text-cream-dim hover:text-cream shrink-0">
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

export default PushSoftAsk
