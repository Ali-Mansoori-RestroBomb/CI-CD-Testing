import { describe, it, expect } from 'vitest';
import { statusColor, intakeChannel } from '../useSpotMapData.js';

describe('statusColor', () => {
  it('free is green', () => { expect(statusColor('free').key).toBe('free'); expect(statusColor('free').label).toMatch(/free/i); });
  it('preparing maps to making (amber)', () => { expect(statusColor('preparing').label).toMatch(/making/i); });
  it('ready is blue', () => { expect(statusColor('ready').label).toMatch(/ready/i); });
  it('pending_bill maps to bill asked', () => { expect(statusColor('pending_bill').label).toMatch(/bill/i); });
  it('unknown falls back to free', () => { expect(statusColor('weird').key).toBe('free'); });
});

describe('intakeChannel', () => {
  it('kiosk order is labelled Kiosk', () => { expect(intakeChannel('kiosk').label).toBe('Kiosk'); });
  it('self-order QR is labelled QR', () => { expect(intakeChannel('self_qr').label).toBe('QR'); });
  it('staff punch (pos) has no channel badge — stays a plain takeaway', () => { expect(intakeChannel('pos')).toBeNull(); });
  it('missing intake has no badge', () => { expect(intakeChannel(undefined)).toBeNull(); });
});
