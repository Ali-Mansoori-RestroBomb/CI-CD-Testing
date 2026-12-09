/**
 * B8.2 (#218) - which screens carry a strip, and which must never.
 *
 * Read off the sources rather than rendered, deliberately. The claim is about
 * the whole set of screens, and these pages each pull in a dozen fetches and a
 * socket to render at all - a test that mounted them would be testing those,
 * not this. What has to stay true is simple and structural: one strip per
 * screen, the right screen key, and POS and KDS clean.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const OWNER = resolve(__dirname, '..');
const SRC = resolve(OWNER, '../..');
const read = (p) => readFileSync(resolve(SRC, p), 'utf8');

/** The five screens of #218. Table map and waitlist are ONE screen on two pages. */
const WIRED = {
  'pages/owner/ReportsSalesPage.jsx': 'reports',
  'pages/owner/UnifiedInventoryPage.jsx': 'inventory',
  'pages/owner/InventoryPage.jsx': 'inventory',
  'pages/owner/cash-register/CashRegisterPage.jsx': 'cash',
  'pages/owner/MenuManager.jsx': 'menu',
  'pages/owner/TableMapPage.jsx': 'tables',
  'pages/owner/WaitlistPage.jsx': 'tables',
};

/**
 * Used under time pressure. They get the orb and nothing else: a banner over a
 * ticket rail or a punch screen is read as something broken, not as advice.
 */
const MUST_STAY_CLEAN = [
  'pages/owner/QsrPosPage.jsx',
  'pages/owner/TakeOrderPage.jsx',
  'pages/kitchen/KitchenDisplay.jsx',
  'pages/kitchen/KdsBoard.jsx',
  'pages/kitchen/CafeView.jsx',
  'pages/kitchen/RailView.jsx',
  'pages/kitchen/CustomerPickupBoard.jsx',
];

const SCREENS = ['reports', 'inventory', 'cash', 'menu', 'tables'];

/** Every .jsx under a directory, recursively. */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.jsx') && !p.includes('__tests__') && !p.endsWith('.test.jsx')) out.push(p);
  }
  return out;
}

describe('B8.2 strip wiring', () => {
  for (const [file, screen] of Object.entries(WIRED)) {
    it(`${file} shows the ${screen} strip, once`, () => {
      const src = read(file);
      expect(src).toMatch(/import ChotuStrip from '[^']*components\/chotu\/ChotuStrip\.jsx';/);
      const uses = src.match(/<ChotuStrip\b[^/>]*\/>/g) || [];
      expect(uses).toHaveLength(1);
      expect(uses[0]).toBe(`<ChotuStrip screen="${screen}" />`);
    });
  }

  for (const file of MUST_STAY_CLEAN) {
    it(`${file} is untouched - POS and KDS get the orb only`, () => {
      expect(read(file)).not.toMatch(/ChotuStrip/);
    });
  }

  it('the whole spotmap POS is clean, every file of it', () => {
    for (const p of walk(join(OWNER, 'spotmap'))) {
      expect(readFileSync(p, 'utf8'), p).not.toMatch(/ChotuStrip/);
    }
  });

  it('no page anywhere uses a screen key the server would refuse', () => {
    for (const p of walk(resolve(SRC, 'pages'))) {
      for (const use of readFileSync(p, 'utf8').match(/<ChotuStrip\s+screen="([a-z-]*)"/g) || []) {
        expect(SCREENS, `${p}: ${use}`).toContain(/screen="([a-z-]*)"/.exec(use)[1]);
      }
    }
  });

  it('nothing outside those seven pages carries a strip', () => {
    const found = walk(resolve(SRC, 'pages'))
      .filter((p) => /<ChotuStrip\b/.test(readFileSync(p, 'utf8')))
      .map((p) => p.slice(SRC.length + 1).replace(/\\/g, "/"))
      .sort();
    expect(found).toEqual(Object.keys(WIRED).sort());
  });
});
