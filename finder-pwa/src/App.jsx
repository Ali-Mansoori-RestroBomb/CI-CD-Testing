import { Routes, Route, Navigate } from 'react-router-dom'
import WelcomeRoute from './routes/WelcomeRoute.jsx'
import FinderRoute from './routes/FinderRoute.jsx'
import ComingSoonRoute from './routes/ComingSoonRoute.jsx'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<WelcomeRoute />} />
      <Route path="/find" element={<FinderRoute />} />
      <Route path="/coming-soon" element={<ComingSoonRoute />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
