import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS, findTokens, tokenProblems } from './tokens.js';
import { PRICE_FROM, PRICE_LINE } from './siteConstants.js';

describe('tokens', () => {
  test('findTokens lists every {name} in order', () => {
    assert.deepEqual(findTokens('From {priceFrom}, {outletsLive}+ outlets'), ['priceFrom', 'outletsLive']);
    assert.deepEqual(findTokens(''), []);
    assert.deepEqual(findTokens(undefined), []);
  });

  test('known tokens pass anywhere', () => {
    assert.deepEqual(tokenProblems('From {priceFrom} {pricePeriod}', '/pricing'), []);
  });

  test('an unknown token is a problem that names the real ones', () => {
    const [problem] = tokenProblems('From {price}', '/pricing');
    assert.match(problem, /\{price\} is not a token/);
    assert.match(problem, /\{priceFrom\}/);
  });

  test('{competitorName} only works on /vs/ pages', () => {
    assert.deepEqual(tokenProblems('vs {competitorName}', '/vs/dotpe'), []);
    assert.match(tokenProblems('vs {competitorName}', '/pricing')[0], /only works on the \/vs\//);
  });

  test('a name every object inherits is not a token', () => {
    // TOKENS is a plain object: {constructor} or {toString} must not pass as
    // known and go on to print a function's source into a page title.
    for (const name of ['constructor', 'toString', 'hasOwnProperty', 'valueOf']) {
      assert.match(tokenProblems(`{${name}}`, '/pricing')[0] ?? '', new RegExp(`\\{${name}\\} is not a token`), name);
    }
  });

  test('the token set is exactly the one the spec lists', () => {
    assert.deepEqual(Object.keys(TOKENS).sort(), ['competitorName', 'outletsLive', 'priceFrom', 'priceLine', 'pricePeriod']);
  });

  test('PRICE_LINE is built from PRICE_FROM', () => {
    assert.equal(PRICE_FROM, '₹6,500');
    assert.equal(PRICE_LINE, 'Starts at ₹6,500 a year');
  });

  test('with a page\'s token list, a known token the page does not allow is refused', () => {
    assert.deepEqual(tokenProblems('From {priceFrom}', '/faq', ['priceFrom']), []);
    assert.match(tokenProblems('{outletsLive} outlets', '/faq', ['priceFrom'])[0], /not available on this page/);
    // Scope still applies first: {competitorName} off /vs/ says why.
    assert.match(tokenProblems('{competitorName}', '/faq', ['competitorName'])[0], /\/vs\//);
    // Without a list, behaviour is unchanged (SEO fields use this).
    assert.deepEqual(tokenProblems('{outletsLive}', '/faq'), []);
  });
});
