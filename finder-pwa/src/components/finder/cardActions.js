// Pure: turn a bookingUrls object into the card's action-row buttons.
// Mirrors the detail page's action sheet (RestaurantRoute.jsx) but trimmed to
// the three a diner wants inline: Call, Directions, Zomato. Null URLs → hidden.
// Each action carries an `iconKey` (→ lucide icon via actionIcons.ACTION_ICONS)
// and a clean, emoji-free `label`.
export function buildCardActions(bk = {}) {
  const out = []
  if (bk.tel) out.push({ key: 'call', ev: 'action_call', href: bk.tel, iconKey: 'call', label: 'Call' })
  const dir = bk.directions || bk.google_maps
  if (dir) out.push({ key: 'dir', ev: 'action_directions', href: dir, ext: true, iconKey: 'directions', label: 'Directions' })
  // Ground-truth Google "Order online" deep-link — highest-value inline action.
  // Null when absent, so the button only renders when a real link exists.
  if (bk.order_online) out.push({ key: 'order', ev: 'action_order_online', href: bk.order_online, ext: true, iconKey: 'order', label: 'Order' })
  const zomato = bk.zomato || bk.zomato_search
  if (zomato) out.push({ key: 'zomato', ev: 'action_zomato', href: zomato, ext: true, iconKey: 'zomato', label: 'Zomato' })
  return out
}
