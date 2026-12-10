import { useEffect, useState } from 'react'
import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { Header } from './components/common/Header'
import WelcomeRoute from './routes/WelcomeRoute.jsx'
import FinderRoute from './routes/FinderRoute.jsx'
import ComingSoonRoute from './routes/ComingSoonRoute.jsx'
import RestaurantRoute from './routes/RestaurantRoute.jsx'
import ConciergeRoute from './routes/ConciergeRoute.jsx'
import MeRoute from './routes/MeRoute.jsx'
import GroupNewRoute from './routes/GroupNewRoute.jsx'
import GroupRoute from './routes/GroupRoute.jsx'
import AuthCallback from './routes/AuthCallback.jsx'
import ConsentRoute from './routes/ConsentRoute.jsx'
import PrivacyRoute from './routes/PrivacyRoute.jsx'
import TermsRoute from './routes/TermsRoute.jsx'
import ClaimRoute from './routes/ClaimRoute.jsx'
import { BottomNav, NAV_PATHS } from './components/finder/BottomNav.jsx'
import { InstallPrompt } from './components/finder/InstallPrompt.jsx'
import { PushSoftAsk } from './components/finder/PushSoftAsk.jsx'
import { LocationSoftAsk } from './components/finder/LocationSoftAsk.jsx'
import { Toaster } from './components/finder/Toaster.jsx'
import { notify } from './lib/notifications'
import { getPendingCheckins } from './lib/intent'
import { track } from './lib/track'
import { finderStorage } from './storage/finderStorage'
import { getConsent } from './lib/consent'
// CI-CD Trigger for CMS
// Paths that must be accessible before consent is given (so the user can read
// the policy linked from the consent screen, and OAuth redirects still land).
// The claim route is for RESTAURANT OWNERS, not diners — it must never be
// blocked by the diner consent gate.
const PRE_CONSENT_PATHS = ['/privacy', '/terms', '/auth/callback']

