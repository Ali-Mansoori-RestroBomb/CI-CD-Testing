import { create } from 'zustand';

/**
 * Sling floor-coach bridge (two-way).
 *
 * POS → bubble: the take-order screen publishes the LIVE cart context (`coach`)
 * so the global SlingBubble can coach the operator to upsell THIS cart instead of
 * showing the generic floor signal.
 *
 * bubble → POS: the order screen registers `addHandler`; when the operator taps a
 * coach suggestion in the bubble, Sling calls it to drop the item straight into the
 * cart (one-tap action) and log the conversion. Cleared when the screen unmounts.
 *
 * coach shape: { seedName, suggestions: Array<{ menuItemId, name, price }> } | null
 * addHandler:  (suggestion) => void
 */
export const useSlingCoachStore = create((set) => ({
  coach: null,
  addHandler: null,      // (suggestion) => void  — kind:'add' → drop item into cart
  sizeUpHandler: null,   // (suggestion) => void  — kind:'sizeup' → upgrade the cart line's variant
  askedKey: null,        // which suggestion Chotu last said out loud…
  askedAt: 0,            // …and when: only then can a spoken "haan" be its answer
  markAsked: (key) => set({ askedKey: key, askedAt: Date.now() }),
  clearAsked: () => set({ askedKey: null, askedAt: 0 }),
  setCoach: (coach) => set({ coach }),
  clearCoach: () => set({ coach: null }),
  registerAddHandler: (fn) => set({ addHandler: fn }),
  clearAddHandler: () => set({ addHandler: null }),
  registerSizeUpHandler: (fn) => set({ sizeUpHandler: fn }),
  clearSizeUpHandler: () => set({ sizeUpHandler: null }),
}));
