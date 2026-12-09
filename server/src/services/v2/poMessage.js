const round3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function qtyText(line) {
  const size = Number(line.packSize) > 0 ? Number(line.packSize) : null;
  const q = round3(line.orderedQty);
  if (size && line.purchaseUnit) {
    const packs = round3(q / size);
    if (Number.isInteger(packs)) return `${packs} ${line.purchaseUnit} (${q} ${line.unit})`;
  }
  return `${q} ${line.unit}`;
}

/**
 * The order as a vendor reads it: plain text, one line per item, packs where
 * the vendor sells in packs. No prices. The vendor quotes the price and the
 * owner records it on receipt (Part B spec §4.4).
 */
export function poMessageText({ restaurantName, poNumber, lines, notes }) {
  const out = [`Order ${poNumber} from ${restaurantName}`, ''];
  for (const l of lines) out.push(`• ${l.name} — ${qtyText(l)}`);
  if (notes) out.push('', `Note: ${notes}`);
  out.push('', 'Please reply to confirm and share the delivery date.');
  return out.join('\n');
}

/** Same rules as normalizeWaPhone in client/src/pages/owner/inventory/OrderSupplies.jsx. */
export function normalizeWaPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 10) return null;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function waLink(phone, text) {
  const n = normalizeWaPhone(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

export function mailtoLink(email, subject, text) {
  if (!email) return null;
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
