// VibeCard — the post-tag share artifact. Per PRD §7.C this IS the growth loop:
// every share = soft endorsement + onboarding hook for the next user.
//
// Layout: square-ish, photo backdrop with neon overlay, restaurant name in
// display face, the picked tag pinned as a sticker, "via Restrobomb" footer.
// Web Share API on mobile, clipboard fallback elsewhere.
import { Heart, Wine, Soup, Leaf, Flower2, Utensils, Gem, ThumbsDown } from 'lucide-react'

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

const TAG_LABELS = {
  date_night_win:       { label: 'date night win' },
  group_chaos_approved: { label: 'group chaos approved' },
  solo_sad_noodles:     { label: 'solo sad noodles' },
  chill_safe_bet:       { label: 'chill safe bet' },
  romantic_top_tier:    { label: 'romantic top tier' },
  brunch_goals:         { label: 'brunch goals' },
  hidden_gem:           { label: 'hidden gem' },
  overrated_skip:       { label: 'overrated, skip' },
}

export function VibeCard({ restaurant, vibeTag, onShareSuccess }) {
  const tagMeta = TAG_LABELS[vibeTag] || { label: vibeTag || 'worth going' }
  const TagIcon = TAG_ICONS[vibeTag] || null
  const url = typeof window !== 'undefined'
    ? `${window.location.origin}/r/${restaurant.slug || restaurant.finderSlug}`
    : ''

  async function share() {
    const text = `${restaurant.name} — ${tagMeta.label} (via Restrobomb)`
    if (navigator.share) {
      try {
        await navigator.share({ title: restaurant.name, text, url })
        onShareSuccess?.()
      } catch { /* user cancelled */ }
    } else {
      try {
        await navigator.clipboard.writeText(`${text}\n${url}`)
        onShareSuccess?.()
      } catch { /* ignore */ }
    }
  }

  const photoBg = restaurant.photoUrl
    ? `url("${restaurant.photoUrl}")`
    : 'linear-gradient(135deg, #ff007a 0%, #ea580c 50%, #c4ff00 110%)'

  return (
    <div className="mt-2">
      {/* The shareable artifact itself */}
      <article
        className="relative aspect-square rounded-card overflow-hidden border border-cream/10"
        style={{ animation: 'stickerIn 0.55s cubic-bezier(0.34, 1.56, 0.64, 1) both' }}
      >
        {/* Photo backdrop */}
        <div
          className="absolute inset-0 bg-cover bg-center"
          style={{ backgroundImage: photoBg, filter: 'saturate(1.15) contrast(1.05)' }}
        />
        {/* Neon overlay */}
        <span aria-hidden className="absolute inset-0" style={{
          background:
            'radial-gradient(120% 80% at 110% -10%, rgba(255,0,122,0.4), transparent 55%),' +
            'radial-gradient(100% 80% at -10% 110%, rgba(234,88,12,0.45), transparent 60%),' +
            'linear-gradient(180deg, rgba(10,10,10,0.15) 0%, rgba(10,10,10,0.65) 100%)',
        }} />
        {/* Grain */}
        <span aria-hidden className="absolute inset-0 bg-grain-dark opacity-50 mix-blend-overlay" />

        {/* Content */}
        <div className="relative h-full flex flex-col p-6">
          <span
            className="self-start sticker bg-cream text-canvas"
            style={{ '--sticker-tilt': '-3deg' }}
          >
            ● Restrobomb
          </span>

          <div className="mt-auto">
            <span
              className="sticker bg-acid text-canvas mb-4 inline-flex animate-sticker-in"
              style={{ '--sticker-tilt': '-4deg' }}
            >
              {TagIcon && <TagIcon size={11} aria-hidden />} {tagMeta.label}
            </span>
            <h3 className="display text-h1 tight leading-[0.92] text-cream">
              {restaurant.name}
            </h3>
            <p className="mt-2 text-caption font-mono uppercase tracking-[0.18em] text-cream/70">
              {restaurant.area}
            </p>
          </div>

          <p className="absolute bottom-3 right-4 text-micro font-mono uppercase tracking-[0.22em] text-cream/55">
            tonight in mumbai
          </p>
        </div>
      </article>

      {/* Share CTA */}
      <button
        onClick={share}
        className="mt-3 btn-pill w-full bg-cream text-canvas hover:bg-cream-200 shadow-glow-flame"
      >
        share this find →
      </button>
      <p className="mt-2 text-center text-caption font-mono text-cream-dim uppercase tracking-[0.18em]">
        a share = +2 to your score
      </p>
    </div>
  )
}
