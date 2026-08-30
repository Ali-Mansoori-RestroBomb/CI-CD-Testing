import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { PRICE_FROM, PRICE_LINE, IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, TIERS } from '../data/pricing.js';

/**
 * One price on the site, and only one.
 *
 * The site publishes a starting figure and quotes everything else. This is the
 * guard on that, and it is a whole-repo sweep rather than a check on one data
 * file, because the last time pricing changed the numbers were scattered
 * across nine files — data/pricing.js, site.js, faqs.js, page-faqs.js,
 * segments.js, competitors.js, app/layout.js, app/pricing/layout.js and
 * lib/seo/schema.js — several of which disagreed with each other and with the
 * product. A single-file test would have passed through all of it.
 *
 * The failure this prevents is not cosmetic. A stale "from ₹999/month" left in
 * an OpenGraph description is the number that shows up in a search result and
 * on a shared link, which is where a buyer forms their expectation.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Files whose rupee figures are NOT a price we charge, with the reason.
 * Test files are skipped wholesale further down: an assertion that a stale
 * number is absent has to name the number.
 */
const NOT_OUR_PRICING = {
  'data/advisorCards.js': 'demo brain cards about the restaurant’s own money — "₹6,400 locked", "₹90/plate margin"',
  'components/site/panels.jsx': 'an illustrative bill — chai ₹60, vada pav ₹35',
  'data/blog/posts.jsx': 'long-form copy about the industry; audited separately in lib/blog.test.js',
  'data/chotu.js': 'a guest’s table total inside a spoken example — "Total ₹840. Cash, UPI ya card?"',
};

function walk(dir, out = []) {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e.startsWith('.')) continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.jsx?$/.test(e)) out.push(p);
  }
  return out;
}

/**
 * Comments are stripped before scanning. Every one of these files carries a
 * note explaining what a number USED to be and why it changed — that is how
 * the reasoning survives a year, and it is documentation rather than a claim.
 */
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const sources = ['app', 'components', 'data', 'lib']
  .flatMap((d) => walk(join(root, d)))
  .map((f) => relative(root, f))
  .filter((f) => !f.endsWith('.test.js'))
  .map((f) => [f, stripComments(readFileSync(join(root, f), 'utf8'))]);

test('the published price is a single, composable constant', () => {
  assert.match(PRICE_FROM, /^₹[\d,]+$/, 'PRICE_FROM should be just the figure');
  assert.ok(PRICE_LINE.includes(PRICE_FROM), 'PRICE_LINE must be built from PRICE_FROM');
});

test('no file states a price for us other than the starting one', () => {
  // Rupee figures of four digits or more. Three-digit ones are demo bill lines
  // (a ₹60 chai) and never a plan price — the cheapest thing we ever sold was
  // ₹999, and the floor is now ₹6,500.
  const priceLike = /₹\s?\d[\d,]{2,}/g;
  const offenders = [];

  for (const [file, src] of sources) {
    if (file in NOT_OUR_PRICING) continue;
    for (const match of src.match(priceLike) || []) {
      const normalised = match.replace(/\s/g, '');
      if (normalised === PRICE_FROM) continue;
      offenders.push(`${file}: ${match}`);
    }
  }

  assert.deepEqual(
    offenders,
    [],
    `the site publishes ${PRICE_FROM} and quotes the rest — these state another figure:\n  ${offenders.join('\n  ')}`,
  );
});

/**
 * The site used to argue loudly that its pricing was public — "the price is on
 * the website", "no number you have to book a call to find out" — on the
 * homepage, on all three /vs pages and in the FAQ. Those lines are now false,
 * and a false boast is worse than no boast because it invites the reader to go
 * looking for a table that is not there.
 */
test('nothing still boasts about publishing full pricing', () => {
  const boast = /(price|pricing|plan|number|cost)[^.\n]{0,60}\b(is on the (web)?site|published in full|every plan and (every )?(price|number)|without booking a call|no figure you have to book)/i;
  const offenders = [];
  for (const [file, src] of sources) {
    for (const line of src.split('\n')) {
      if (boast.test(line)) offenders.push(`${file}: ${line.trim().slice(0, 90)}`);
    }
  }
  assert.deepEqual(offenders, [], `these still claim the full price is published:\n  ${offenders.join('\n  ')}`);
});

