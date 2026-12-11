import type { AutomatorFactory } from './types';

const REGISTRY: Record<string, AutomatorFactory> = {
  'petpooja.com': () => import('./petpooja').then((m) => m.createPetpoojaAutomator()),
};

export function resolveAutomator(hostname: string): AutomatorFactory | null {
  for (const [domain, factory] of Object.entries(REGISTRY)) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) return factory;
  }
  return null;
}
