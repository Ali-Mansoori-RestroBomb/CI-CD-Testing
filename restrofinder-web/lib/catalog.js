/**
 * catalog.js — build-time Mongo read for programmatic best/[slug] pages.
 * Only runs at Next.js build (SSG), never in the browser.
 *
 * SEED_COMBOS chosen from live catalog exploration (2026-06-05):
 * - "Biryani" in "Bandra West" has only 1 active doc tagged "Biryani restaurant";
 *   replaced with "North Indian" (13 docs) which covers the same craving with real picks.
 * - All other combos verified ≥12 docs with genuine_love in the live catalog.
 */

import { MongoClient } from "mongodb";

let _client;
let _closeRegistered = false;

async function getDb() {
  if (!_client) {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
      throw new Error("MONGODB_URI is required to build RestroFinder's programmatic pages");
    }
    _client = new MongoClient(uri);
    await _client.connect();
    // Ensure the connection closes when the Next.js build process exits,
    // preventing the process from hanging after static generation completes.
    if (!_closeRegistered) {
      _closeRegistered = true;
      process.on("exit", () => {
        // Synchronous close attempt on exit (best-effort)
        try { _client?.close(true); } catch (_) {}
      });
      // Also handle SIGTERM/SIGINT gracefully
      const graceful = async () => {
        try { if (_client) await _client.close(); } catch (_) {}
        process.exit(0);
      };
      process.once("SIGTERM", graceful);
      process.once("SIGINT", graceful);
    }
  }
  return _client.db();
}

export async function closeDb() {
  if (_client) {
    await _client.close();
    _client = null;
  }
}

/**
 * The curated (cuisine, area) combos Phase 1 ships as real pages.
 * Each combo must have ≥5 active docs with genuine_love in the catalog.
 *
 * NOTE: "Biryani" swapped to "North Indian" for Bandra West — the catalog
 * tags biryani specialists as "Biryani restaurant" cuisine, but Bandra West
 * only has 1 such doc. "North Indian" returns 13 real picks there.
 */
export const SEED_COMBOS = [
  { cuisine: "North Indian", area: "Bandra West" },
  { cuisine: "Cafe", area: "Bandra West" },
  { cuisine: "Chinese", area: "Andheri West" },
  { cuisine: "Pizza", area: "Bandra West" },
  { cuisine: "South Indian", area: "Matunga" },
];

/**
 * topPicks — fetch and rank restaurants for a cuisine × area combo.
 * Returns up to `limit` picks, sorted by genuine_love + gem_signal (descending).
 *
 * Area regex: splits on spaces and joins with .* so "Bandra West" matches
 * "Bandra West", "Bandra (West", "Bandra (West)", "Bandra west", etc.
 * Cuisine regex: same pattern — "South Indian" matches "South Indian restaurant".
 */
export async function topPicks(cuisine, area, limit = 12) {
  if (process.env.RESTROFINDER_SKIP_CATALOG === "1") return [];

  const d = await getDb();
  const rx = (s) => new RegExp(s.split(" ").join(".*"), "i");

  const docs = await d
    .collection("finderrestaurants")
    .find({
      city: "mumbai",
      status: "active",
      area: rx(area),
      cuisines: { $elemMatch: { $regex: rx(cuisine) } },
      "attributes.genuine_love": { $exists: true },
    })
    .limit(200)
    .toArray();

  return docs
    .map((x) => ({
      name: x.name,
      area: x.area,
      slug: x.finderSlug,
      rating: x.sources?.google?.rating || null,
      love: x.attributes?.genuine_love || 0,
      gem: x.attributes?.gem_signal || 0,
      dish: x.attributes?.must_try_dish || (x.attributes?.signature_dishes || [])[0] || null,
    }))
    .sort((a, b) => b.love + b.gem - (a.love + a.gem))
    .slice(0, limit);
}
