// Toaster — transient popups for new notifications while the app is open. Reads
// the ephemeral toast queue from the notification store; each auto-dismisses.
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { X } from 'lucide-react'
import { useNotifications, dismissToast } from '../../lib/notifications'
import { typeMeta } from './notificationMeta'

export function Toaster() {
  const { toasts } = useNotifications()
  const nav = useNavigate()
  if (!toasts.length) return null
  return (
    <div className="fixed top-0 inset-x-0 z-[60] px-3 pt-[calc(env(safe-area-inset-top,0px)+10px)] pointer-events-none flex flex-col items-center gap-2">
      {toasts.slice(-3).map((t) => <Toast key={t.id} t={t} nav={nav} />)}
    </div>
  )
}

function Toast({ t, nav }) {
  const { Icon, accent } = typeMeta(t.type)
  useEffect(() => {
    const id = setTimeout(() => dismissToast(t.id), 4600)
    return () => clearTimeout(id)
  }, [t.id])
  return (
    <div role="status"
      className="pointer-events-auto w-full max-w-md glass-panel rounded-card p-3 flex items-start gap-3"
      style={{ animation: 'msgIn 0.2s ease-out both' }}>
      <span className="shrink-0 grid place-items-center w-9 h-9 rounded-xl"
        style={{ color: accent, background: 'rgba(255,255,255,0.06)' }}>
        <Icon size={18} strokeWidth={2} aria-hidden />
      </span>
      <button
        onClick={() => { if (t.link) nav(t.link); dismissToast(t.id) }}
        className="min-w-0 flex-1 text-left">
        <p className="text-cream font-semibold text-[14px] leading-tight">{t.title}</p>
        {t.body && <p className="text-cream-muted text-caption mt-0.5 leading-snug line-clamp-2">{t.body}</p>}
      </button>
      <button onClick={() => dismissToast(t.id)} aria-label="Dismiss" className="shrink-0 p-1 text-cream-dim hover:text-cream transition">
        <X size={15} strokeWidth={2.2} />
      </button>
    </div>
  )
}
