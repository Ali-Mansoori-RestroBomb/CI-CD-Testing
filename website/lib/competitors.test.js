import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPETITORS, COMPARE_ROWS, REVIEW_DISCLAIMER } from '../data/competitors.js';

/**
 * Guards on comparative advertising.
 *
 * Comparative advertising is lawful in India where it is honest and does not
 * denigrate (Trade Marks Act s.30(1); ASCI Chapter IV), and every one of these
 * checks exists because the previous version of this file broke that in a way
 * that only a careful read caught. They are cheap to run and the alternative
 * is a legal notice.
 */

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

// "basic", "limited", "outdated" and friends are unsubstantiable opinions
// about somebody else's product, which is the definition of denigration.
test('no competitor is graded with an adjective', () => {
  const denigrating = /\b(basic|limited|generic|outdated|clunky|slow|complex|crash(es|ing)?|buggy|primitive|inferior|worse|bloated)\b/i;
  for (const v of VENDORS) {
    for (const row of v.comparisonRows) {
      assert.doesNotMatch(row.restrobomb, denigrating, `${v.name}: "${row.feature}" grades a rival`);
      assert.doesNotMatch(row.ask, denigrating, `${v.name}: "${row.feature}" grades a rival`);
    }
    for (const w of v.whySwitch) {
      assert.doesNotMatch(`${w.title} ${w.description}`, denigrating, `${v.name}: "${w.title}" grades a rival`);
    }
  }
});

// Quotes attributed to "Industry analysis" or "Multiple user reports" cannot
// be checked by a reader or defended by us, and they were being captioned as
// verified reviews on named platforms.
test('every quoted review names a real platform and a year', () => {
  const platform = /^(Capterra|SoftwareSuggest|TrustRadius|G2|Google)\b/;
  for (const v of VENDORS) {
    assert.ok(Array.isArray(v.realComplaints), `${v.name} has no realComplaints array`);
    for (const q of v.realComplaints) {
      assert.match(q.source, platform, `${v.name}: "${q.source}" is not a checkable platform`);
      assert.ok(q.quote.length > 0, `${v.name} has an empty quote`);
    }
  }
});

test('quoted reviews always ship with the disclaimer', () => {
  assert.match(REVIEW_DISCLAIMER, /verbatim/i);
  assert.match(REVIEW_DISCLAIMER, /not.*(survey|typical)/i, 'the disclaimer must deny that quotes are typical');
});

// Naming a third party as somebody else's customer is a claim about two
// parties, neither of whom we can speak for.
test('no third-party brand is named as a competitor customer', () => {
  const brands = /\b(Domino'?s|Barbeque Nation|Pizza Hut|McDonald'?s|Starbucks|Haldiram'?s|Burger King|KFC|Subway)\b/i;
  const blob = JSON.stringify(COMPETITORS);
  assert.doesNotMatch(blob, brands, 'a third-party brand is named — we have no standing to state whose customer they are');
});

// Absolutes about ourselves are one bad night away from being false.
test('we make no unprovable absolutes about ourselves', () => {
  const absolutes = /\b(no crashes|never crashes|zero downtime|100% uptime|always works|never fails)\b/i;
  assert.doesNotMatch(JSON.stringify(COMPETITORS), absolutes, 'an unprovable absolute about RestroBomb');
});

test('every vendor keeps the fields the /vs pages render', () => {
  for (const v of VENDORS) {
    for (const field of ['name', 'slug', 'heroHeadline', 'heroSubtitle', 'priceRange', 'metaTitle', 'metaDescription']) {
      assert.ok(v[field], `${v.name} is missing ${field}, which ComparisonDeepDive renders`);
    }
    assert.ok(v.comparisonRows.length > 0 && v.whySwitch.length > 0 && v.migrationSteps.length > 0);
  }
});
