// Customer phone/name validation. We can't OTP-verify, but we enforce a real Indian
// mobile format (10 digits starting 6–9), tolerating +91 / leading 0 / spaces / dashes
// on input. Shared shape mirrored in client/ and customer-pwa/ (separate bundles).

export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

export function isValidPhone(raw) {
  return /^[6-9]\d{9}$/.test(normalizePhone(raw));
}

// A name is optional, but if given it must look like a name: 2–60 chars with a letter
// (Latin or Indic), not just digits/punctuation.
export function isValidCustomerName(raw) {
  const n = String(raw ?? '').trim();
  return n.length >= 2 && n.length <= 60 && /[\p{L}]/u.test(n);
}
