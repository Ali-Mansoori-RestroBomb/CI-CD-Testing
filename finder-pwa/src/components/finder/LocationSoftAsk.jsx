// LocationSoftAsk — the location twin of PushSoftAsk (spec §7). Two modes:
//   prompt/unknown → our friendly card; the REAL browser prompt fires only
//                    from the Allow tap (a user gesture, never cold).
//   denied         → unlock mode: platform-detected steps pointing at the
//                    exact browser control (we can't open it programmatically).
// Cadence (~daily until granted/opted-out) + escape hatch live in lib/locationAsk.
import { useEffect, useRef, useState } from 'react'
import { MapPin, X } from 'lucide-react'
import { requestLocation, queryLocationPermissionState } from '../../lib/geolocate'
import {
  shouldShowLocAsk, recordLocAskSnoozed, recordLocAskNever, recordLocAskResolved,
  unlockSteps,
} from '../../lib/locationAsk'
import { track } from '../../lib/track'

const SHOW_DELAY_MS = 2000
const SESSION_KEY = 'rf_locask_seen'   // at most once per session

export function LocationSoftAsk({ lift = false, onShownChange }) {
  const [show, setShow] = useState(false)
  const [mode, setMode] = useState('ask')   // 'ask' | 'unlock'
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const timerRef = useRef(null)

  useEffect(() => { onShownChange?.(show) }, [show, onShownChange])

  useEffect(() => {
    if (sessionStorage.getItem(SESSION_KEY)) return undefined
    let alive = true
    queryLocationPermissionState().then((st) => {
      if (!alive || !shouldShowLocAsk(st)) return
      timerRef.current = setTimeout(() => {
        try { sessionStorage.setItem(SESSION_KEY, '1') } catch { /* private mode */ }
        setMode(st === 'denied' ? 'unlock' : 'ask')
        setShow(true)
        track('loc_softask_shown', { mode: st === 'denied' ? 'unlock' : 'ask' })
      }, SHOW_DELAY_MS)
    })
    return () => { alive = false; if (timerRef.current) clearTimeout(timerRef.current) }
  }, [])

  async function allow() {
    setBusy(true); setMsg('')
    const loc = await requestLocation()   // fires the real browser prompt
    track('loc_softask_allow', { ok: !!loc })
    if (loc) {
      recordLocAskResolved()
      setShow(false)
      return
    }
    // Prompt shown but denied (or silently failed) — flip to unlock guidance.
    recordLocAskSnoozed()
    setMode('unlock')
    setMsg('')
    setBusy(false)
  }

  function snooze() {
    recordLocAskSnoozed()
    track('loc_softask_snooze', {})
    setShow(false)
  }

  function never() {
    recordLocAskNever()
    track('loc_softask_never', {})
    setShow(false)
  }

  if (!show) return null

  return (
    <div className={`fixed inset-x-0 ${lift ? 'bottom-20' : 'bottom-0'} z-50 px-4 pb-5 pointer-events-none`}>
      <div className="pointer-events-auto mx-auto max-w-md surface px-5 py-4 shadow-xl animate-[msgIn_.25s_ease-out]">
        <div className="flex items-start gap-3">
          <MapPin size={18} className="text-acid mt-0.5 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1">
            {mode === 'ask' ? (
              <>
                <p className="text-cream font-medium">apne aas-paas ke spots?</p>
                <p className="text-cream-muted text-caption mt-1 leading-snug">
                  location on karo — &lsquo;near me&rsquo; results sirf genuinely paas ki jagah dikhayenge.
                </p>
                {msg && <p className="text-flame text-micro mt-2 leading-snug">{msg}</p>}
                <div className="flex items-center gap-2 mt-3">
                  <button
                    onClick={allow}
                    disabled={busy}
                    className="btn-pill !min-h-[38px] !px-4 text-caption bg-acid text-canvas hover:opacity-90 disabled:opacity-50">
                    {busy ? '…' : 'allow location'}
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
                    don&rsquo;t ask again
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-cream font-medium flex items-center gap-1.5"><MapPin size={14} aria-hidden /> location is blocked for this site</p>
                <p className="text-cream-muted text-caption mt-1 leading-snug" data-testid="unlock-steps">
                  {unlockSteps()}
                </p>
                <div className="flex items-center gap-2 mt-3">
                  <button
                    onClick={snooze}
                    className="btn-pill !min-h-[38px] !px-4 text-caption bg-canvas-700 text-cream hover:bg-canvas-600">
                    okay
                  </button>
                  <button
                    onClick={never}
                    className="ml-auto text-cream-dim hover:text-cream text-micro underline underline-offset-2">
                    don&rsquo;t ask again
                  </button>
                </div>
              </>
            )}
          </div>
          <button onClick={snooze} aria-label="dismiss" className="text-cream-dim hover:text-cream shrink-0">
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}

export default LocationSoftAsk
