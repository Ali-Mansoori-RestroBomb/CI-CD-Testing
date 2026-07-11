/**
 * Service model = a store's operating style. `mode` is the switch; the other
 * fields are presentation defaults derived from it. See
 * docs/superpowers/specs/2026-07-12-service-model-design.md.
 */
export const SERVICE_MODEL_MODES = ['table_service', 'counter_token', 'hybrid'];

const MODE_DEFAULTS = {
  table_service: { seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'tablemap' },
  counter_token: { seating: 'free', callBy: 'token', dineInLabel: 'Eat-in', defaultDashboard: 'tokens' },
  hybrid: { seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'orders' },
};

export function modeForSegment(segment) {
  if (segment === 'qsr' || segment === 'cloud_kitchen') return 'counter_token';
  return 'table_service';
}

export function serviceModelForMode(mode) {
  const safeMode = MODE_DEFAULTS[mode] ? mode : 'table_service';
  return { mode: safeMode, ...MODE_DEFAULTS[safeMode] };
}

export function deriveServiceModel(segment) {
  return serviceModelForMode(modeForSegment(segment));
}
