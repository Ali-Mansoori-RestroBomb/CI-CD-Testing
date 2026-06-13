// FinderRoute — TWO entry modes:
//   A) /find?q=...  → fire /recommend immediately, skip structured intake
//   B) /find        → step through occasion → budget → area → submit
// Both arrive at the same result UI with RefineDeck for shuffle/nudges.

import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Check } from 'lucide-react'
import { useFinderSession } from '../context/FinderSessionContext'
import { useRecommend } from '../hooks/useRecommend'
import { OccasionPicker } from '../components/finder/OccasionPicker'
import { BudgetSlider } from '../components/finder/BudgetSlider'
import { AreaInput } from '../components/finder/AreaInput'
import { RecommendationCard } from '../components/finder/RecommendationCard'
import { ResultRail } from '../components/finder/ResultRail'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { finderStorage } from '../storage/finderStorage'
import { RefineDeck } from '../components/finder/RefineDeck'
import { track } from '../lib/track'

const STEPS = [
  { id: 'occasion', n: '2 / 4', label: 'occasion', accent: 'magenta' },
  { id: 'budget',   n: '3 / 4', label: 'budget',   accent: 'flame' },
  { id: 'area',     n: '4 / 4', label: 'where',    accent: 'cyan' },
]

export default function FinderRoute() {
  const { state, dispatch } = useFinderSession()
  const { recommend } = useRecommend()
  const api = useFinderAPI()
  // Trip-tier rail fetched on the widen tap; cleared when a new search lands.
  const [tripRec, setTripRec] = useState(null)
  // Extra picks appended by the show-more card; cleared with each new search.
  const [morePicks, setMorePicks] = useState([])
  const nav = useNavigate()
  const [params] = useSearchParams()
  const directQuery = params.get('q')

  // Initial step depends on entry mode
  const [step, setStep] = useState(
    directQuery ? 'loading'
      : state.draft.occasion ? 'budget'
      : 'occasion'
  )

  // Direct-query entry: fire /recommend on mount
  useEffect(() => {
    if (directQuery) {
      recommend(directQuery).then((data) => {
        setStep(data ? 'result' : 'error')
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directQuery])

  // Structured-flow submit: build phrase, recommend, advance to result
  async function submit() {
    setStep('loading')
    const moodPhrase = state.draft.mood.length ? `${state.draft.mood.join(' ')} ` : ''
    const occPhrase = state.draft.occasion || ''
    const areaPhrase = state.draft.area ? ` in ${state.draft.area}` : ''
    const budgetPhrase =
      state.draft.budget === 'value' ? ' under 500' :
      state.draft.budget === 'mid'   ? ' under 1500' : ' premium'
    const raw = `${moodPhrase}${occPhrase}${areaPhrase}${budgetPhrase}`.trim()
    const data = await recommend(raw, { area: state.draft.area })
    setStep(data ? 'result' : 'error')
  }

  // Refine-deck or shuffle: rerun with an appended modifier
  async function refine(newQuery) {
    setTripRec(null)   // a new search invalidates the previous trip rail
    setMorePicks([])
    setStep('loading')
    const data = await recommend(newQuery)
    setStep(data ? 'result' : 'error')
  }

  // ─────────────────────────────────────── RESULT
  if (step === 'result' && state.recommendation) {
    const rawQ = state.draft.rawQuery || ''
    const echo = rawQ.length > 56 ? rawQ.slice(0, 54).trim() + '…' : rawQ
    const rec = state.recommendation
    const isNoMatch = !rec.pick && rec.no_match
    const area = state.draft.area || rec.pick?.area || null   // query_struct stripped from response (EXPOSURE-1)

    return (
      <section className="stage flex flex-col">
        <header className="relative z-10 px-5 pt-4 flex items-center justify-between">
          <button
            onClick={() => { dispatch({ type: 'RESET' }); nav('/') }}
            className="min-h-[44px] px-1 -mx-1 text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition flex items-center"
          >
            ← start over
          </button>
          {isNoMatch ? (
            <span
              className="sticker bg-magenta text-canvas"
              style={{ '--sticker-tilt': '-4deg' }}
            >
              <AlertTriangle size={10} aria-hidden /> honest result
            </span>
          ) : (
            <span
              className="sticker bg-acid text-canvas"
              style={{ '--sticker-tilt': '4deg' }}
            >
              <Check size={10} aria-hidden /> found one
            </span>
          )}
        </header>

        <div className="relative z-10 flex-1 px-5 pt-3 pb-10 max-w-xl mx-auto w-full">
          {/* Compressed query echo — small, top, contextual */}
          <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-1 px-1">
            {isNoMatch ? '↓ your search · for' : '↓ your spot · for'}
          </p>
          <p className="font-mono text-caption text-cream mb-5 px-1 leading-snug truncate">
            &ldquo;{echo}&rdquo;
          </p>

          {isNoMatch ? (
          <RecommendationCard
            pick={rec.pick}
            why={rec.why}
            confidence={rec.confidence}
            valueIntent={rec.valueIntent}
            onTag={() => {
              if (!rec.pick) return
              track('im_going', { restaurantId: rec.pick.slug, area, recId: rec.recId })
              nav(`/r/${rec.pick.slug}`, { state: { recId: rec.recId, why: rec.why } })
            }}
            onShowAnother={() => {
              track('show_another', { restaurantId: rec.pick?.slug, area })
              refine(`${state.draft.rawQuery} — show me a different option`)
            }}
            noMatch={rec.no_match}
            alternatives={rec.alternatives}
            rawQuery={state.draft.rawQuery}
            area={area}
            onRefine={() => {
              track('refine_used', { kind: 'edit', area })
              // Send the user back home with their query prefilled so they
              // can edit + retry. We stash the query on the draft state.
              nav(`/?q=${encodeURIComponent(state.draft.rawQuery || '')}`)
            }}
            onShowLiveliest={() => {
              track('refine_used', { kind: 'liveliest', area })
              // Re-fire with a looser, lively-spot query — drops the
              // dish/activity tokens so the matcher is in loose mode.
              const loose = area
                ? `liveliest spots in ${area}`
                : 'liveliest spots nearby'
              refine(loose)
            }}
            onPickAlternative={(alt) => {
              track('alternative_clicked', { restaurantId: alt.slug, area })
              nav(`/r/${alt.slug}`, { state: { recId: rec.recId } })
            }}
          />
          ) : (
            <>
              {/* v3 rail (spec §5.1): ALL results as full cards, hero first.
                  Honest tier heading; widen CTA fetches the trip tier on tap. */}
              <ResultRail
                picks={[rec.pick, ...(rec.backups || []), ...morePicks].filter(Boolean)}
                onMore={async () => {
                  track('refine_used', { kind: 'show_more', area })
                  const onRail = [rec.pick, ...(rec.backups || []), ...morePicks]
                    .filter(Boolean).map((p) => p.slug)
                  const data = await api.post('/recommend', {
                    rawQuery: state.draft.rawQuery,
                    context: { area: state.draft.area || undefined },
                    sessionId: finderStorage.getSessionId(),
                    excludeSlugs: onRail.slice(0, 30),
                  })
                  const fresh = [data?.pick, ...(data?.backups || [])]
                    .filter(Boolean)
                    .filter((p) => p.slug && !onRail.includes(p.slug))
                  setMorePicks((mp) => [...mp, ...fresh])
                  return fresh.length   // CTA card owns loading/empty/error UI
                }}
                tierLabel={(() => {
                  const t = rec.tierInfo?.tier
                  const a = rec.tierInfo?.area
                  if (!t) return undefined
                  if (t === 'trip') return 'worth the trip'
                  if (t === 'nearby') return a ? `near ${a}` : 'nearby'
                  return a ? `right here in ${a}` : 'right here'
                })()}
                widenAvailable={!!rec.widenAvailable && !tripRec}
                onWiden={async () => {
                  track('refine_used', { kind: 'widen', area })
                  const data = await api.post('/recommend', {
                    rawQuery: state.draft.rawQuery,
                    context: { area: state.draft.area || undefined },
                    sessionId: finderStorage.getSessionId(),
                    widen: 1,
                  })
                  setTripRec(data?.pick ? data : { empty: true })
                  return data?.pick ? 1 + (data.backups?.length || 0) : 0
                }}
                onReject={(p) => {
                  track('refine_used', { kind: 'not_this', area })
                  refine(`${state.draft.rawQuery} — show me a different option, not ${p.name}`)
                }}
                source="find"
              />
              {tripRec?.pick && (
                <div className="mt-6">
                  <ResultRail
                    picks={[tripRec.pick, ...(tripRec.backups || [])].filter(Boolean)}
                    tierLabel="worth the trip"
                    onReject={(p) => {
                      track('refine_used', { kind: 'not_this', area })
                    }}
                    source="find-widen"
                  />
                </div>
              )}
              {tripRec?.empty && (
                <p className="mt-4 font-mono text-micro uppercase tracking-[0.18em] text-cream-dim">
                  nothing further out is genuinely worth the trip for this.
                </p>
              )}
            </>
          )}

          {/* Relaxation transparency (audit M3): tell the user which
              constraints we loosened to surface this pick. Area is never
              relaxed, so this is always honest about budget/seating/etc. */}
          {!isNoMatch && rec.relaxed?.length > 0 && (
            <div
              className="mt-5 rounded-2xl bg-canvas-700 px-4 py-3"
              style={{ border: '1px solid rgba(255,122,0,0.3)' }}
            >
              <p className="font-mono text-micro uppercase tracking-[0.18em] text-flame mb-1">
                ↪ we widened your search to find this
              </p>
              <p className="text-caption text-cream-muted">{rec.relaxed.join(' · ')}</p>
            </div>
          )}

          {!isNoMatch && (
            <>
              <RefineDeck
                baseQuery={state.draft.rawQuery}
                onRefine={(q) => { track('refine_used', { kind: 'deck', area }); refine(q) }}
              />

{/* backups now ride in the ResultRail above (spec §5.1) */}

              {/* Honourable mentions (audit M3): close near-misses + why they
                  didn't win, each tappable through to the detail page. */}
              {rec.near_miss?.length > 0 && (
                <div className="mt-7">
                  <p className="font-mono text-micro uppercase tracking-[0.22em] text-cream-dim mb-3">
                    ↓ also worth a look
                  </p>
                  <div className="flex flex-col gap-2">
                    {rec.near_miss.map((nm) => (
                      <button
                        key={nm.slug}
                        onClick={() => {
                          track('near_miss_clicked', { restaurantId: nm.slug, area })
                          nav(`/r/${nm.slug}`, { state: { recId: rec.recId } })
                        }}
                        className="text-left rounded-2xl bg-canvas-700 px-4 py-3 hover:bg-canvas-600 transition min-h-[44px]"
                      >
                        <p className="text-cream">
                          {nm.name}
                          {nm.area && <span className="text-cream-dim text-caption"> · {nm.area}</span>}
                        </p>
                        {nm.would_match_if && (
                          <p className="font-mono text-micro text-cream-dim mt-0.5">
                            would fit if · {nm.would_match_if}
                          </p>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    )
  }

  // ─────────────────────────────────────── LOADING
  if (step === 'loading') {
    return (
      <section className="stage flex flex-col items-center justify-center px-5">
        <div className="relative">
          <span
            aria-hidden
            className="absolute inset-0 bg-flame rounded-full animate-glow-pulse"
            style={{ width: 220, height: 220, left: '50%', top: '50%', transform: 'translate(-50%,-50%)' }}
          />
          <div className="relative text-center stagger">
            <p className="text-mega display tight">
              thinking<span className="text-magenta animate-pulse">...</span>
            </p>
            <p className="mt-4 text-caption font-mono uppercase tracking-[0.2em] text-cream-muted">
              reading reviews · matching mood · ranking 3,500 spots
            </p>
          </div>
        </div>
      </section>
    )
  }

  // ─────────────────────────────────────── ERROR
  if (step === 'error') {
    return (
      <section className="stage flex flex-col items-center justify-center px-5 text-center">
        <p className="text-mega display tight text-magenta">oof.</p>
        <p className="mt-3 text-lead text-cream-muted max-w-sm">
          {state.error || 'something went wrong on our end.'}
        </p>
        <button
          onClick={() => nav('/')}
          className="btn-pill mt-8 bg-cream text-canvas hover:bg-cream-200"
        >
          try again →
        </button>
      </section>
    )
  }

  // ─────────────────────────────────────── INTAKE (structured fallback)
  const cur = STEPS.find(s => s.id === step) || STEPS[0]
  const accentColor =
    cur.accent === 'magenta' ? 'text-magenta' :
    cur.accent === 'flame'   ? 'text-flame'   :
    cur.accent === 'cyan'    ? 'text-cyan'    : 'text-cream'
  const stickerBg =
    cur.accent === 'magenta' ? 'bg-magenta' :
    cur.accent === 'flame'   ? 'bg-flame'   :
    cur.accent === 'cyan'    ? 'bg-cyan'    : 'bg-cream'

  return (
    <section className="stage flex flex-col">
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <button
          onClick={() => {
            if (step === 'budget')    setStep('occasion')
            else if (step === 'area') setStep('budget')
            else                       nav('/')
          }}
          className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition"
        >
          ← back
        </button>
        <span
          className={`sticker ${stickerBg} text-canvas`}
          style={{ '--sticker-tilt': '2deg' }}
        >
          step {cur.n} · {cur.label}
        </span>
      </header>

      <div className="relative z-10 flex-1 flex flex-col px-5 pt-8 max-w-xl mx-auto w-full stagger">
        {step === 'occasion' && (
          <>
            <h1 className="text-mega tight">
              what&apos;s the
              <br />
              <span className={accentColor}>occasion</span>?
            </h1>
            <p className="mt-4 text-lead text-cream-muted max-w-md">
              pick one. <span className="annotated text-acid">we&apos;ll match the vibe.</span>
            </p>
            <div className="mt-8">
              <OccasionPicker
                value={state.draft.occasion}
                onChange={(o) => {
                  dispatch({ type: 'SET_OCCASION', occasion: o })
                  setTimeout(() => setStep('budget'), 250)
                }}
              />
            </div>
          </>
        )}

        {step === 'budget' && (
          <>
            <h1 className="text-mega tight">
              how much
              <br />
              <span className={accentColor}>per head</span>?
            </h1>
            <p className="mt-4 text-lead text-cream-muted max-w-md">
              rough is fine. <span className="annotated text-magenta">we&apos;ll be honest.</span>
            </p>
            <div className="mt-8">
              <BudgetSlider
                value={state.draft.budget}
                onChange={(b) => {
                  dispatch({ type: 'SET_BUDGET', budget: b })
                  setTimeout(() => setStep('area'), 250)
                }}
              />
            </div>
          </>
        )}

        {step === 'area' && (
          <>
            <h1 className="text-mega tight">
              where in
              <br />
              <span className={accentColor}>mumbai</span>?
            </h1>
            <p className="mt-4 text-lead text-cream-muted max-w-md">
              area, landmark, or use your location.
            </p>
            <div className="mt-8">
              <AreaInput
                value={state.draft.area}
                onChange={(a) => dispatch({ type: 'SET_AREA', area: a })}
                onUseLocation={() => { /* future: reverse geocode */ }}
              />
            </div>
            <div className="mt-auto pt-10 pb-8">
              <button
                onClick={submit}
                disabled={!state.draft.area || state.loading}
                className="btn-pill w-full bg-cream text-canvas hover:bg-cream-200 disabled:bg-canvas-600 disabled:text-cream-dim"
              >
                find me one place →
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
