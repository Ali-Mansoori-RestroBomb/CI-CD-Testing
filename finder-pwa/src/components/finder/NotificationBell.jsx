// NotificationBell — header bell with an unread badge + a dropdown notification
// centre (the persisted feed). Tapping an item marks it read and follows its link.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, Check, Trash2 } from 'lucide-react'
import {
  useNotifications, markRead, markAllRead, clearAll,
} from '../../lib/notifications'
import { typeMeta, timeAgo } from './notificationMeta'

export function NotificationBell() {
  const { items, unread } = useNotifications()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return
    const onDoc = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('pointerdown', onDoc)
    return () => document.removeEventListener('pointerdown', onDoc)
  }, [open])

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        className="relative flex items-center justify-center w-9 h-9 rounded-chip bg-canvas-700 hover:bg-canvas-600 transition">
        <Bell size={17} strokeWidth={2} className="text-cream" aria-hidden />
        {unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-magenta text-cream text-[10px] font-bold grid place-items-center leading-none">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className="fixed inset-x-0 mx-auto w-[min(92vw,400px)] z-50 glass-panel rounded-card overflow-hidden"
          style={{ top: 'calc(env(safe-area-inset-top, 0px) + 58px)', animation: 'msgIn 0.16s ease-out both' }}>
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <p className="text-cream font-semibold text-[15px]">notifications</p>
            <div className="flex items-center gap-0.5">
              {items.some((i) => !i.read) && (
                <button onClick={markAllRead} className="text-cream-dim hover:text-cream p-1.5 transition" aria-label="Mark all read">
                  <Check size={15} strokeWidth={2.2} />
                </button>
              )}
              {items.length > 0 && (
                <button onClick={clearAll} className="text-cream-dim hover:text-cream p-1.5 transition" aria-label="Clear all">
                  <Trash2 size={15} strokeWidth={2.2} />
                </button>
              )}
            </div>
          </div>

          <div className="max-h-[60vh] overflow-y-auto no-scrollbar">
            {items.length === 0 ? (
              <p className="text-cream-dim text-caption text-center py-10 px-4">
                nothing yet — group decisions and updates land here.
              </p>
            ) : items.map((n) => {
              const { Icon, accent } = typeMeta(n.type)
              return (
                <button key={n.id}
                  onClick={() => { markRead(n.id); if (n.link) { setOpen(false); navigate(n.link) } }}
                  className={`w-full text-left flex items-start gap-3 px-4 py-3 border-b border-white/5 hover:bg-white/5 transition ${n.read ? 'opacity-55' : ''}`}>
                  <span className="shrink-0 grid place-items-center w-8 h-8 rounded-lg mt-0.5"
                    style={{ color: accent, background: 'rgba(255,255,255,0.06)' }}>
                    <Icon size={15} strokeWidth={2} aria-hidden />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-cream text-[14px] font-medium leading-tight">{n.title}</span>
                    {n.body && <span className="block text-cream-muted text-caption mt-0.5 leading-snug">{n.body}</span>}
                    <span className="block text-cream-dim text-micro font-mono mt-1">{timeAgo(n.ts)}</span>
                  </span>
                  {!n.read && <span className="shrink-0 w-2 h-2 rounded-full bg-magenta mt-1.5" aria-hidden />}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
