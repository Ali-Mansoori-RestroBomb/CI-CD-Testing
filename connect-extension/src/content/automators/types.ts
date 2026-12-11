import type { ExportEnvelope } from '../../shared/types';

export interface ExportRequest {
  entities: Array<'orders' | 'menu' | 'customers' | 'inventory'>;
  from: Date;
  to: Date;
}

export interface Automator {
  meta: { name: string; version: string };
  detect(): boolean;
  isAuthenticated(): boolean;
  triggerExport(req: ExportRequest): Promise<ExportEnvelope[]>;
  destroy(): void;
}

export type AutomatorFactory = () => Promise<Automator>;
