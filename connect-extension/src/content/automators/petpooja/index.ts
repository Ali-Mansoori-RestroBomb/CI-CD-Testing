import type { Automator, ExportRequest } from '../types';
import type { ExportEnvelope } from '../../../shared/types';
import { SELECTORS, firstMatch } from './selectors';

export function createPetpoojaAutomator(): Automator {
  return {
    meta: { name: 'petpooja', version: '1.0.0' },

    detect(): boolean {
      return firstMatch(SELECTORS.exportArea) !== null;
    },

    isAuthenticated(): boolean {
      if (firstMatch(SELECTORS.loginForm)) return false;
      return firstMatch(SELECTORS.userMenu) !== null;
    },

    async triggerExport(_req: ExportRequest): Promise<ExportEnvelope[]> {
      // TODO(petpooja-dom): implemented against the real DOM on Day 1 of execution.
      // Until then this throws a typed "needs live DOM" signal so the worker falls
      // back to the CSV-upload path and reports telemetry.
      throw new Error('fallback_to_csv');
    },

    destroy(): void {},
  };
}
