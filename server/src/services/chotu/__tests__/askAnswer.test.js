import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeAskAnswerer, salesPeriod, partySizeIn } from '../askAnswer.js';

function answerer(over = {}) {
  return makeAskAnswerer({
    salesFor: async (rid, preset) => ({ revenue: 12340.4, orders: 45, preset }),
    suggestFor: async () => ({ topic: 'Spicy', names: ['Paneer Tikka', 'Chilli Paneer'] }),
    parseMenuAsk: () => ['spicy'],
    waitFor: async () => ({ table: 5, freeNow: false, minutes: 12 }),
    ...over,
  });
}
const ask = (transcript, a) => answerer().answer({ restaurantId: 'r1', ask: a, transcript });

describe('askAnswer', () => {
  it('reads the sales number the dashboard reads, for the outlet asked about', async () => {
    let seen;
    const a = answerer({ salesFor: async (rid, preset) => { seen = { rid, preset }; return { revenue: 12340.4, orders: 45 }; } });
    const text = await a.answer({ restaurantId: 'r1', ask: { domain: 'sales', kind: 'fact' }, transcript: 'Aaj kitna sale hua?' });
    assert.deepEqual(seen, { rid: 'r1', preset: 'today' });
    assert.match(text, /₹12,340/);
    assert.match(text, /45 order/);
  });

  it('says nothing is settled, rather than ₹0 from a cart, on an empty day', async () => {
    const a = answerer({ salesFor: async () => ({ revenue: 0, orders: 0 }) });
    const text = await a.answer({ restaurantId: 'r1', ask: { domain: 'sales', kind: 'fact' }, transcript: 'aaj ka sale' });
    assert.equal(text, 'Aaj abhi tak koi bill settle nahi hua.');
  });

  it('never guesses at a comparison', async () => {
    assert.equal(await ask('Kal se zyada bika kya?', { domain: 'sales', kind: 'fact' }), null);
  });

  it('leaves advice to the Brain', async () => {
    assert.equal(await ask('Sales kaise badhau?', { domain: 'sales', kind: 'advice' }), null);
  });

  it('answers a menu question from the menu', async () => {
    assert.equal(await ask('Spicy mein kya accha hai?', { domain: 'menu', kind: 'fact' }), 'Spicy mein Paneer Tikka aur Chilli Paneer hai.');
  });

  it('does not invent a recipe', async () => {
    assert.match(await ask('Paneer tikka ki recipe kya hai?', { domain: 'menu', kind: 'fact' }), /Recipe abhi mere paas nahi hai/);
  });

  it('gives minutes and the first table to free', async () => {
    assert.equal(await ask('4 log ke liye kitna wait hai?', { domain: 'tables', topic: 'wait', kind: 'fact' }), '4 log ke liye lagbhag 12 minute, pehle table 5 khali hoga.');
  });

  it('says so when a table is free now', async () => {
    const a = answerer({ waitFor: async () => ({ table: 3, freeNow: true, minutes: 5 }) });
    const text = await a.answer({ restaurantId: 'r1', ask: { domain: 'tables', topic: 'wait', kind: 'fact' }, transcript: 'chaar log ke liye jagah hai kya' });
    assert.equal(text, '4 log ke liye table 3 khali hai, abhi baitha sakte hain.');
  });

  it('returns null for what it cannot answer from the app', async () => {
    assert.equal(await ask('Cash register mein kitna cash hai?', { domain: 'money', kind: 'fact' }), null);
  });

  it('reads the period out of the question', () => {
    assert.equal(salesPeriod('aaj kitna sale hua').preset, 'today');
    assert.equal(salesPeriod('kal kitna sale hua').preset, 'yesterday');
    assert.equal(salesPeriod('is hafte ka sale').preset, 'this_week');
    assert.equal(salesPeriod('is mahine ki bikri').preset, 'this_month');
  });

  it('does not answer a narrower question with the whole-store figure', () => {
    for (const t of [
      'pichhle hafte ka sale', 'last month ka sale', 'parso ka sale', 'kal se zyada bika kya',
      'paneer tikka kitna bika', 'aaj kitni chai biki', 'aaj cash kitna aaya',
    ]) assert.equal(salesPeriod(t), null, t);
  });

  it('reads a party size in digits or words', () => {
    assert.equal(partySizeIn('4 log ke liye'), 4);
    assert.equal(partySizeIn('chaar log ke liye'), 4);
    assert.equal(partySizeIn('kitna wait hai'), null);
  });
});

