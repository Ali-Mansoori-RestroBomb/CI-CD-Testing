import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Source assertions, not request assertions: these call sites sit inside two
// very large controllers whose full request path is impractical to stand up
// here, and the defect being prevented is exactly a call site left on the
// legacy engine (or on a shortcut signature that drops order context).
const order = readFileSync(new URL('./order.controller.js', import.meta.url), 'utf8');
const approval = readFileSync(new URL('./orderApproval.controller.js', import.meta.url), 'utf8');

describe('order lifecycle is wired through the stock router', () => {
  it('(a) order.controller no longer calls the legacy engine directly', () => {
    for (const fn of ['deductRecipeStock(', 'restoreRecipeStock(', 'deductPackaging(', 'restorePackaging(']) {
      assert.equal(order.includes(fn), false, `order.controller must not call ${fn} directly — route it`);
    }
  });

  it('(b) order.controller calls the router', () => {
    assert.match(order, /routeOrderDeduction\(/);
    assert.match(order, /routeOrderRestore\(/);
  });

  it('(c) orderApproval routes its restore', () => {
    assert.equal(approval.includes('restoreRecipeStock('), false);
    assert.match(approval, /routeOrderRestore\(/);
  });
});
