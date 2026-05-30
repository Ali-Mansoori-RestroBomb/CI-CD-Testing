// Pure: turn a bookingUrls object into the card's action-row buttons.
// Mirrors the detail page's action sheet (RestaurantRoute.jsx) but trimmed to
// the three a diner wants inline: Call, Directions, Zomato. Null URLs → hidden.
export function buildCardActions(bk = {}) {
  const out = []
  if (bk.tel) out.push({ key: 'call', ev: 'action_call', href: bk.tel, label: '☎ Call' })
  const dir = bk.directions || bk.google_maps
  if (dir) out.push({ key: 'dir', ev: 'action_directions', href: dir, ext: true, label: '🧭 Directions' })
  const zomato = bk.zomato || bk.zomato_search
  if (zomato) out.push({ key: 'zomato', ev: 'action_zomato', href: zomato, ext: true, label: '🍽 Zomato' })
  return out
}