// ── #267: the narrower business questions, answered directly ────────────────
describe('askAnswer detail (#267)', () => {
  const summary = {
    revenue: 12340, orders: 45, aov: 274.22,
    byPayment: { cash: { orders: 20, revenue: 5000 }, upi: { orders: 25, revenue: 7340 }, card: { orders: 0, revenue: 0 } },
    topItems: [{ name: 'Cappuccino', qty: 30 }, { name: 'Sandwich', qty: 12 }, { name: 'Brownie', qty: 9 }],
    pipeline: { received: 2, preparing: 1, ready: 0 },
  };
  const a = () => answerer({ salesFor: async () => summary });
  const say = (t, ask) => a().answer({ restaurantId: 'r1', ask, transcript: t });

  it('names the top sellers', async () => {
    assert.equal(await say('Aaj sabse zyada kya bika?', { domain: 'sales', kind: 'fact' }),
      'Aaj sabse zyada Cappuccino bika, 30 plate, phir Sandwich aur Brownie.');
  });

  it('reads one tender', async () => {
    assert.equal(await say('aaj cash kitna aaya', { domain: 'sales', kind: 'fact' }), 'Aaj cash mein ₹5,000 aaya, 20 bill.');
    assert.equal(await say('UPI se kitna mila', { domain: 'money', kind: 'fact' }), 'Aaj UPI mein ₹7,340 aaya, 25 bill.');
  });

  it('says a tender with nothing in it took nothing', async () => {
    assert.equal(await say('card se kitna aaya', { domain: 'money', kind: 'fact' }), 'Aaj card mein koi payment nahi aaya.');
  });

  it('counts orders without any money in it', async () => {
    assert.equal(await say('aaj kitne order aaye', { domain: 'orders', kind: 'fact' }),
      'Aaj abhi tak 45 order settle hue. Abhi 3 kitchen mein hain.');
  });

  it('gives the average bill', async () => {
    assert.equal(await say('average bill kitna hai', { domain: 'money', kind: 'fact' }), 'Aaj average bill ₹274 hai, 45 order par.');
  });

  it('still refuses comparisons, older periods and the cash drawer', async () => {
    assert.equal(await say('kal se zyada cash aaya kya', { domain: 'sales', kind: 'fact' }), null);
    assert.equal(await say('pichhle hafte sabse zyada kya bika', { domain: 'sales', kind: 'fact' }), null);
    assert.equal(await say('galla mein kitna cash hai', { domain: 'money', kind: 'fact' }), null);
  });
});

describe('askAnswer detail stays in its lane', () => {
  const a = makeAskAnswerer({
    salesFor: async () => ({ revenue: 100, orders: 5, aov: 20, topItems: [{ name: 'Cappuccino', qty: 3 }], byPayment: {}, pipeline: {} }),
    suggestFor: async () => null, parseMenuAsk: () => [], waitFor: async () => null,
  });
  it('the orders domain does not reach top sellers, which are a sales report', async () => {
    assert.equal(await a.answer({ restaurantId: 'r1', ask: { domain: 'orders', kind: 'fact' }, transcript: 'sabse zyada order kya hai' }), null);
  });
  it('the sales domain does', async () => {
    assert.match(await a.answer({ restaurantId: 'r1', ask: { domain: 'sales', kind: 'fact' }, transcript: 'aaj sabse zyada kya bika' }), /Cappuccino/);
  });
  it('another period is not answered with today', async () => {
    assert.equal(await a.answer({ restaurantId: 'r1', ask: { domain: 'orders', kind: 'fact' }, transcript: 'do din pehle kitne order the' }), null);
  });
});
