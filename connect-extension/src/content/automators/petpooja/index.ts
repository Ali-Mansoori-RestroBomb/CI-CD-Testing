// Stub — fleshed out in Task 13
import type { Automator } from '../types';

export function createPetpoojaAutomator(): Automator {
  return {
    meta: { name: 'petpooja', version: '1.0.0' },
    detect(): boolean { return false; },
    isAuthenticated(): boolean { return false; },
    async triggerExport() { throw new Error('fallback_to_csv'); },
    destroy(): void {},
  };
}
