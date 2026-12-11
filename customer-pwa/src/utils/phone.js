// Customer phone/name validation (mirrors server/src/utils/phone.js). We cannot
// OTP-verify, but we enforce a real Indian mobile format (10 digits starting 6-9),
// tolerating +91 / leading 0 / spaces / dashes on input.

export function normalizePhone(raw) {
  let d = String(raw ?? '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}

export function isValidPhone(raw) {
  return /^[6-9]\d{9}$/.test(normalizePhone(raw));
}

export function isValidCustomerName(raw) {
  const n = String(raw ?? '').trim();
  return n.length >= 2 && n.length <= 60 && /[\p{L}]/u.test(n);
}
