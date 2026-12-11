/**
 * Field descriptors for page schemas (pure/schemas/). Every helper returns
 * plain data — no functions — so the server can send a schema to the editor
 * as JSON and the dashboard builds its form from it (spec, "Page schemas").
 *
 * The helpers throw on a malformed call. A schema is developer-owned code;
 * a mistake in one should stop the server at import, not surface later as a
 * form that can never be saved. 
 */
export const FIELD_TYPES = ['text', 'textarea', 'url', 'image', 'group', 'list', 'locked', 'cell'];

function positive(n, what) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`${what} must be a whole number of at least 1`);
  return n;
}
// Clean this comment (For CI/CD) 123- Re-deploy!
const isField = (f) => FIELD_TYPES.includes(f?.type);

function containsLocked(field) {
  if (field.type === 'locked') return true;
  if (field.type === 'group') return Object.values(field.fields).some(containsLocked);
  if (field.type === 'list') return containsLocked(field.item);
  return false;
}

function containsFixed(field) {
  if (field.type === 'group') return Object.values(field.fields).some(containsFixed);
  if (field.type === 'list') return field.fixed === true || containsFixed(field.item);
  return false;
}

export function text({ max = 200, optional = false } = {}) {
  return { type: 'text', max: positive(max, 'text max'), optional: optional === true };
}

export function textarea({ max = 2000, optional = false } = {}) {
  return { type: 'textarea', max: positive(max, 'textarea max'), optional: optional === true };
}

/** An internal path (/…) or an https:// address. */
export function url({ optional = false } = {}) {
  return { type: 'url', optional: optional === true };
}

/** An https:// address, set through the dashboard's existing upload path. */
export function image({ optional = false } = {}) {
  return { type: 'image', optional: optional === true };
}

export function group(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
    throw new Error('group() needs an object of at least one field');
  }
  for (const [key, field] of Object.entries(fields)) {
    if (!isField(field)) throw new Error(`group field "${key}" is not a field descriptor`);
  }
  return { type: 'group', fields };
}

/**
 * `fixed: true` locks length and order: editors change wording only, and
 * each item is matched to the live item at the same position. A free list
 * (add, remove, reorder) whose items point at code must key them on a
 * locked field directly on the item — the validator matches draft items to
 * live ones by it — so a locked field any deeper is refused here.
 *
 * A fixed list cannot sit inside a free list at all: its length is held to
 * its live counterpart, and a row an editor adds to a free list has none —
 * nothing would check it, and the form could never fill it.
 */
export function list({ item, min = 0, max = null, fixed = false } = {}) {
  if (!isField(item)) throw new Error('list() needs an item descriptor');
  if (!Number.isInteger(min) || min < 0) throw new Error('list min must be a whole number of at least 0');
  if (max !== null && (!Number.isInteger(max) || max < Math.max(min, 1))) {
    throw new Error('list max must be a whole number no smaller than min');
  }
  if (fixed !== true) {
    const deeper = item.type === 'group'
      ? Object.values(item.fields).some((f) => f.type !== 'locked' && containsLocked(f))
      : item.type === 'list' && containsLocked(item);
    if (deeper) {
      throw new Error('In a free list, a locked field must sit directly on the item: nothing deeper can be matched to its live value');
    }
    if (containsFixed(item)) {
      throw new Error('A fixed list cannot sit inside a free list: its length is held to the live page, and a row added to a free list has no live counterpart');
    }
  }
  return { type: 'list', item, min, max, fixed: fixed === true };
}

/** Any JSON value the code owns (an id, an art key, a frame). Shown, never edited. */
export function locked() {
  return { type: 'locked' };
}

/**
 * One cell of a comparison table: true (included), false (not included) or a
 * short amount such as "Up to 10" or "Unlimited".
 */
export function cell({ max = 30 } = {}) {
  return { type: 'cell', max: positive(max, 'cell max') };
}