export default function App() {
  const location = useLocation()
  // Consent lives at App level so granting it re-renders the shell (and the
  // bottom nav appears) without a navigation.
  const [consented, setConsented] = useState(() => getConsent() !== null)
  // True while the push soft-ask card is on screen — used to suppress the install
  // banner so two bottom cards never stack.
  const [pushAskShown, setPushAskShown] = useState(false)
  // Same for the location soft-ask — only one soft-ask card at a time.
  const [locAskShown, setLocAskShown] = useState(false)

  useEffect(() => {
    // track() is already gated by E2 — no-op when analytics consent is absent.
    track('app_open', { returning: !!finderStorage.getDeviceId() })
    if (!sessionStorage.getItem('finder_session_started')) {
      sessionStorage.setItem('finder_session_started', '1')
      track('session_start', {})
    }
  }, [])

  // One-time welcome notification (fires once ever, after consent) — seeds the
  // notification centre so it's never empty on first run.
  useEffect(() => {
    if (!consented) return
    try {
      if (localStorage.getItem('rf_welcomed')) return
      localStorage.setItem('rf_welcomed', '1')
    } catch { return }
    notify({
      type: 'reengage',
      title: 'welcome to Restrobomb',
      body: 'find where to eat in Mumbai — your group decisions and updates land in the bell.',
      link: '/find',
    })
  }, [consented])

  // In-app "did you go?" check-in — the fallback for users without push (e.g.
  // iOS in a tab). On open, surface the oldest pending visit-intent as a toast
  // deep-linking into the check-in flow. dedupeKey → never stacks.
  useEffect(() => {
    if (!consented) return
    getPendingCheckins().then((pending) => {
      const top = pending[0]
      if (!top) return
      notify({
        type: 'activity',
        title: `did you make it to ${top.name || 'that spot'}?`,
        body: 'tap to tell us how it was — it sharpens your picks.',
        link: `/r/${top.slug}?checkin=1`,
        dedupeKey: `checkin_${top.slug}`,
      })
    }).catch(() => {})
  }, [consented])

  const isClaimPath = location.pathname.startsWith('/claim')
  const preConsent = PRE_CONSENT_PATHS.includes(location.pathname) || isClaimPath
  const gateToConsent = !consented && !preConsent
  // The native-style tab bar shows only on the top-level tab destinations once
  // consented — hidden on chat (own composer), detail, consent + legal screens,
  // and the owner claim flow.
  const showNav = consented && NAV_PATHS.includes(location.pathname) && !isClaimPath

  return (
    // App shell — a viewport-height flex column so the (optional) RESTROBOMB
    // header + the active route together fill EXACTLY the viewport. The header
    // is shrink-0; the route area is flex-1 min-h-0 so a route that wants to
    // pin a composer at the bottom (the chat) can fill it with `h-full` instead
    // of `100dvh` (which, stacked under the header, used to overflow the page
    // and push the chat composer below the fold). Routes that use `.stage`
    // (min-height:100dvh) still render fine inside flex-1 — they just scroll
    // when taller than the available space.
    <div className="h-[100dvh] flex flex-col overflow-hidden">
      <Toaster />
      <Header className="shrink-0" />
      {/* flex-1 min-h-0 = fill the remaining height; overflow-y-auto lets the
          tall `.stage` routes (Welcome/Finder/Group, min-height:100dvh) scroll
          normally, while the chat route fills exactly `h-full` and owns its own
          internal scroll so this main never needs to. */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        {gateToConsent ? (
          <ConsentRoute onDone={() => setConsented(true)} />
        ) : (
          <Routes>
            <Route path="/"             element={<WelcomeRoute />} />
            <Route path="/find"         element={<FinderRoute />} />
            <Route path="/r/:slug"      element={<RestaurantRoute />} />
            <Route path="/me"           element={<MeRoute />} />
            <Route path="/chat"         element={<ConciergeRoute />} />
            <Route path="/group/new"    element={<GroupNewRoute />} />
            <Route path="/group/:code"  element={<GroupRoute />} />
            <Route path="/coming-soon"  element={<ComingSoonRoute />} />
            <Route path="/auth/callback" element={<AuthCallback />} />
            <Route path="/consent"      element={<Navigate to="/" replace />} />
            <Route path="/privacy"      element={<PrivacyRoute />} />
            <Route path="/terms"        element={<TermsRoute />} />
            <Route path="/claim/:receiptId" element={<ClaimRoute />} />
            <Route path="*"             element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </main>
      {showNav && <BottomNav />}
      {/* Push opt-in soft-ask — global double opt-in. Mounts shortly after the
          app loads and re-asks ~daily until enabled or opted out. Fires the OS
          prompt only on the Enable tap. Skipped on routes that own a bottom CTA
          (chat composer, restaurant sticky CTA). */}
      {consented && !isClaimPath && !locAskShown && location.pathname !== '/chat' && !location.pathname.startsWith('/r/') && (
        <PushSoftAsk lift={showNav} onShownChange={setPushAskShown} />
      )}
      {/* Location soft-ask (spec §7) — the push pattern applied to geolocation:
          double opt-in on the Find tab; unlock steps when hard-denied. Never
          stacks with the push ask. */}
      {consented && location.pathname === '/find' && !pushAskShown && (
        <LocationSoftAsk lift={showNav} onShownChange={setLocAskShown} />
      )}
      {/* Install-to-home-screen banner — only after consent, and not on routes
          that own a bottom CTA (chat composer, restaurant sticky CTA). Hidden
          while the push soft-ask is up so the two never stack. Lifts above the
          bottom nav when it's showing. Also suppressed on owner claim flow. */}
      {consented && !isClaimPath && !pushAskShown && !locAskShown && location.pathname !== '/chat' && !location.pathname.startsWith('/r/') && (
        <InstallPrompt lift={showNav} />
      )}
    </div>
  )
}
