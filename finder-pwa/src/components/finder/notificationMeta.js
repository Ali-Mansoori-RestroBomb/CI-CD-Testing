// Notification type → icon + accent colour, shared by the toaster and the centre.
import { Users, Star, Sparkles, Bell, MapPin } from 'lucide-react'

const MAP = {
  group:    { Icon: Users,    accent: '#ff007a' },   // group decisions
  activity: { Icon: Star,     accent: '#c4ff00' },   // your own actions (tag +1, etc.)
  reengage: { Icon: Sparkles, accent: '#ea580c' },   // come-back nudges
  place:    { Icon: MapPin,   accent: '#00d9ff' },   // saved-place updates
  info:     { Icon: Bell,     accent: '#00d9ff' },
}

export function typeMeta(type) { return MAP[type] || MAP.info }

export function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return 'just now'
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24); return `${d}d ago`
}
