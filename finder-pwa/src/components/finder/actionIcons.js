// Shared lucide icon maps for card / detail action buttons + provenance stamps,
// so the concierge card and the restaurant detail page speak one icon language.
import {
  Phone, Navigation, Bike, Utensils, CalendarDays, BookOpen,
  Share2, Globe, Sparkles, Users, Gem, Flame, Heart, Coins, Star,
} from 'lucide-react'

// Action button → icon (keyed by the action's `iconKey`).
export const ACTION_ICONS = {
  call: Phone,
  directions: Navigation,
  order: Bike,
  zomato: Utensils,
  eazy: Utensils,
  reserve: CalendarDays,
  menu: BookOpen,
  share: Share2,
  website: Globe,
  story: Sparkles,
  group: Users,
}

// Provenance stamps arrive from the backend as emoji-prefixed strings
// ("🔥 famous for omakase"). Map the known prefix → a line icon and strip it,
// so the chip renders as [icon] famous for omakase. Unknown prefixes fall back
// to the raw text with no icon.
const STAMP_PREFIX = [
  ['💎', Gem], ['🔥', Flame], ['❤️', Heart], ['❤', Heart], ['🪙', Coins], ['⭐', Star],
]

export function stampParts(raw) {
  const s = String(raw || '')
  for (const [emo, Icon] of STAMP_PREFIX) {
    if (s.startsWith(emo)) return { Icon, text: s.slice(emo.length).trim() }
  }
  return { Icon: null, text: s.trim() }
}
