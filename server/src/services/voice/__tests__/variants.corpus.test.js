/**
 * Vocabulary corpus test — the cheap, exhaustive layer. Runs every phrasing in
 * harness/variants.json through the REAL pure pipeline (routeUtterance -> menuIndex
 * -> intentToAction) with zero network. This is where we get wide coverage of "the
 * many ways staff say the same thing" and where collisions (like punch/paanch) get
 * caught mechanically. Accent robustness that changes what STT hears is a separate
 * audio concern (harness/measure.mjs) — not this file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { routeUtterance } from '../voiceRouter.js';
import { buildMenuIndex } from '../menuIndex.js';
import { intentToAction } from '../intentToAction.js';

const here = dirname(fileURLToPath(import.meta.url));
const corpus = JSON.parse(readFileSync(join(here, '../harness/variants.json'), 'utf8'));
const index = buildMenuIndex(corpus.menu);

test('every command phrasing routes to its expected intent', () => {
  const failures = [];
  for (const row of corpus.commands) {
    const r = routeUtterance(row.spoken, { surface: row.surface });
    if (row.intent === null) {
      // Negations / non-commands must NOT become a command (esp. never a false "done").
      if (r.kind === 'command') failures.push(`"${row.spoken}" [${row.surface}] should NOT be a command, got intent=${r.intent}`);
      continue;
    }
    if (r.kind !== 'command' || r.intent !== row.intent) {
      failures.push(`"${row.spoken}" [${row.surface}] -> expected ${row.intent}, got ${r.kind}/${r.intent ?? '—'}`);
    }
  }
  assert.equal(failures.length, 0, `\n  ${failures.join('\n  ')}\n`);
});

test('every item phrasing resolves to the expected dish (or ambiguous/miss)', () => {
  const failures = [];
  for (const row of corpus.items) {
    const routed = routeUtterance(row.spoken, { surface: 'floor' });
    if (routed.kind !== 'command' || routed.intent !== 'add_item') {
      failures.push(`"${row.spoken}" -> expected add_item, got ${routed.kind}/${routed.intent ?? '—'}`);
      continue;
    }
    if (row.qty != null && routed.qty !== row.qty) {
      failures.push(`"${row.spoken}" -> expected qty ${row.qty}, got ${routed.qty}`);
    }
    const resolved = index.resolve(routed.itemPhrase);
    const action = intentToAction('add_item', { qty: routed.qty, resolved, itemPhrase: routed.itemPhrase });

    if (row.itemId) {
      if (resolved.itemId !== row.itemId) {
        failures.push(`"${row.spoken}" -> expected ${row.itemId} (${row.spoken}), got ${resolved.itemId ? resolved.itemId + ' (' + resolved.name + ')' : resolved.ambiguous ? 'AMBIGUOUS' : 'MISS'}`);
      } else if (action.action !== 'add_line') {
        failures.push(`"${row.spoken}" resolved to ${row.itemId} but action was ${action.action}, not add_line`);
      }
    } else if (row.ambiguous) {
      if (!resolved.ambiguous) failures.push(`"${row.spoken}" -> expected AMBIGUOUS, got ${resolved.itemId ? resolved.name : 'MISS'}`);
      else if (action.action !== 'clarify' || action.reason !== 'ambiguous_item') failures.push(`"${row.spoken}" ambiguous but action=${action.action}/${action.reason}`);
    } else if (row.miss) {
      if (!resolved.miss) failures.push(`"${row.spoken}" -> expected MISS, got ${resolved.itemId ? resolved.name : 'AMBIGUOUS'}`);
      else if (action.action !== 'clarify') failures.push(`"${row.spoken}" miss but action=${action.action}`);
    }
  }
  assert.equal(failures.length, 0, `\n  ${failures.join('\n  ')}\n`);
});

test('corpus is non-trivial (guards against an empty/renamed file)', () => {
  assert.ok(corpus.commands.length >= 40, `expected >=40 command rows, got ${corpus.commands.length}`);
  assert.ok(corpus.items.length >= 30, `expected >=30 item rows, got ${corpus.items.length}`);
});
