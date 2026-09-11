/**
 * Code-integrity checks on CMS content, run by scripts/fetch-cms-snapshot.mjs.
 * Not editorial rules: they check that a value still points at something the
 * code has — a frame in public/frames/manifest.json, an illustration in ART.
 * Those values are locked in the CMS, so these can only break through a code
 * change, which is why they live on the website side (spec, "Content policy").
 *
 * Keyed by schemaKey. Each cutover wave adds the checks its pages' website
 * tests carry today (platformPages.test.js: frame ids and ART keys).
 * A check is (content, { route }) → string[].
 */

export const INTEGRITY = {};

export function integrityProblems({ route, schemaKey, content }, checks = INTEGRITY) {
  const check = Object.hasOwn(checks, schemaKey) ? checks[schemaKey] : null;
  return check ? check(content, { route }) : [];
}
