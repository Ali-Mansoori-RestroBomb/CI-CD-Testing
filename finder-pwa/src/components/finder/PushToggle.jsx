// PushToggle — opt-in/out of web-push, shown in /me settings. Requests
// permission + subscribes on enable; unsubscribes on disable.
import { useEffect, useState } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { pushSupported, getPushState, enablePush, disablePush } from '../../lib/push'
import { track } from '../../lib/track'

export function PushToggle() {
  const [state, setState] = useState({ supported: true, permission: 'default', subscribed: false })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  useEffect(() => { getPushState().then(setState) }, [])

  if (!pushSupported()) return null   // hide entirely where push isn't available (e.g. old iOS)

  async function toggle() {
    setBusy(true); setMsg('')
    if (state.subscribed) {
      await disablePush()
      track('push_disabled', {})
    } else {
      const r = await enablePush()
      track('push_enable_attempt', { ok: r.ok, reason: r.reason })
      if (!r.ok) {
        setMsg(
          r.reason === 'denied' ? 'blocked — allow notifications in your browser settings.'
          : r.reason === 'not-configured' ? 'push isn’t switched on for this server yet.'
          : r.reason === 'unsupported' ? 'your browser doesn’t support push.'
          : 'couldn’t enable — try again.',
        )
      }
    }
    setState(await getPushState())
    setBusy(false)
  }

  const on = state.subscribed
  return (
    <div className="surface px-5 py-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-cream font-medium flex items-center gap-2">
            {on ? <Bell size={16} className="text-acid" aria-hidden /> : <BellOff size={16} className="text-cream-dim" aria-hidden />}
            push notifications
          </p>
          <p className="text-cream-muted text-caption mt-1 leading-snug">
            group decisions + new spots near you, even when the app is closed.
          </p>
          {msg && <p className="text-flame text-micro mt-2 leading-snug">{msg}</p>}
        </div>
        <button
          onClick={toggle}
          disabled={busy}
          className={`shrink-0 btn-pill !min-h-[38px] !px-4 text-caption ${on ? 'bg-canvas-700 text-cream hover:bg-canvas-600' : 'bg-flame text-canvas hover:bg-flame-500'} disabled:opacity-50`}>
          {busy ? '…' : on ? 'on' : 'enable'}
        </button>
      </div>
    </div>
  )
}
