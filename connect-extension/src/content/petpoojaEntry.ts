import { resolveAutomator } from './automators/registry';
import { mountChip } from './chip/chip';
import { MSG } from '../shared/messages';
// 1
export function initContent(hostname: string): void {
  const factory = resolveAutomator(hostname);
  if (!factory) return;

  mountChip({
    onClick: () => { chrome.runtime.sendMessage({ type: MSG.SYNC_NOW }); },
  });

  window.addEventListener('focus', () => {
    chrome.runtime.sendMessage({ type: MSG.POS_TAB_FOCUSED });
  });
}

// Auto-init on load (not exercised by the unit test, which calls initContent directly).
// Guarded so importing the module in vitest (where chrome may be undefined and
// window.location.hostname is 'localhost') doesn't blow up or mount the chip.
if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && window.location?.hostname) {
  initContent(window.location.hostname);
}
