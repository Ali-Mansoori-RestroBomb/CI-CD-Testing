// formatDistance(km) — a human "how far" label for a pick card.
//
//   null / invalid   → null          (caller hides the row)
//   < 50 m           → "right nearby"
//   < 1 km           → "350 m away · ~5 min walk"
//   1 – 1.5 km       → "1.2 km away · ~14 min walk"
//   > 1.5 km         → "2.4 km away"   (walking no longer the obvious mode)
//
// Walk estimate ≈ 12 min/km (5 km/h, the usual city-walk pace). Returns one
// display string so the card just renders `📍 {formatDistance(km)}`.
export function formatDistance(km) {
  if (km == null || typeof km !== 'number' || !isFinite(km) || km < 0) return null
  const meters = Math.round(km * 1000)
  if (meters < 50) return 'right nearby'
  if (km < 1) {
    const walk = Math.max(1, Math.round(km * 12))
    return `${meters} m away · ~${walk} min walk`
  }
  const label = `${km.toFixed(1)} km away`
  if (km <= 1.5) return `${label} · ~${Math.round(km * 12)} min walk`
  return label
}
