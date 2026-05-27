import { Routes, Route, Navigate } from 'react-router-dom'
import { Header } from './components/common/Header'
import WelcomeRoute from './routes/WelcomeRoute.jsx'
import FinderRoute from './routes/FinderRoute.jsx'
import ComingSoonRoute from './routes/ComingSoonRoute.jsx'
import RestaurantRoute from './routes/RestaurantRoute.jsx'
import MeRoute from './routes/MeRoute.jsx'
import AuthCallback from './routes/AuthCallback.jsx'

export default function App() {
  return (
    <>
      <Header />
      <Routes>
        <Route path="/" element={<WelcomeRoute />} />
        <Route path="/find" element={<FinderRoute />} />
        <Route path="/r/:slug" element={<RestaurantRoute />} />
        <Route path="/me" element={<MeRoute />} />
        <Route path="/coming-soon" element={<ComingSoonRoute />} />
        <Route path="/auth/callback" element={<AuthCallback />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  )
}
