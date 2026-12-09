// The two accept-suggested-par routes write `par` from a Brain feature that is
// plan-gated (Growth+). The base v2 guards do not include that gate, so a
// route added with `...guards` alone would hand the feature to every plan.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'stock.routes.js'), 'utf8');

describe('v2 suggested-par routes are plan-gated', () => {
  test('parGuards stacks brainSuggestedPar on the base guards', () => {
    assert.match(SRC, /const parGuards = \[\.\.\.guards, requirePlanFeature\('brainSuggestedPar'\)\]/);
  });

  test('both accept routes use parGuards', () => {
    assert.match(SRC,
      /router\.post\('\/ingredients\/accept-suggested-pars', \.\.\.parGuards, ingredients\.acceptAllSuggestedPars\)/);
    assert.match(SRC,
      /router\.post\('\/ingredients\/:ingredientId\/accept-suggested-par', \.\.\.parGuards, ingredients\.acceptSuggestedPar\)/);
  });
});
