/**
 * Pure helpers for StaticPageEditorPage, kept out of the component so they
 * can be tested on their own.
 */

const IN_FLIGHT = new Set(['pending', 'running']);

/**
 * Where a page's preview stands. A preview is stale when the draft was saved
 * after its build started: the build read the CMS before that save.
 */
export function previewState(page, build) {
  if (!page || page.draftStatus === 'none') return 'none';
  if (!build) return 'missing';
  if (IN_FLIGHT.has(build.status)) return 'building';
  if (build.status === 'failed') return 'failed';
  const savedAt = page.draftSavedAt ? new Date(page.draftSavedAt).getTime() : null;
  const startedAt = build.startedAt ? new Date(build.startedAt).getTime() : null;
  if (savedAt !== null && startedAt !== null && savedAt > startedAt) return 'stale';
  return 'ready';
}

/** Every leaf of a content object, keyed by its path. An emptied list is one entry. */
export function flattenContent(value, path = '', out = {}) {
  if (Array.isArray(value)) {
    if (value.length === 0) out[path] = '(empty list)';
    value.forEach((item, i) => flattenContent(item, `${path}[${i}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flattenContent(child, path ? `${path}.${key}` : key, out);
  } else {
    out[path] = value;
  }
  return out;
}

/** The fields whose value differs between live and the draft, in path order of appearance. */
export function contentChanges(live, draft) {
  const a = flattenContent(live ?? {});
  const b = flattenContent(draft ?? {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((path) => a[path] !== b[path])
    .map((path) => ({ path, live: a[path], proposed: b[path] }));
}
