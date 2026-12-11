/** Case-insensitive exact match for owner email (stored casing may vary). */
export function ownerEmailRegexExact(emailRaw) {
  const trimmed = String(emailRaw).trim();
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}$`, 'i');
}