/**
 * Tiers are named and compared; only the price is withheld. This is the guard
 * on the comparison itself, because a table is a promise about what switches
 * on when someone pays — a wrong tick is a refund, and a row whose cell count
 * has drifted out of step with the column headings is a silently wrong table
 * rather than a broken one.
 */
test('every comparison row has one cell per tier', () => {
  for (const segment of TIERS) {
    assert.ok(segment.tiers.length >= 2, `${segment.label} needs at least two tiers to compare`);
    for (const group of segment.groups) {
      assert.ok(group.rows.length > 0, `${segment.label} › ${group.title} has no rows`);
      for (const row of group.rows) {
        assert.equal(
          row.cells.length,
          segment.tiers.length,
          `${segment.label} › ${group.title} › "${row.label}" has ${row.cells.length} cells for ${segment.tiers.length} tiers`,
        );
        for (const cell of row.cells) {
          assert.ok(
            typeof cell === 'boolean' || (typeof cell === 'string' && cell.trim()),
            `${segment.label} › "${row.label}" has a cell that is neither a yes/no nor a quantity`,
          );
        }
      }
    }
  }
});

test('no comparison row is identical across every tier', () => {
  // A row that is ticked everywhere belongs in IN_EVERY_PLAN, not in a table
  // whose entire job is showing the difference. It reads as padding.
  const offenders = [];
  for (const segment of TIERS) {
    for (const group of segment.groups) {
      for (const row of group.rows) {
        const [first, ...rest] = row.cells;
        if (rest.every((c) => c === first)) {
          // Ticked-everywhere rows are allowed only where the group exists to
          // establish a floor — those read as "and this is in all of them".
          if (first === true && group.rows.some((r) => new Set(r.cells).size > 1)) continue;
          offenders.push(`${segment.label} › ${group.title} › ${row.label}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `these rows are the same in every tier and show no difference:\n  ${offenders.join('\n  ')}`);
});

test('the tier comparison never carries a price', () => {
  const blob = JSON.stringify(TIERS);
  assert.doesNotMatch(blob, /₹/, 'the comparison table states a price — the whole point is that it does not');
  assert.doesNotMatch(blob, /\b(per month|a month|\/mo|per year|a year)\b/i, 'the comparison table states a billing period');
});

test('the pricing page still answers what you get and why it is quoted', () => {
  assert.ok(IN_EVERY_PLAN.length >= 6, 'withholding the price makes the "what do I get" list more important, not less');
  assert.ok(WHY_QUOTED.length >= 3, 'a missing price reads as an expensive one unless the reason is stated');
  const asksWhy = PRICING_FAQS.some((f) => /why.*(not|quote)/i.test(f.q));
  assert.ok(asksWhy, 'the FAQ must face the question the page invites: why is the price not here');
});

/**
 * A standing rule on this project: inline SVG, never emoji. The old plan
 * bullets used 📊 📥 📦 🔔 🤖 🛵 👥 📋 🧾 as icons, which screen readers
 * announce as their unicode names mid-sentence.
 */
test('no emoji in the pricing copy', () => {
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  const strings = [
    ...IN_EVERY_PLAN,
    ...WHY_QUOTED.flatMap((w) => [w.title, w.line]),
    ...PRICING_FAQS.flatMap((f) => [f.q, f.a]),
  ];
  for (const s of strings) assert.doesNotMatch(s, emoji, `"${s.slice(0, 50)}…" contains an emoji`);
});

// "99.9% SLA" was on the old Enterprise card with nothing in the codebase behind it.
test('no uptime or availability figure is promised', () => {
  const blob = JSON.stringify({ IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS });
  assert.doesNotMatch(blob, /\b(SLA|uptime|\d+(\.\d+)?\s*%\s*(uptime|availability))\b/i);
});
