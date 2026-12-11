// WelcomeRoute — the home hero: free-form search + quick-vibe bento (the one
// primary entry). "step through it" (guided intake) and "decide together" now
// live in the bottom tab bar (BottomNav) → reachable on every screen.
// Out-of-Mumbai users auto-redirect to /coming-soon via useGeoCity.

import { useEffect } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CinematicWelcome } from '../components/finder/CinematicWelcome'
import { useGeoCity } from '../hooks/useGeoCity'
import { track } from '../lib/track'
import { withViewTransition } from '../lib/viewTransition'

export default function WelcomeRoute() {
  const nav = useNavigate()
  const geo = useGeoCity()
  // The no-match "refine my search" CTA routes here with ?q=… — prefill the
  // search box so the user can edit + retry instead of losing their query.
  const [params] = useSearchParams()
  const initialQuery = params.get('q') || ''

  useEffect(() => {
    if (geo.state === 'ready' && !geo.isLive) {
      track('coverage_miss', { area: geo.city })
      nav('/coming-soon', { state: { city: geo.city, message: geo.message, lat: geo.lat, lng: geo.lng } })
    }
  }, [geo, nav])

  // Free-form / chip submission opens the AI concierge with the typed text as
  // the initial query — the concierge chat is the ONE primary hero input.
  function handleQuery(rawQuery) {
    // Morph the hero box into the chat composer via the View Transitions API
    // (shared `concierge-input` name); plain navigate when unsupported.
    withViewTransition(() => nav('/chat', { state: { initialQuery: rawQuery } }))
  }

  return (
    <CinematicWelcome
      city={geo.city || 'mumbai'}
      initialQuery={initialQuery}
      onSubmitQuery={handleQuery}
    />
  )
}
