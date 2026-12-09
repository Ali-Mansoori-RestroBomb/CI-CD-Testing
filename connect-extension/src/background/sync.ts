import type { SyncStatus } from '../shared/types';
import { MIN_SYNC_GAP_MS } from '../shared/config';

export type SyncTrigger = 'alarm' | 'startup' | 'tab_focus' | 'manual';

export function shouldSync(status: SyncStatus, now: number, trigger: SyncTrigger): boolean {
  if (trigger === 'manual') return true;
  if (status.lastSyncedAt == null) return true;
  return now - status.lastSyncedAt >= MIN_SYNC_GAP_MS;
}
