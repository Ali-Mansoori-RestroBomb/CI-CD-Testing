export function normalizePhone(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

/**
 * Every stored form an Indian number may sit under: the Marketing Kit writes bare
 * 10 digits, POS/settle consent writes 91-prefixed. Use with `$in` on lookups.
 */
export function phoneVariants(phone) {
  const p = normalizePhone(phone);
  if (p.length === 12 && p.startsWith('91')) return [p, p.slice(2)];
  return [p];
}
