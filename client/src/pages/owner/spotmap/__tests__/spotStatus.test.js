import { describe, it, expect } from 'vitest';
import { statusColor, intakeChannel } from '../useSpotMapData.js';

describe('statusColor', () => {
  it('free is green', () => { expect(statusColor('free').key).toBe('free'); expect(statusColor('free').label).toMatch(/free/i); });
  it('preparing maps to making (amber)', () => { expect(statusColor('preparing').label).toMatch(/making/i); });
  it('ready is blue', () => { expect(statusColor('ready').label).toMatch(/ready/i); });
  it('pending_bill maps to bill asked', () => { expect(statusColor('pending_bill').label).toMatch(/bill/i); });
  it('seated has its own label, is dashed grey and is not "bill"', () => {
    const c = statusColor('seated');
    expect(c.label).toBe('Seated');
    expect(c.key).not.toBe('bill');
    expect(c.border).toBe('#9ca3af');
    expect(c.tint).toBe('#ffffff');
    expect(c.dashed).toBe(true);
  });
  it('bill_due reads "Bill due"', () => {
    const c = statusColor('bill_due');
    expect(c.label).toBe('Bill due');
    expect(c.key).toBe('bill');
    expect(c.border).toBe('#6b7280');
  });
  it('bill_asked reads "Bill asked"', () => {
    const c = statusColor('bill_asked');
    expect(c.label).toBe('Bill asked');
    expect(c.border).toBe('#6b7280');
  });
  it('bill_printed reads "Bill printed" and is violet', () => {
    const c = statusColor('bill_printed');
    expect(c.label).toBe('Bill printed');
    expect(c.border).toBe('#8b5cf6');
  });
  it('pending_bill still maps to bill asked (flag-off path)', () => { expect(statusColor('pending_bill').label).toBe('Bill asked'); });
  it('only seated is dashed', () => {
    for (const s of ['free', 'received', 'preparing', 'ready', 'pending_bill', 'bill_due', 'bill_asked', 'bill_printed', 'takeaway']) {
      expect(statusColor(s).dashed).toBeUndefined();
    }
  });
  it('unknown falls back to free', () => { expect(statusColor('weird').key).toBe('free'); });
});

describe('intakeChannel', () => {
  it('kiosk order is labelled Kiosk', () => { expect(intakeChannel('kiosk').label).toBe('Kiosk'); });
  it('self-order QR is labelled QR', () => { expect(intakeChannel('self_qr').label).toBe('QR'); });
  it('staff punch (pos) has no channel badge — stays a plain takeaway', () => { expect(intakeChannel('pos')).toBeNull(); });
  it('missing intake has no badge', () => { expect(intakeChannel(undefined)).toBeNull(); });
});
