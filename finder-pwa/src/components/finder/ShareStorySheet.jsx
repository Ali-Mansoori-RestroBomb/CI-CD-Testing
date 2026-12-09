// ShareStorySheet — slide-up share UI for the 9:16 Insta-Story vibe card.
//
// Pick a vibe tag → live canvas preview → Share to Story (Web Share with a
// File) or Download PNG. Cosmetic only: NO /finder/feedback / ranking write.
//
// storyCard.js is lazy-imported (it pulls in `qrcode`) so the QR lib stays off
// the main bundle and only loads when the sheet opens.

import { useEffect, useRef, useState } from 'react'
import { track } from '../../lib/track'
import { Heart, Wine, Soup, Leaf, Flower2, Utensils, Gem, ThumbsDown, X } from 'lucide-react'

// Reused vibe vocab — same 8 tags as VibeTagPrompt (the canonical unit).
const TAG_ICONS = {
  date_night_win:       Heart,
  group_chaos_approved: Wine,
  solo_sad_noodles:     Soup,
  chill_safe_bet:       Leaf,
  romantic_top_tier:    Flower2,
  brunch_goals:         Utensils,
  hidden_gem:           Gem,
  overrated_skip:       ThumbsDown,
}

const TAGS = [
  { key: 'date_night_win',       label: 'date night win' },
  { key: 'group_chaos_approved', label: 'group chaos approved' },
  { key: 'solo_sad_noodles',     label: 'solo sad noodles' },
  { key: 'chill_safe_bet',       label: 'chill safe bet' },
  { key: 'romantic_top_tier',    label: 'romantic top tier' },
  { key: 'brunch_goals',         label: 'brunch goals' },
  { key: 'hidden_gem',           label: 'hidden gem' },
  { key: 'overrated_skip',       label: 'overrated, skip' },
]

// deriveDefault — pick a sensible starting tag from the place's ambience/vibe,
// falling back to a generic one. We match against the tag LABEL (storyCard's
// vibeOf reads the label's keywords) so the preview gradient reads right.
function deriveDefault(doc) {
  const amb = String(doc?.attributes?.ambience || doc?.occasion || '').toLowerCase()
  if (/date|romantic|romance|anniversary|couple|intimate/.test(amb)) return 'romantic top tier'
  if (/group|lively|party|bustl|social|loud/.test(amb)) return 'group chaos approved'
  if (/solo|quiet|cafe|coffee|work|calm/.test(amb)) return 'solo sad noodles'
  if (/brunch|breakfast|morning/.test(amb)) return 'brunch goals'
  if (/chill|cozy|casual|relax/.test(amb)) return 'chill safe bet'
  return TAGS[0].label
}

function downloadBlob(blob, name) {
  try {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    // give the click a tick before revoking the object URL
    setTimeout(() => URL.revokeObjectURL(url), 0)
  } catch {
    /* download blocked (rare) — nothing more we can do */
  }
}

