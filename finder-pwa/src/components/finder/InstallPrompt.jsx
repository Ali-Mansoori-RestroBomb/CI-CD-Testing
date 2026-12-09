// InstallPrompt — a dismissible "add to home screen" banner.
// • Android / desktop Chrome: captures `beforeinstallprompt` and shows a one-tap
//   Install button that fires the native prompt.
// • iOS Safari (no beforeinstallprompt): shows the manual Share → Add to Home
//   Screen steps, since that's the only way to install on iOS.
// Hidden when already installed (standalone) or recently dismissed (14 days).
import { useEffect, useState } from 'react'
import { Share, Plus, X, Download } from 'lucide-react'
import { track } from '../../lib/track'

const DISMISS_KEY = 'rf_install_dismissed_at'
const DISMISS_MS = 14 * 24 * 60 * 60 * 1000   // snooze 14 days after a dismiss

const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
const isIos = () =>
  /iphone|ipad|ipod/i.test(window.navigator.userAgent) && !window.MSStream
const isSafari = () =>
  /^((?!chrome|android|crios|fxios).)*safari/i.test(window.navigator.userAgent)
const recentlyDismissed = () => {
  try {
    const t = Number(localStorage.getItem(DISMISS_KEY) || 0)
    return t > 0 && Date.now() - t < DISMISS_MS
  } catch { return false }
}

export function InstallPrompt({ lift = false }) {
  const [deferred, setDeferred] = useState(null)   // saved beforeinstallprompt event
  const [show, setShow] = useState(false)
  const [iosHint, setIosHint] = useState(false)    // iOS = manual instructions

  useEffect(() => {
    if (isStandalone() || recentlyDismissed()) return

    const onBip = (e) => {
      e.preventDefault()           // suppress the default mini-infobar; we use our own UI
      setDeferred(e)
      setIosHint(false)
      setShow(true)
      track('pwa_install_prompt_shown', { mode: 'native' })
    }
    window.addEventListener('beforeinstallprompt', onBip)

    // iOS never fires beforeinstallprompt → offer the manual steps after a beat.
    let t
    if (isIos() && isSafari()) {
      t = setTimeout(() => {
        setIosHint(true)
        setShow(true)
        track('pwa_install_prompt_shown', { mode: 'ios' })
      }, 1500)
    }

    const onInstalled = () => { track('pwa_installed', {}); snooze() }
    window.addEventListener('appinstalled', onInstalled)

    return () => {
      window.removeEventListener('beforeinstallprompt', onBip)
      window.removeEventListener('appinstalled', onInstalled)
      if (t) clearTimeout(t)
    }
  }, [])

  function snooze() {
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())) } catch { /* ignore */ }
    setShow(false)
  }
  function dismiss() {
    track('pwa_install_dismissed', { mode: iosHint ? 'ios' : 'native' })
    snooze()
  }
  async function install() {
    if (!deferred) return
    deferred.prompt()
    let outcome = 'dismissed'
    try { ({ outcome } = await deferred.userChoice) } catch { /* user closed */ }
    track('pwa_install_choice', { outcome })
    setDeferred(null)
    setShow(false)
    if (outcome !== 'accepted') snooze()
  }

  if (!show) return null

  return (
    <div className="fixed inset-x-0 bottom-0 z-50 px-3 pointer-events-none"
         style={{ paddingBottom: `calc(env(safe-area-inset-bottom, 0px) + ${lift ? 78 : 10}px)` }}>
      <div className="pointer-events-auto max-w-md mx-auto glass-panel rounded-card p-3.5 flex items-start gap-3"
           style={{ animation: 'msgIn 0.22s ease-out both' }}>
        <img src="/icon-192.png" alt="" width="44" height="44"
             className="w-11 h-11 rounded-xl shrink-0 ring-1 ring-white/10" />
        <div className="min-w-0 flex-1">
          {iosHint ? (
            <>
              <p className="text-cream font-semibold text-[15px] leading-tight">add Restrobomb to your home screen</p>
              <p className="text-cream-muted text-caption mt-1 leading-snug">
                tap <Share size={13} strokeWidth={2.2} className="inline -mt-0.5 text-cyan" /> Share,
                then <span className="inline-flex items-center gap-0.5"><Plus size={13} strokeWidth={2.2} className="-mt-0.5 text-cyan" />“Add to Home Screen”</span>.
              </p>
            </>
          ) : (
            <>
              <p className="text-cream font-semibold text-[15px] leading-tight">install Restrobomb</p>
              <p className="text-cream-muted text-caption mt-0.5 leading-snug">one tap — opens full-screen, works offline-ish, no app store.</p>
              <button onClick={install}
                className="mt-2.5 inline-flex items-center gap-1.5 btn-pill !min-h-[38px] !px-4 bg-flame text-canvas text-caption hover:bg-flame-500">
                <Download size={15} strokeWidth={2.2} aria-hidden />
                install
              </button>
            </>
          )}
        </div>
        <button onClick={dismiss} aria-label="Dismiss" className="shrink-0 -mt-0.5 -mr-0.5 p-1.5 text-cream-dim hover:text-cream transition">
          <X size={16} strokeWidth={2.2} />
        </button>
      </div>
    </div>
  )
}
