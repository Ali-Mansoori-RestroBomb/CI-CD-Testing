import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Header } from './components/common/Header'
import WelcomeRoute from './routes/WelcomeRoute.jsx'
import FinderRoute from './routes/FinderRoute.jsx'
import ComingSoonRoute from './routes/ComingSoonRoute.jsx'
import RestaurantRoute from './routes/RestaurantRoute.jsx'
import ConciergeRoute from './routes/ConciergeRoute.jsx'
import MeRoute from './routes/MeRoute.jsx'
import AuthCallback from './routes/AuthCallback.jsx'
import { track } from './lib/track'
import { finderStorage } from './storage/finderStorage'

export default function App() {
  useEffect(() => {
    track('app_open', { returning: !!finderStorage.getDeviceId() })
    if (!sessionStorage.getItem('finder_session_started')) {
      sessionStorage.setItem('finder_session_started', '1')
      track('session_start', {})
    }
  }, [])

  return (
    <>
      <Header />
      <Routes>
        <Route path="/" element={<WelcomeRoute />} />
        <Route path="/find" element={<FinderRoute />} />
        <Route path="/r/:slug" element={<RestaurantRoute />} />
        <Route path="/me" element={<MeRoute />} />
        <Route path="/chat" element={<ConciergeRoute />} />
        <Route path="/coming-soon" element={<ComingSoonRoute />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
