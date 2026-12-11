import { describe, it, expect } from 'vitest';
import { printerRoles, stationPrinterKey, BILL_KEY, MAIN_KOT_KEY } from '../printerKeys.js';

describe('stationPrinterKey', () => {
  it('slugifies a station name', () => {
    expect(stationPrinterKey('Tandoor')).toBe('kot-tandoor');
    expect(stationPrinterKey('Main Course')).toBe('kot-main-course');
  });

  it('strips punctuation and collapses separators', () => {
    expect(stationPrinterKey('Rice / Bread & Dal')).toBe('kot-rice-bread-dal');
  });

  it('is stable for the same name — the device and routing screens must agree', () => {
    expect(stationPrinterKey('Desserts')).toBe(stationPrinterKey('  Desserts  '));
  });

  it('returns empty for a nameless station rather than a dangling "kot-"', () => {
    expect(stationPrinterKey('')).toBe('');
    expect(stationPrinterKey('   ')).toBe('');
    expect(stationPrinterKey(undefined)).toBe('');
  });
});

describe('printerRoles', () => {
  it('always offers the counter/bill and main kitchen roles', () => {
    const keys = printerRoles([]).map((r) => r.key);
    expect(keys).toEqual([BILL_KEY, MAIN_KOT_KEY]);
  });

  it('adds one role per defined station', () => {
    const roles = printerRoles([
      { name: 'Tandoor', courseOrders: [1] },
      { name: 'Desserts', courseOrders: [4] },
    ]);
    expect(roles.map((r) => r.key)).toEqual([BILL_KEY, MAIN_KOT_KEY, 'kot-tandoor', 'kot-desserts']);
  });

  it('labels station roles with the station name, not the raw key', () => {
    const roles = printerRoles([{ name: 'Main Course' }]);
    expect(roles.find((r) => r.key === 'kot-main-course').label).toBe('Main Course');
  });

  it('does not duplicate a station that collides with a base role', () => {
    // A station literally named "kot" would otherwise appear twice.
    const roles = printerRoles([{ name: 'Tandoor' }, { name: 'Tandoor' }]);
    expect(roles.filter((r) => r.key === 'kot-tandoor')).toHaveLength(1);
  });

  it('skips nameless stations', () => {
    expect(printerRoles([{ name: '' }, { courseOrders: [1] }]).map((r) => r.key))
      .toEqual([BILL_KEY, MAIN_KOT_KEY]);
  });

  it('tolerates missing input', () => {
    expect(printerRoles(undefined).map((r) => r.key)).toEqual([BILL_KEY, MAIN_KOT_KEY]);
  });
});
