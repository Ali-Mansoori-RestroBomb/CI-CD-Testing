// server/src/utils/pagination.js
/**
 * One pagination contract for every superadmin list endpoint.
 *
 * Superadmin shipped with no pagination anywhere: listRestaurants returned every
 * matching row and the client rendered all of them. That was a reasonable call
 * at two restaurants and is the panel's main scaling debt now.
 *
 * Query: ?page&limit&sort   Response: { items, total, page, limit }
 * Sort fields are pattern-checked and sanitized before reaching Mongo.
 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_PAGE = 1000;
const MAX_SORT_FIELD_LENGTH = 64;
const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype']);
const SEGMENT_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*$/;

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function validateSortField(field) {
  // Must be a string, under 64 chars, and pass per-segment validation
  if (typeof field !== 'string' || field.length > MAX_SORT_FIELD_LENGTH) {
    return null;
  }

  // Strip optional leading '-' for direction indicator
  const isDescending = field.startsWith('-');
  const fieldName = isDescending ? field.slice(1) : field;

  // Split on '.' and validate each segment
  const segments = fieldName.split('.');
  for (const segment of segments) {
    if (!SEGMENT_PATTERN.test(segment) || RESERVED_NAMES.has(segment)) {
      return null;
    }
  }

  return { field: fieldName, direction: isDescending ? -1 : 1 };
}

export function parsePagination(query) {
  // Handle null/undefined/non-object gracefully
  const q = (query && typeof query === 'object') ? query : {};

  const page = Math.min(positiveInt(q.page, 1), MAX_PAGE);
  const limit = Math.min(positiveInt(q.limit, DEFAULT_LIMIT), MAX_LIMIT);

  let sort = { createdAt: -1 };
  const validated = validateSortField(q.sort);
  if (validated) {
    sort = { [validated.field]: validated.direction };
  }

  return { page, limit, skip: (page - 1) * limit, sort };
}

export function paginated(items, total, { page, limit }) {
  return { items, total, page, limit };
}
