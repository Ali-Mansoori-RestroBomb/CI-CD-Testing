import mongoose from 'mongoose';
import MenuItem from '../../../models/MenuItem.js';
import Restaurant from '../../../models/Restaurant.js';
import { warmTts } from '../tts.instance.js';
import { makeMenuPrerender } from './prerenderMenu.js';

/**
 * Composition root for the F5 menu pre-render. Only stores on the server draft
 * (`flags.posVoiceServerDraft`) are rendered: those are the only ones whose
 * captains hear a per-dish ack.
 */
const prerender = makeMenuPrerender({
  loadMenu: (rid) => MenuItem.find({ restaurantId: rid }).select('name priceVariants').lean(),
  isEnabled: async (rid) => {
    if (mongoose.connection.readyState !== 1) return false;
    const r = await Restaurant.findById(rid).select('flags.posVoiceServerDraft').lean();
    return r?.flags?.posVoiceServerDraft === true;
  },
  warm: warmTts,
});

const quietly = (p) => { p.catch((err) => console.warn('[chotu-prerender] failed:', err.message)); };

/** Fire and forget — never awaited on a request path. */
export function prerenderMenuInBackground(restaurantId) {
  quietly(prerender.menu(restaurantId));
}

/** Fire and forget — a dish just added or renamed. */
export function prerenderDishesInBackground(restaurantId, items) {
  quietly(prerender.dishes(restaurantId, items));
}
