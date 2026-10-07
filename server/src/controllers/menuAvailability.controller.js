import MenuItem from '../models/MenuItem.js';
import Recipe from '../models/Recipe.js';
import RecipeV2 from '../models/v2/Recipe.js';
import { recomputeAvailability, emitAvailabilityChange } from '../services/stockMutator.service.js';
import { isInventoryV2 } from '../services/v2/inventoryFlag.js';
import { recomputeAvailabilityV2 } from '../services/v2/recomputeAvailability.js';

/**
 * POST /api/v1/restaurants/:restaurantId/menu/items/:itemId/availability
 * body: { available: boolean, reason?: string, until?: ISOString }
 *
 * Owner/manager action: manually toggle a dish's availability.
 * Sets availabilityMode='manual' so recompute cannot overturn the choice until reset.
 */
export async function setAvailability(req, res) {
  try {
    const { restaurantId, itemId } = req.params;
    const { available, reason, until } = req.body || {};
    if (typeof available !== 'boolean') {
      return res.status(400).json({ error: 'available (boolean) is required' });
    }
    const update = {
      isAvailable: available,
      availabilityMode: 'manual',
      manualUnavailableUntil: until ? new Date(until) : null,
      manualToggledBy: req.user?.id || null,
      manualToggledAt: new Date(),
    };
    if (!available) update.unavailableReason = reason || null;
    else update.unavailableReason = null;

    const mi = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      { $set: update },
      { new: true },
    );
    if (!mi) return res.status(404).json({ error: 'menu item not found' });

    emitAvailabilityChange(String(restaurantId), [String(itemId)], 'manual');
    res.json({ success: true, menuItem: mi });
  } catch (err) {
    console.error('[menuAvailability.setAvailability]', err.message);
    res.status(500).json({ error: 'Failed to set availability' });
  }
}

/**
 * POST /api/v1/restaurants/:restaurantId/menu/items/:itemId/availability/reset
 *
 * Flips mode back to 'auto' and triggers a recompute so stock-based availability takes over.
 */
export async function resetAvailability(req, res) {
  try {
    const { restaurantId, itemId } = req.params;
    const mi = await MenuItem.findOneAndUpdate(
      { _id: itemId, restaurantId },
      {
        $set: {
          availabilityMode: 'auto',
          manualUnavailableUntil: null,
          manualToggledBy: null,
          manualToggledAt: null,
        },
      },
      { new: true },
    );
    if (!mi) return res.status(404).json({ error: 'menu item not found' });

    // A cut-over outlet's menu is re-derived by the v2 engine — the legacy
    // Recipe + recomputeAvailability below no-ops on it anyway (the flag gate
    // inside recomputeAvailability), but never even reaches for it here so a
    // dish with no v2 recipe correctly stays as the reset above left it.
    if (await isInventoryV2(restaurantId)) {
      const recipe = await RecipeV2.findOne({ restaurantId, scope: 'item', match: String(itemId) })
        .select('lines.ingredientId')
        .lean();
      const ids = (recipe?.lines || []).map((l) => l.ingredientId);
      if (ids.length) await recomputeAvailabilityV2(restaurantId, ids);
    } else {
      const recipe = await Recipe.findOne({ menuItemId: itemId, restaurantId })
        .select('ingredients.ingredientId')
        .lean();
      const ids = recipe?.ingredients?.map((i) => String(i.ingredientId)) || [];
      if (ids.length) await recomputeAvailability(restaurantId, ids);
    }

    res.json({ success: true });
  } catch (err) {
    console.error('[menuAvailability.resetAvailability]', err.message);
    res.status(500).json({ error: 'Failed to reset availability' });
  }
}
