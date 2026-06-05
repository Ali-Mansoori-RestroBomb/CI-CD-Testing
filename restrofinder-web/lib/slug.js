/**
 * Slug utilities for programmatic best/[cuisine]-in-[area] pages.
 * Pure JS (no React) — safe to import in Node --test.
 */

/**
 * Parse a slug like "cafe-in-bandra-west" → { cuisine: "cafe", area: "bandra west" }
 * Returns null for slugs that don't follow the [cuisine]-in-[area] pattern.
 */
export function parseBestSlug(slug) {
  const m = /^([a-z0-9]+(?:-[a-z0-9]+)*?)-in-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(slug || "");
  if (!m) return null;
  return { cuisine: m[1].replace(/-/g, " "), area: m[2].replace(/-/g, " ") };
}

/**
 * Build a canonical slug from cuisine + area strings.
 * makeBestSlug("North Indian", "Bandra West") → "north-indian-in-bandra-west"
 */
export function makeBestSlug(cuisine, area) {
  const s = (x) => String(x).toLowerCase().trim().replace(/\s+/g, "-");
  return `${s(cuisine)}-in-${s(area)}`;
}
