export interface AgentConfig {
  token: string;
  serverUrl: string;
  agentId: string;
  pairedAt: number;
}

export interface ExportEnvelope {
  entity: 'orders' | 'menu' | 'customers' | 'inventory';
  filename: string;
  mime: string;
  bytesBase64: string;
  capturedAt: number;
}

export type ConnState = 'unpaired' | 'idle' | 'syncing' | 'error';

export interface SyncStatus {
  lastSyncedAt: number | null;
  lastResult: { ok: boolean; count?: number; errorCode?: string } | null;
}