export function ShareStorySheet({ open, onClose, doc, defaultTag }) {
  const canvasRef = useRef(null)
  const moduleRef = useRef(null) // lazily-loaded storyCard module
  const [tag, setTag] = useState(() => defaultTag || deriveDefault(doc))
  const [sharing, setSharing] = useState(false)
  const [error, setError] = useState(null)

  // Reset tag when a fresh doc / defaultTag arrives.
  useEffect(() => {
    if (open) setTag(defaultTag || deriveDefault(doc))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, doc?.slug])

  function buildOpts() {
    return {
      slug: doc?.slug,
      name: doc?.name,
      area: doc?.area,
      rating: doc?.google?.rating ?? doc?.rating,
      photoUrl: doc?.google?.photoUrls?.[0] || doc?.photoUrl || null,
      tag,
      qrUrl: typeof window !== 'undefined' ? `${window.location.origin}/r/${doc?.slug}` : '',
    }
  }

  // Lazy-load storyCard + draw the live preview, debounced, on open/tag change.
  useEffect(() => {
    if (!open || !doc) return
    let cancelled = false
    const id = setTimeout(async () => {
      try {
        if (!moduleRef.current) {
          moduleRef.current = await import('../../lib/storyCard')
        }
        if (cancelled || !canvasRef.current) return
        await moduleRef.current.render(canvasRef.current, buildOpts())
      } catch {
        // preview render is best-effort — the export path has its own fallback
      }
    }, 150)
    return () => {
      cancelled = true
      clearTimeout(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tag, doc?.slug])

  if (!open || !doc) return null

  async function ensureModule() {
    if (!moduleRef.current) moduleRef.current = await import('../../lib/storyCard')
    return moduleRef.current
  }

  async function handleShare() {
    setError(null)
    setSharing(true)
    const opts = buildOpts()
    try {
      const storyCard = await ensureModule()
      const blob = await storyCard.toBlob(opts)
      const file = new File([blob], 'restrobomb-vibe.png', { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            files: [file],
            title: doc.name,
            text: `${doc.name} — ${doc.area}`,
          })
          track('story_share', { slug: doc.slug, tag, method: 'native' })
        } catch (err) {
          // user cancelled the native share sheet → AbortError; swallow it.
          if (err?.name !== 'AbortError') throw err
        }
      } else {
        downloadBlob(blob, 'restrobomb-vibe.png')
        try { await navigator.clipboard?.writeText(opts.qrUrl) } catch { /* clipboard denied */ }
        track('story_share', { slug: doc.slug, tag, method: 'download' })
      }
    } catch {
      setError('couldn’t build the card — try Download instead.')
    } finally {
      setSharing(false)
    }
  }

  async function handleDownload() {
    setError(null)
    setSharing(true)
    try {
      const storyCard = await ensureModule()
      const blob = await storyCard.toBlob(buildOpts())
      downloadBlob(blob, 'restrobomb-vibe.png')
      track('story_share', { slug: doc.slug, tag, method: 'download' })
    } catch {
      setError('couldn’t build the card. please try again.')
    } finally {
      setSharing(false)
    }
  }

  return (
    // Backdrop — click outside closes
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share to Story"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center px-4 pb-0 sm:pb-0"
      style={{ background: 'rgba(10,10,10,0.82)', backdropFilter: 'blur(6px)', WebkitBackdropFilter: 'blur(6px)' }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose?.() }}
    >
      <div
        className="relative w-full max-w-md rounded-card px-6 pt-7 pb-7 max-h-[92vh] overflow-y-auto"
        style={{
          background: 'linear-gradient(180deg, #1c1c1c, #141414)',
          boxShadow: '0 0 0 1px rgba(255,0,122,0.30), 0 0 0 1px rgba(196,255,0,0.10) inset, 0 40px 80px -20px rgba(0,0,0,0.85)',
          animation: 'staggerIn 0.5s cubic-bezier(0.22,1,0.36,1) both',
        }}
      >
        {/* Accent glow strip */}
        <span
          aria-hidden
          className="absolute top-0 left-1/2 -translate-x-1/2 w-2/3 h-px"
          style={{ background: 'linear-gradient(90deg, transparent, #ff007a, #c4ff00, transparent)' }}
        />

        {/* Close */}
        <button
          onClick={() => onClose?.()}
          aria-label="Close"
          className="absolute top-4 right-4 w-9 h-9 flex items-center justify-center rounded-full bg-canvas-700 text-cream-muted hover:text-cream hover:bg-canvas-600 transition-colors"
        >
          <X size={18} aria-hidden />
        </button>

        <span
          className="sticker bg-cream text-canvas inline-flex mb-3"
          style={{ '--sticker-tilt': '-3deg' }}
        >
          ↑ share to story
        </span>
        <h3 className="display text-h1 tight lowercase text-cream leading-[0.92]">
          flex the find.
        </h3>

        {/* Live preview — canvas stays 1080×1920 internally, shown ~250px wide */}
        <div className="mt-5 flex justify-center">
          <canvas
            ref={canvasRef}
            data-testid="story-preview"
            aria-label="story card preview"
            className="rounded-card"
            style={{
              width: '250px',
              aspectRatio: '9 / 16',
              background: '#0a0a0a',
              boxShadow: '0 20px 50px -16px rgba(0,0,0,0.7)',
            }}
          />
        </div>

        {/* Tag chips */}
        <p className="mt-6 text-caption font-mono uppercase tracking-[0.16em] text-cream-dim">
          your vibe
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          {TAGS.map((t) => {
            const on = tag === t.label
            return (
              <button
                key={t.key}
                data-testid="story-tag"
                onClick={() => setTag(t.label)}
                aria-pressed={on}
                className={[
                  'flex items-center gap-1.5 px-3 py-2 rounded-chip text-caption font-medium lowercase tight',
                  'transition-all duration-200',
                  on ? 'bg-cream text-canvas scale-[1.03]' : 'bg-canvas-700 text-cream hover:bg-canvas-600',
                ].join(' ')}
              >
                {(() => { const Icon = TAG_ICONS[t.key]; return Icon ? <Icon size={14} strokeWidth={1.8} aria-hidden /> : null })()}
                {t.label}
              </button>
            )
          })}
        </div>

        {error && (
          <p className="mt-4 text-caption text-flame-400">{error}</p>
        )}

        {/* Actions */}
        <div className="mt-7 flex items-center gap-3">
          <button
            onClick={handleShare}
            disabled={sharing}
            className="btn-pill flex-1 bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame disabled:bg-canvas-600 disabled:text-cream-dim disabled:shadow-none"
          >
            {sharing ? 'building…' : 'share to story →'}
          </button>
          <button
            onClick={handleDownload}
            disabled={sharing}
            className="px-4 py-3 rounded-chip bg-canvas-700 text-cream hover:bg-canvas-600 text-caption font-medium lowercase disabled:opacity-50"
          >
            download
          </button>
        </div>
      </div>
    </div>
  )
}

export default ShareStorySheet
