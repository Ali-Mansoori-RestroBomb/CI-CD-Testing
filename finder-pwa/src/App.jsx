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
import { track } from './lib/track'
import { finderStorage } from './storage/finderStorage'
import { getConsent } from './lib/consent'

// Paths that must be accessible before consent is given (so the user can read
// the policy linked from the consent screen, and OAuth redirects still land).
const PRE_CONSENT_PATHS = ['/privacy', '/terms', '/auth/callback']

function ConsentGate({ children }) {
  const location = useLocation()
  const [consented, setConsented] = useState(() => getConsent() !== null)

  // If path is allow-listed, render normally even without consent
  if (!consented && !PRE_CONSENT_PATHS.includes(location.pathname)) {
    return <ConsentRoute onDone={() => setConsented(true)} />
  }

  return children
}

export default function App() {
  useEffect(() => {
    // track() is already gated by E2 — no-op when analytics consent is absent.
    track('app_open', { returning: !!finderStorage.getDeviceId() })
    if (!sessionStorage.getItem('finder_session_started')) {
      sessionStorage.setItem('finder_session_started', '1')
      track('session_start', {})
    }
  }, [])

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
      <Header className="shrink-0" />
      {/* flex-1 min-h-0 = fill the remaining height; overflow-y-auto lets the
          tall `.stage` routes (Welcome/Finder/Group, min-height:100dvh) scroll
          normally, while the chat route fills exactly `h-full` and owns its own
          internal scroll so this main never needs to. */}
      <main className="flex-1 min-h-0 overflow-y-auto">
        <ConsentGate>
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
            <Route path="*"             element={<Navigate to="/" replace />} />
          </Routes>
        </ConsentGate>
      </main>
    </div>
  )
}
