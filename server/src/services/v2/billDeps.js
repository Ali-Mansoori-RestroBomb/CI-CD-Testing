// Every I/O edge of supplier bills goes through this object so tests can
// replace it (ESM exports cannot be stubbed; object properties can) — the same
// seam menu extraction uses.
import { putPublicObject } from '../storage.service.js';
import { extractBill } from './invoiceExtract.js';
import { checkAndIncrementBudget, checkAndIncrement } from '../claudeBudget.js';

export const billDeps = {
  extract: (files) => extractBill(files),
  putObject: (args) => putPublicObject(args),
  fetchBytes: async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`fetch ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
  /** Per-restaurant daily Claude budget, then the global cap (spec §6.2). */
  checkBudget: async (restaurantId, planTier) => {
    const b = await checkAndIncrementBudget(restaurantId, planTier || 'starter');
    if (!b.allowed) return false;
    return checkAndIncrement();
  },
};
