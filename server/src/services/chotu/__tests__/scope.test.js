import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAsk } from '../askDomain.js';
import {
  resolveScope,
  decideAsk,
  decideIntent,
  canReceiveNote,
  canRouteNote,
  KNOWN_INTENTS,
} from '../scope.js';
const GROWTH = { plan: { tier: 'growth', isActive: true } };
const STARTER = { plan: { tier: 'starter', isActive: true } };
const scopeFor = (role, extra = {}) => resolveScope({ role, modulePerms: [], restaurant: GROWTH, outletId: 'r1', ...extra });
const ask = (role, text, extra) => decideAsk(scopeFor(role, extra), classifyAsk(text));

// PRD §5.3 — every row must hold. "answer" means the gate lets the ask through
// to the handler that answers it; "refuse" means it never gets there.
describe('PRD §5.3 acceptance', () => {
  const rows = [
    ['captain', 'Aaj kitna sale hua?', false],
    ['captain', 'Sales kaise badhau?', false],
    ['captain', 'Spicy mein kya accha hai?', true],
    ['kitchen', 'Table 4 ka bill kitna hai?', false],
    ['cashier', 'Kal se zyada bika kya?', false],
    ['manager', 'Aaj kitna sale hua?', true],
    ['manager', 'Ramesh ki salary kitni hai?', false],
    ['owner', 'Sales kaise badhau?', true],
    ['captain', '4 log ke liye kitna wait hai?', true],
    ['captain', 'Kal kitni parties chali gayi, kitna loss?', false],
  ];
  for (const [role, text, allowed] of rows) {
    it(`${role} | "${text}" -> ${allowed ? 'answer' : 'refuse'}`, () => {
      assert.equal(ask(role, text).allowed, allowed);
    });
  }

  it('custom role without Reports | "Is hafte ka sale?" -> refuse', () => {
    const d = ask('custom', 'Is hafte ka sale?', { modulePerms: ['orders', 'menu'] });
    assert.equal(d.allowed, false);
  });

  it('custom role WITH Reports may ask about sales', () => {
    assert.equal(ask('custom', 'Is hafte ka sale?', { modulePerms: ['reports'] }).allowed, true);
  });

  it('a manager is scoped to their own outlet only', () => {
    const s = scopeFor('manager');
    assert.equal(s.outletId, 'r1');
    assert.equal(decideAsk(s, classifyAsk('Aaj kitna sale hua?'), { outletId: 'r2' }).allowed, false);
  });
});

describe('refusals redirect to someone who can answer', () => {
  it('captain asking sales -> ask the manager', () => {
    assert.equal(ask('captain', 'Aaj kitna sale hua?').redirectTo, 'manager');
  });
  it('manager asking wages -> ask the owner (payroll is owner-only in the app)', () => {
    assert.equal(ask('manager', 'Ramesh ki salary kitni hai?').redirectTo, 'owner');
  });
  it('owner on a plan without AI advice -> refused for the plan, no redirect', () => {
    const d = ask('owner', 'Sales kaise badhau?', { restaurant: STARTER });
    assert.equal(d.allowed, false);
    assert.equal(d.reason, 'plan');
    assert.equal(d.redirectTo, null);
  });
});

describe('the app is the source of truth', () => {
  it('module ticks narrow a built-in role: a manager without Reports cannot ask sales', () => {
    assert.equal(ask('manager', 'Aaj kitna sale hua?', { modulePerms: ['orders'] }).allowed, false);
  });
  it('an unknown role reaches nothing', () => {
    assert.equal(ask('stranger', 'Spicy mein kya accha hai?').allowed, false);
  });
  it('an ask with no recognised domain is not refused here (the brain endpoints still guard it)', () => {
    assert.equal(decideAsk(scopeFor('captain'), null).allowed, true);
  });
});

describe('intents (the grammar filtered through scope)', () => {
  it('a captain can punch and settle', () => {
    const s = scopeFor('captain');
    assert.equal(decideIntent(s, 'punch').allowed, true);
    assert.equal(decideIntent(s, 'settle').allowed, true);
  });
  it('a chef can mark done but not punch', () => {
    const s = scopeFor('kitchen');
    assert.equal(decideIntent(s, 'done').allowed, true);
    assert.equal(decideIntent(s, 'punch').allowed, false);
  });
  it('a custom role with only orders:view cannot punch', () => {
    const s = scopeFor('custom', { modulePerms: ['orders:view'] });
    assert.equal(decideIntent(s, 'punch').allowed, false);
    assert.equal(decideIntent(s, 'query_total').allowed, true);
  });
  it('a custom role ticked orders:punch can punch', () => {
    assert.equal(decideIntent(scopeFor('custom', { modulePerms: ['orders:punch'] }), 'punch').allowed, true);
  });
  it('an intent scope.js has never heard of is refused (fail closed)', () => {
    assert.equal(decideIntent(scopeFor('owner'), 'kitchen_new_thing').allowed, false);
  });
  it('every intent the grammar can produce is mapped', () => {
    for (const i of ['add_item', 'add_multi', 'add_note', 'apply_offer', 'cancel_order', 'done', 'hold', 'hold_order',
      'mode_delivery', 'mode_dinein', 'mode_takeaway', 'next', 'open_counter', 'open_table', 'print', 'punch',
      'query_category', 'query_order', 'query_total', 'query_variants', 'remove_item', 'repeat', 'set_customer',
      'set_quantity', 'settle', 'skip']) {
      assert.ok(KNOWN_INTENTS.includes(i), i);
    }
  });
  it('resolved scope lists allowed intents and domains', () => {
    const s = scopeFor('captain');
    assert.ok(s.intents.includes('punch'));
    assert.ok(!s.domains.includes('sales'));
    assert.ok(s.domains.includes('menu'));
  });
});


