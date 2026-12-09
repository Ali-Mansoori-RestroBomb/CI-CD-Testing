export const SYNC_ALARM = 'connect.sync';
export const DEFAULT_SYNC_INTERVAL_MIN = 4 * 60;
export const MIN_SYNC_GAP_MS = 30 * 60 * 1000;
export const STORAGE_KEYS = {
  config: 'connect.config',
  syncStatus: 'connect.syncStatus',
  paused: 'connect.paused',
  consentAcceptedAt: 'connect.consentAcceptedAt',
} as const;
