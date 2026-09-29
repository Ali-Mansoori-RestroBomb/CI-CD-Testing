/**
 * Format a stock quantity for display — the one copy for every v2 screen.
 *
 * 3 decimal places, not 2: the server rounds every stock figure to 3 decimals
 * (round3() in stockLedger.service.js and stockActions.controller.js — see
 * `Ingredient.stock === Σ(StockLog.quantity)`, the ledger invariant, which is
 * itself kept at 3-decimal precision). A 2-decimal formatter silently rounds
 * a real, server-held figure — 0.125 kg reads "0.13" — which is exactly how
 * the same ingredient showed two different numbers on two different sheets
 * before this file existed (0.125 on Produce, which already used 3 decimals,
 * 0.13 everywhere else, which used 2).
 */
export const fmt = (n) => {
  const v = Number(n) || 0;
  return Number.isInteger(v) ? String(v) : Number(v.toFixed(3)).toString();
};
