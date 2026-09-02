/**
 * Fails if any built page shows a price for us other than the starting figure.
 *
 * Usage: npm run build && npm run check:prices
 *
 * `lib/pricing.test.js` guards the source, and that catches most of it. This
 * reads the static export instead, which is the only way to see three things
 * the source cannot show you:
 *
 *   - JSON-LD. Structured data is assembled in lib/seo/schema.js and injected
 *     as a string; a stale price in an Offer block is invisible to a grep over
 *     JSX and highly visible to Google.
 *   - Anything composed at build time from parts that are individually
 *     innocent — a `${amount}/mo` built from a constant and a suffix.
 *   - Meta and OpenGraph descriptions, which is the copy that actually appears
 *     in a search result and on a shared link.
 *
 * Blog posts are skipped: they are long-form copy about the industry and are
 * audited by lib/blog.test.js, not by this rule.
 */
import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { PRICE_FROM } from '../data/pricing.js';

const OUT = 'out';
const SKIP = ['blog'];

/**
 * Pages where every rupee figure is the visitor's own arithmetic.
 *
 * /roi-calculator adds up what the reader already pays, and renders a total
 * from its default inputs at build time. Allow-listing that total by value
 * would break the moment somebody changed a default, so the page is excluded
 * as a whole — it states no price of ours beyond the starting figure, which is
 * checked in the source by lib/pricing.test.js.
 */
const SKIP_PAGES = new Set(['roi-calculator.html']);

/**
 * Rupee figures of three digits or more. Two-digit ones are demo bill lines
 * and never a price of ours.
 */
const PRICEISH = /₹\s?\d[\d,]{2,}/g;

/**
 * Figures that are legitimately on a page and are not what we charge. Each one
 * is the restaurant's own money, shown in a demo. Listed explicitly so that a
 * new number has to be justified rather than assumed.
 */
const ALLOWED = new Set([
  '₹400',   // advisor card — "₹400 at stake"
  '₹2,100', // advisor card — "₹2,100 upside"
  '₹6,400', // advisor card — "₹6,400 locked"
  '₹90',    // advisor card — "₹90/plate margin"
  '₹110', '₹205', '₹240', // the illustrative counter bill in panels.jsx
  '₹840',   // a guest's table total inside a spoken example on /chotu
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) {
      if (!SKIP.includes(entry)) walk(p, out);
    } else if (entry.endsWith('.html')) out.push(p);
  }
  return out;
}

let pages;
try {
  pages = walk(OUT);
} catch {
  console.error(`no ${OUT}/ directory — run \`npm run build\` first`);
  process.exit(1);
}

const decode = (s) => s
  .replaceAll('&#8377;', '₹')
  .replaceAll('&amp;', '&')
  .replaceAll('&#x20B9;', '₹');

const offenders = [];
for (const page of pages) {
  if (SKIP_PAGES.has(relative(OUT, page))) continue;
  const text = decode(readFileSync(page, 'utf8'));
  for (const found of new Set(text.match(PRICEISH) || [])) {
    const normalised = found.replace(/\s/g, '');
    if (normalised === PRICE_FROM || ALLOWED.has(normalised)) continue;
    offenders.push(`${relative(OUT, page)}: ${found}`);
  }
}

if (offenders.length) {
  console.error(`\nThe site publishes ${PRICE_FROM} and quotes the rest. These rendered pages show another figure:\n`);
  for (const o of offenders) console.error(`  ${o}`);
  console.error('\nIf the figure is the visitor\'s own or demo content, add it to ALLOWED with a note.\n');
  process.exit(1);
}

console.log(`${pages.length} pages checked — ${PRICE_FROM} is the only price shown.`);
