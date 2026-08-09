// server/src/utils/pagination.js
/**
 * One pagination contract for every superadmin list endpoint.
 *
 * Superadmin shipped with no pagination anywhere: listRestaurants returned every
 * matching row and the client rendered all of them. That was a reasonable call
 * at two restaurants and is the panel's main scaling debt now.
 *
 * Query: ?page&limit&sort   Response: { items, total, page, limit }
 */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const SORT_FIELD = /^-?[a-zA-Z][a-zA-Z0-9_.]*$/;

function positiveInt(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function parsePagination(query = {}) {
  const page = positiveInt(query.page, 1);
  const limit = Math.min(positiveInt(query.limit, DEFAULT_LIMIT), MAX_LIMIT);

  let sort = { createdAt: -1 };
  if (typeof query.sort === 'string' && SORT_FIELD.test(query.sort)) {
    sort = query.sort.startsWith('-')
      ? { [query.sort.slice(1)]: -1 }
      : { [query.sort]: 1 };
  }

  return { page, limit, skip: (page - 1) * limit, sort };
}

export function paginated(items, total, { page, limit }) {
  return { items, total, page, limit };
}
