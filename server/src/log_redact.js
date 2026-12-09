// Redacts secrets/PII from a request path before it is written to access logs.
//
// Rules:
//  - Dyno token-in-path: segments like /dyno/<token>/ are replaced with /dyno/xxx/
//  - Query string (may carry the user's search text = PII) is dropped entirely

export function redactPath(originalUrl) {
  if (!originalUrl) return '';
  let p = String(originalUrl);
  // Drop query string — search text and other params are PII
  const q = p.indexOf('?');
  if (q !== -1) p = p.slice(0, q);
  // Mask Dyno token segment: /dyno/<token>/ becomes /dyno/***/
  p = p.replace(/\/dyno\/[^/]+/i, '/dyno/***');
  return p;
}
