// GroupNewRoute — /group/new. Create a group decision: area + occasion + the
// creator's own prefs. POST /group → { shortCode } → navigate to the group room
// and surface a share action (Web Share API → wa.me fallback).
import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { PrefsForm } from '../components/group/PrefsForm'
import { track } from '../lib/track'

// Occasion vocab — mirrors the finder's OccasionPicker keys. Brain treats
// unknown occasions as neutral, so this is a safe small set.
const OCCASIONS = [
  { key: 'friends',     label: 'with friends' },
  { key: 'date',        label: 'date' },
  { key: 'family',      label: 'family' },
  { key: 'celebration', label: 'celebration' },
]

export default function GroupNewRoute() {
  const api = useFinderAPI()
  const nav = useNavigate()
  const location = useLocation()

  // Pre-fill the area when arriving from a pick card ("👥 ask the group" passes
  // the pick's area in router state) so the form opens ready to share.
  const [area, setArea] = useState(() =>
    typeof location.state?.area === 'string' ? location.state.area : '')
  const [occasion, setOccasion] = useState('friends')
  const [prefs, setPrefs] = useState({
    username: '',
    dietary: [],
    allergens: [],
    budgetMax: '',
    mood: [],
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function shareGroup(shortCode) {
    const url = `${window.location.origin}/group/${shortCode}`
    const text = `let's decide where to eat — join my group on Restrobomb (${shortCode})`
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Restrobomb group', text, url })
        return
      } catch { /* user cancelled — fall through to wa.me fallback below is not desired on cancel */ return }
    }
    // No Web Share API → open WhatsApp with the link prefilled.
    const wa = `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`
    window.open(wa, '_blank', 'noopener')
  }

  async function submit() {
    if (!area.trim() || busy) return
    setBusy(true)
    setError(null)

    // Coerce budget to a number; drop empty so the brain doesn't see "".
    const creator = {
      username: prefs.username.trim() || undefined,
      dietary: prefs.dietary,
      allergens: prefs.allergens,
      mood: prefs.mood,
      budgetMax: prefs.budgetMax !== '' ? Number(prefs.budgetMax) : undefined,
    }

    try {
      const data = await api.post('/group', { area: area.trim(), occasion, creator })
      const shortCode = data.shortCode || data.short_code
      track('group_created', { occasion })
      // Fire-and-forget share, then route into the room.
      shareGroup(shortCode)
      nav(`/group/${shortCode}`)
    } catch (e) {
      setError(e.message || 'could not create the group. try again.')
      setBusy(false)
    }
  }

  return (
    <section className="stage flex flex-col">
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <button
          onClick={() => nav('/')}
          className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition"
        >
          ← back
        </button>
        <span className="sticker bg-magenta text-canvas" style={{ '--sticker-tilt': '2deg' }}>
          group decision
        </span>
      </header>

      <div className="relative z-10 flex-1 px-5 pt-8 pb-12 max-w-xl mx-auto w-full stagger">
        <h1 className="text-mega tight">
          decide
          <br />
          <span className="text-magenta">together</span>.
        </h1>
        <p className="mt-4 text-lead text-cream-muted max-w-md">
          set the scene, share the link, everyone adds what they want.
        </p>

        {/* Area */}
        <div className="mt-8">
          <label className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim block mb-2">
            where · area
          </label>
          <input
            type="text"
            value={area}
            onChange={(e) => setArea(e.target.value)}
            placeholder="bandra, andheri, lower parel…"
            className="w-full rounded-card bg-canvas-700 text-cream placeholder:text-cream-dim px-4 py-3 border border-acid/30 focus:border-acid focus:outline-none"
          />
        </div>

        {/* Occasion */}
        <div className="mt-6">
          <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-2">
            occasion
          </p>
          <div className="flex flex-wrap gap-2">
            {OCCASIONS.map((o) => {
              const on = occasion === o.key
              return (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setOccasion(o.key)}
                  className={[
                    'btn-pill text-caption px-3 py-1.5 border transition',
                    on
                      ? 'bg-cream text-canvas border-cream'
                      : 'bg-canvas-700 text-cream border-acid/40 hover:bg-canvas-600',
                  ].join(' ')}
                >
                  {o.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Creator's own prefs */}
        <div className="mt-8 pt-6 border-t border-canvas-600">
          <p className="font-mono text-micro uppercase tracking-[0.22em] text-cream-dim mb-4">
            ↓ your preferences
          </p>
          <PrefsForm value={prefs} onChange={setPrefs} />
        </div>

        {error && (
          <p className="mt-6 text-caption text-magenta">{error}</p>
        )}

        <div className="mt-10">
          <button
            onClick={submit}
            disabled={!area.trim() || busy}
            className="btn-pill w-full bg-cream text-canvas hover:bg-cream-200 disabled:bg-canvas-600 disabled:text-cream-dim"
          >
            {busy ? 'creating…' : 'create + share link →'}
          </button>
        </div>
      </div>
    </section>
  )
}
