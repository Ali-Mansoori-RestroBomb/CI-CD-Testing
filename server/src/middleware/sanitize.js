const MAX_DEPTH = 5;

/**
 * Recursively strip MongoDB operator-style keys from an object to prevent NoSQL injection.
 * Removes keys that start with '$' or contain '.'.
 * @param {object} obj - Request body or nested object
 * @param {number} depth - Current recursion depth (cap at MAX_DEPTH)
 * @returns {object} Sanitized copy
 */
function clean(obj, depth = 0) {
  if (depth > MAX_DEPTH || obj == null) return obj;
  if (Array.isArray(obj)) {
    return obj.map((item) => clean(item, depth + 1));
  }
  if (typeof obj === 'object') {
    const out = {};
    for (const [key, value] of Object.entries(obj)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      out[key] = clean(value, depth + 1);
    }
    return out;
  }
  return obj;
}

/** Middleware: set req.body to a sanitized copy (strips $ and '.' keys). */
export function sanitizeBody(req, res, next) {
  if (req.body != null && typeof req.body === 'object') {
    req.body = clean(req.body);
  }
  next();
}
