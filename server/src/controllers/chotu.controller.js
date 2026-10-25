// Chotu notes. B1.3 adds the notes API here; the tier probe comes first so the
// client can decide what to render before it asks for anything else.

/** GET /restaurants/:restaurantId/chotu/tier — `requireChotu` has already resolved it. */
export function getTier(req, res) {
  res.json({ tier: req.chotuTier });
}