describe('notes go only to people whose scope includes the topic', () => {
  it('a stock note reaches a cashier (inventory) but not a captain', () => {
    assert.equal(canReceiveNote(scopeFor('cashier'), 'stock'), true);
    assert.equal(canReceiveNote(scopeFor('captain'), 'stock'), false);
  });

  it('a finer topic still reaches the one role the app shows it to', () => {
    assert.equal(canReceiveNote(scopeFor('owner'), 'wages'), true);
    assert.equal(canReceiveNote(scopeFor('manager'), 'wages'), false);
    assert.equal(canReceiveNote(scopeFor('cashier'), 'wages'), false);
  });

  it('leak watch reaches the owner and nobody else', () => {
    assert.equal(canReceiveNote(scopeFor('owner'), 'leak_watch'), true);
    for (const role of ['manager', 'supervisor', 'cashier', 'captain', 'kitchen']) {
      assert.equal(canReceiveNote(scopeFor(role), 'leak_watch'), false, role);
    }
  });

  it('module permissions reduce which topics a note may reach', () => {
    assert.equal(canReceiveNote(scopeFor('manager'), 'money'), true);
    assert.equal(
      canReceiveNote(
        scopeFor('manager', { modulePerms: ['menu:view', 'orders:full'] }),
        'money',
      ),
      false,
    );
  });

  // Pins the PRECEDENCE, which no role/topic pair can reach today because the
  // domain list and TOPIC_NEEDS do not overlap. `canReceiveNote` takes a plain
  // scope, so the overlap can simply be handed to it: a scope claiming 'wages'
  // in the broad list but not in the finer one. Judged finer-first this is a
  // refusal; OR-ed together it is an approval, and the finer rule never bites.
  it('a finer topic is judged by the finer list alone, not OR-ed with the domains', () => {
    const claimsItBroadly = { noteTopics: ['wages'], topics: [] };
    assert.equal(canReceiveNote(claimsItBroadly, 'wages'), false);
    const holdsItFinely = { noteTopics: [], topics: ['wages'] };
    assert.equal(canReceiveNote(holdsItFinely, 'wages'), true);
  });

  it('an unknown topic reaches nobody, owner included', () => {
    for (const role of ['owner', 'manager', 'cashier']) {
      assert.equal(canReceiveNote(scopeFor(role), 'not_a_topic'), false, role);
      assert.equal(canReceiveNote(scopeFor(role), 'toString'), false, role);
    }
  });
});

// PRD §5.1 / §7: the kitchen may ask menu and recipe questions, even though the
// app's Menu module is closed to them.
describe('chef menu access (PRD §5.1, §7)', () => {
  for (const text of ['Special kya hai?', 'Paneer tikka ki recipe kya hai?', 'Dal makhani kaise banate hai?']) {
    it(`kitchen | "${text}" -> answer`, () => {
      assert.equal(classifyAsk(text)?.domain, 'menu');
      assert.equal(ask('kitchen', text).allowed, true);
    });
  }
  it('the grant is menu only: a chef is still refused sales and bills', () => {
    assert.equal(ask('kitchen', 'Aaj kitna sale hua?').allowed, false);
    assert.equal(ask('kitchen', 'Table 4 ka bill kitna hai?').allowed, false);
  });
  it('the grant does not hand the chef floor menu commands', () => {
    assert.equal(decideIntent(scopeFor('kitchen'), 'query_category').allowed, false);
  });
  it('a custom role is still judged on its ticks alone', () => {
    assert.equal(ask('custom', 'Special kya hai?', { modulePerms: ['orders'] }).allowed, false);
  });
});


describe('B3.3 note routing', () => {
  const restaurant = {
    plan: { tier: 'growth', isActive: true },
  };

  it('allows the owner to receive leak-watch notes', () => {
    assert.equal(
      canRouteNote({
        role: 'owner',
        restaurant,
        outletId: 'r1',
        topic: 'leak_watch',
      }),
      true,
    );
  });

  it('does not send leak-watch notes to a cashier', () => {
    assert.equal(
      canRouteNote({
        role: 'cashier',
        restaurant,
        outletId: 'r1',
        topic: 'leak_watch',
      }),
      false,
    );
  });

  it('allows a cashier to receive stock notes', () => {
    assert.equal(
      canRouteNote({ role: 'cashier', restaurant, outletId: 'r1', topic: 'stock' }),
      true,
    );
  });

  it('does not send stock notes to a captain without stock scope', () => {
    assert.equal(
      canRouteNote({ role: 'captain', restaurant, outletId: 'r1', topic: 'stock' }),
      false,
    );
  });

  it('does not route an unknown topic', () => {
    assert.equal(
      canRouteNote({ role: 'cashier', restaurant, outletId: 'r1', topic: 'unknown_topic' }),
      false,
    );
  });

  it('fails closed for a missing scope or topic', () => {
    assert.equal(canReceiveNote(null, 'stock'), false);
    assert.equal(canReceiveNote({ noteTopics: ['stock'] }, ''), false);
  });
});

describe('B10 trial expiry note scope (#228)', () => {
  const restaurant = {
    _id: 'r1',
    plan: { tier: 'growth', isActive: true },
  };

  it('allows the owner to receive the Chotu trial expiry note', () => {
    assert.equal(
      canRouteNote({ role: 'owner', restaurant, outletId: 'r1', topic: 'chotu_trial' }),
      true,
    );
  });

  it('blocks managers and other staff from receiving the Chotu trial expiry note', () => {
    for (const role of ['manager', 'supervisor', 'cashier', 'captain', 'kitchen']) {
      assert.equal(
        canRouteNote({ role, restaurant, outletId: 'r1', topic: 'chotu_trial' }),
        false,
        role,
      );
    }
  });
});
