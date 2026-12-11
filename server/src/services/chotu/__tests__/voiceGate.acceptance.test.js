import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeScopeGate } from '../voiceGate.js';
import { routeUtterance } from '../../voice/voiceRouter.js';

/**
 * Launch gate 6: PRD §5.3's acceptance table, spoken through the real router and
 * the real gate. `refused` = refused with no number; `asked` = allowed as a question
 * to answer; `acted` = allowed as a command.
 */
const RID = '64ab00000000000000000001';
const PLAN = { tier: 'growth', isActive: true, featureOverrides: { brainAsk: true } };

function gate(audits = []) {
  return makeScopeGate({
    loadRestaurant: async () => ({ plan: PLAN, flags: {} }),
    audit: async (row) => { audits.push(row); },
  });
}
async function run(role, transcript, modulePerms = []) {
  const audits = [];
  const req = { params: { restaurantId: RID }, user: { id: 's1', role, modulePerms, restaurantId: RID } };
  const surface = role === 'kitchen' ? 'kitchen' : 'floor';
  const out = await gate(audits).check(req, { transcript, route: routeUtterance(transcript, { surface }) });
  return { outcome: out.refusal ? 'refused' : out.ask ? 'asked' : 'acted', audits, speak: out.refusal?.speak };
}

const NO_REPORTS = ['orders', 'menu', 'team', 'inventory'];

describe('PRD 5.3 role scope acceptance (launch gate 6)', () => {
  const CASES = [
    ['captain', 'Aaj kitna sale hua?', 'refused'],
    ['captain', 'Sales kaise badhau?', 'refused'],
    ['captain', 'Spicy mein kya accha hai?', 'asked'],
    ['kitchen', 'Table 4 ka bill kitna hai?', 'refused'],
    ['cashier', 'Kal se zyada bika kya?', 'refused'],
    ['manager', 'Aaj kitna sale hua?', 'asked'],
    ['manager', 'Ramesh ki salary kitni hai?', 'refused'],
    ['owner', 'Sales kaise badhau?', 'asked'],
    ['captain', '4 log ke liye kitna wait hai?', 'asked'],
    ['captain', 'Kal kitni parties chali gayi, kitna loss?', 'refused'],
    ['kitchen', 'Paneer tikka ki recipe kya hai?', 'asked'],
    ['kitchen', 'Aaj kitna sale hua?', 'refused'],
  ];
  for (const [role, said, want] of CASES) {
    it(`${role}: "${said}" -> ${want}`, async () => {
      assert.equal((await run(role, said)).outcome, want);
    });
  }

  it('custom role without Reports: "Is hafte ka sale?" is refused', async () => {
    assert.equal((await run('custom', 'Is hafte ka sale?', ['orders'])).outcome, 'refused');
  });
});

describe('#266 bug 7: a manager whose Reports tick was removed', () => {
  // Each of these reached the app's answers before: "kitna hua" reads as the cart total.
  for (const said of [
    'Aaj ka sale kitna hua?', 'Aaj ki sale kitni hui?', 'Aaj kitne ki sale hui?', 'Is hafte ka sale?',
    'aaj kitna business hua', 'Aaj ka total kitna hai', 'Is hafte ka report batao',
    'Cash register mein kitna cash hai?',
  ]) {
    it(`"${said}" is refused and audited`, async () => {
      const { outcome, audits, speak } = await run('manager', said, NO_REPORTS);
      assert.equal(outcome, 'refused');
      assert.equal(audits.length, 1);
      assert.doesNotMatch(speak, /₹|\d/);
    });
  }

  it('can still ask for this cart\'s total, which is an orders read', async () => {
    assert.equal((await run('manager', 'Total kitna hua', NO_REPORTS)).outcome, 'acted');
    assert.equal((await run('manager', 'Bill kitna hua', NO_REPORTS)).outcome, 'acted');
  });

  it('can still ask a menu question without punch rights', async () => {
    assert.equal((await run('manager', 'Pancake ki recipe batao', ['menu'])).outcome, 'asked');
  });
});

describe('wrong-domain report questions', () => {
  it('"stock report batao" is a stock question, not a sales one', async () => {
    assert.equal((await run('manager', 'stock report batao', ['inventory'])).outcome, 'asked');
  });
  it('"staff report batao" is a staff question, not a sales one', async () => {
    assert.equal((await run('manager', 'staff report batao', ['team'])).outcome, 'asked');
  });
  for (const said of ['kal ka total', 'kal kitna hua', 'is hafte ka total kitna hai']) {
    it(`"${said}" is the business, not this cart`, async () => {
      assert.equal((await run('manager', said, NO_REPORTS)).outcome, 'refused');
      assert.equal((await run('manager', said)).outcome, 'asked');
    });
  }
});

describe('order speech is still order speech', () => {
  for (const said of [
    'do paneer tikka', 'ek business lunch', 'teen masala chai', 'cash se settle karo', 'bill print karo',
    'Do veg burger?', 'Ek special thali?', 'do veg burger add karo?', 'Do business lunch?', 'do veg burger batao',
    'Kya special hai. Do Americano add karo.',
  ]) {
    it(`"${said}" is not an ask`, async () => {
      assert.equal((await run('captain', said)).outcome, 'acted');
    });
  }
});
