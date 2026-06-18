// 2-digit state code + 10-char PAN + entity code + literal 'Z' + checksum
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

/**
 * Validates an Indian GSTIN (15-char format).
 * Format: 2-digit state + 10-char PAN + entity code + 'Z' + checksum.
 * @param {unknown} s - the candidate string
 * @returns {boolean} true if `s` is a syntactically valid GSTIN
 */
export function isValidGstin(s) {
  if (typeof s !== 'string') return false;
  return GSTIN_REGEX.test(s);
}
