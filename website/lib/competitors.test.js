import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { COMPETITORS, COMPARE_ROWS } from '../data/competitors.js';

/**
 * Guards on comparative advertising.
 *
 * Comparative advertising is lawful in India where it is honest and does not
 * denigrate (Trade Marks Act s.30(1); ASCI Chapter IV), and every check here
 * exists because a previous version of this file broke that in a way only a
 * careful read caught. They are cheap to run and the alternative is a legal
 * notice.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDORS = Object.values(COMPETITORS);

// The whole design: we describe ourselves, and ask questions about them.
test('the comparison never asserts anything about a competitor', () => {
  for (const row of COMPARE_ROWS) {
    assert.ok(row.feature && row.restrobomb && row.ask, `"${row.feature}" is incomplete`);
    assert.ok(
      !('competitor' in row),
      `"${row.feature}" has a competitor cell — this table states what we do and asks about them`,
    );
    assert.match(row.ask, /\?$/, `"${row.feature}" should ask a question the buyer can put to a vendor`);
  }
});

// "basic", "limited", "outdated" and friends are unsubstantiable opinions about
// somebody else's product, which is the definition of denigration.
test('no competitor is graded with an adjective', () => {
  const denigrating = /\b(basic|limited|generic|outdated|clunky|slow|complex|crash(es|ing)?|buggy|primitive|inferior|worse|bloated)\b/i;
  for (const v of VENDORS) {
    const prose = [
      v.title, v.titleAccent, v.sub, v.whyTitle, v.migrationNote,
      ...v.rows.flatMap((r) => [r.restrobomb, r.ask]),
      ...v.why.map((w) => `${w.title} ${w.description}`),
      ...v.migration,
      ...v.faqs.map((f) => `${f.q} ${f.a}`),
      v.close.title, v.close.sub,
    ];
    for (const s of prose) {
      assert.doesNotMatch(s, denigrating, `${v.name}: "${s.slice(0, 60)}…" grades a rival`);
    }
  }
});

/**
 * No competitor reviews at all, quoted or otherwise.
 *
 * An earlier version reprinted four Petpooja one-star reviews. Even verbatim
 * and correctly attributed, choosing WHICH of a stranger's reviews to reprint
 * is itself a claim — "this is what their customers think" — made by the act
 * of selection, and it is not one we can substantiate. This checks the shape
 * is gone rather than merely emptied, so it cannot quietly refill.
 */
test('no vendor carries a block of competitor reviews', () => {
  for (const v of VENDORS) {
    for (const field of ['realComplaints', 'reviews', 'complaints', 'quotes']) {
      assert.ok(!(field in v), `${v.name} has a "${field}" field — see the note in data/competitors.js`);
    }
  }
  const source = readFileSync(join(root, 'data', 'competitors.js'), 'utf8');
  // The platform names may appear in the header comment explaining why this is
  // gone; they must not appear in an exported string.
  const exported = JSON.stringify(COMPETITORS) + JSON.stringify(COMPARE_ROWS);
  assert.doesNotMatch(
    exported,
    /\b(Capterra|SoftwareSuggest|TrustRadius|G2)\b/,
    'a review platform is named in shipped copy',
  );
  assert.ok(source.includes('We make claims about RestroBomb'), 'the rule this file follows has been deleted from its header');
});

// Naming a third party as somebody else's customer is a claim about two
// parties, neither of whom we can speak for.
test('no third-party brand is named as a competitor customer', () => {
  const brands = /\b(Domino'?s|Barbeque Nation|Pizza Hut|McDonald'?s|Starbucks|Haldiram'?s|Burger King|KFC|Subway)\b/i;
  assert.doesNotMatch(JSON.stringify(COMPETITORS), brands, 'a third-party brand is named — we have no standing to state whose customer they are');
});

// Absolutes about ourselves are one bad night away from being false.
test('we make no unprovable absolutes about ourselves', () => {
  const absolutes = /\b(no crashes|never crashes|zero downtime|100% uptime|always works|never fails)\b/i;
  assert.doesNotMatch(JSON.stringify(COMPETITORS), absolutes, 'an unprovable absolute about RestroBomb');
});

test('every vendor keeps the fields the /vs pages render', () => {
  for (const v of VENDORS) {
    for (const field of ['name', 'slug', 'tagline', 'metaTitle', 'metaDescription', 'title', 'titleAccent', 'sub', 'whyTitle', 'migrationNote']) {
      assert.ok(v[field]?.trim(), `${v.name} is missing ${field}, which ComparePage renders`);
    }
    for (const list of ['rows', 'why', 'migration', 'faqs']) {
      assert.ok(Array.isArray(v[list]) && v[list].length > 0, `${v.name}: ${list} is empty`);
    }
    assert.ok(v.close?.title && v.close?.sub, `${v.name} is missing the closing block`);
  }
});

// The root layout appends "| RestroBomb", same trap the Platform pages fell into.
test('no metaTitle repeats the brand the layout template appends', () => {
  for (const v of VENDORS) {
    assert.doesNotMatch(v.metaTitle, /\|\s*RestroBomb\s*$/i, `${v.name}: metaTitle ends in "| RestroBomb" and the template appends it again`);
    assert.ok(v.metaDescription.length <= 165, `${v.name}: metaDescription is ${v.metaDescription.length} chars, over the ~160 that gets shown`);
  }
});

// Every page asks the reader to put questions to the other vendor, so it has to
// name them — that is nominative use, and it is the lawful kind. What it must
// not do is name them in a sentence that characterises them.
test('each page names its competitor only in a question or a neutral frame', () => {
  for (const v of VENDORS) {
    const answers = v.faqs.map((f) => f.a).join(' ');
    const mentions = answers.split(v.name).length - 1;
    if (mentions === 0) continue;
    assert.ok(
      /theirs to state|their pricing|we would be characterising/i.test(answers),
      `${v.name} is named in an FAQ answer without the paragraph that explains why we do not speak for them`,
    );
  }
});
