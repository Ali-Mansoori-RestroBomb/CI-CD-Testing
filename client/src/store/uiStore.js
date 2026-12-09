import { create } from 'zustand';

/**
 * Small cross-cutting UI store for shell chrome.
 *
 * `bottomNavHidden` lets a full-screen operating flow (Fast POS OrderScreen /
 * SettleSheet / running-order sheet) hide the global mobile bottom tab bar while
 * it owns the bottom of the screen with its own cart/settle bar — so the two
 * fixed bars never overlap. Pages set it on mount of the flow and clear it on exit.
 */
export const useUiStore = create((set) => ({
  bottomNavHidden: false,
  setBottomNavHidden: (v) => set({ bottomNavHidden: !!v }),
}));
