// The server half of the printer-key vocabulary.
//
// The dashboard derives a station's key from its NAME (client/src/utils/printerKeys.js).
// The print agent has to configure the very same keys against physical printers, and it
// cannot see the dashboard — so the server has to be able to hand it the list. Both
// derivations must agree exactly or the agent configures a key nothing routes to.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { stationPrinterKey, printerRoles, BILL_KEY, MAIN_KOT_KEY } from './printerRoles.js';

describe('stationPrinterKey — must match the dashboard character for character', () => {
  test('slugifies a plain name', () => {
    assert.equal(stationPrinterKey('Tandoor'), 'kot-tandoor');
  });

  test('collapses spaces and punctuation to single dashes', () => {
    assert.equal(stationPrinterKey('Main Course'), 'kot-main-course');
    assert.equal(stationPrinterKey('Rice / Bread'), 'kot-rice-bread');
    assert.equal(stationPrinterKey('  Cold   Bar  '), 'kot-cold-bar');
  });

  test('strips leading and trailing dashes', () => {
    assert.equal(stationPrinterKey('-Grill-'), 'kot-grill');
    assert.equal(stationPrinterKey('!!Bar!!'), 'kot-bar');
  });

  test('truncates the slug at 30 characters, as the dashboard does', () => {
    const key = stationPrinterKey('A'.repeat(50));
    assert.equal(key, `kot-${'a'.repeat(30)}`);
  });

  test('returns empty for a name that slugifies to nothing', () => {
    assert.equal(stationPrinterKey('!!!'), '');
    assert.equal(stationPrinterKey(''), '');
    assert.equal(stationPrinterKey(null), '');
  });
});

describe('printerRoles', () => {
  test('always offers the bill and main kitchen printers first', () => {
    const roles = printerRoles([]);
    assert.deepEqual(roles.map((r) => r.key), [BILL_KEY, MAIN_KOT_KEY]);
  });

  test('adds one role per station, labelled by station name', () => {
    const roles = printerRoles([{ name: 'Tandoor' }, { name: 'Desserts' }]);
    assert.deepEqual(roles.map((r) => r.key), ['bill', 'kot', 'kot-tandoor', 'kot-desserts']);
    assert.equal(roles.find((r) => r.key === 'kot-tandoor').label, 'Tandoor');
  });

  test('never emits the same key twice', () => {
    // Two stations slugifying the same way would otherwise render duplicate rows
    // in the agent, each silently overwriting the other's printer.
    const roles = printerRoles([{ name: 'Cold Bar' }, { name: 'cold  bar' }]);
    const keys = roles.map((r) => r.key);
    assert.equal(new Set(keys).size, keys.length);
  });

  test('skips a station whose name yields no key', () => {
    const roles = printerRoles([{ name: '???' }, { name: 'Bar' }]);
    assert.deepEqual(roles.map((r) => r.key), ['bill', 'kot', 'kot-bar']);
  });

  test('tolerates junk instead of a station list', () => {
    assert.equal(printerRoles(null).length, 2);
    assert.equal(printerRoles(undefined).length, 2);
    assert.equal(printerRoles('nope').length, 2);
  });
});

describe('the client and server derivations agree', () => {
  // The failure this prevents is silent: if the dashboard says "kot-cold-bar" and
  // the agent is handed "kot-coldbar", nothing throws — the owner configures a
  // printer nothing routes to and that station simply stops printing. Importing
  // the client module directly is the only check that actually catches a drift.
  const NAMES = [
    'Tandoor', 'Main Course', 'Rice / Bread', 'Cold  Bar', '  Grill  ',
    'Dessert & Bakery', 'BBQ-Pit', '???', '', 'A'.repeat(40), 'Chinese Wok 2',
  ];

  test('stationPrinterKey produces identical keys for the same names', async () => {
    const client = await import('../../../client/src/utils/printerKeys.js');
    for (const name of NAMES) {
      assert.equal(
        stationPrinterKey(name), client.stationPrinterKey(name),
        `drift on "${name}" — the agent would configure a key the dashboard never routes to`
      );
    }
  });

  test('printerRoles produces the identical key list and labels', async () => {
    const client = await import('../../../client/src/utils/printerKeys.js');
    const stations = NAMES.map((name) => ({ name }));
    assert.deepEqual(
      printerRoles(stations).map((r) => `${r.key}|${r.label}`),
      client.printerRoles(stations).map((r) => `${r.key}|${r.label}`)
    );
  });

  test('the two constants match', async () => {
    const client = await import('../../../client/src/utils/printerKeys.js');
    assert.equal(BILL_KEY, client.BILL_KEY);
    assert.equal(MAIN_KOT_KEY, client.MAIN_KOT_KEY);
  });
});
