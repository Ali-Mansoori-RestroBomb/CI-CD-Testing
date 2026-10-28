import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeMessage } from '../composer.js';
import { renderTemplate, nightBody, NIGHT_QUESTION } from '../composer/templates.js';

const fakeLlm = (result) => {
  const calls = [];
  return {
    calls,
    messages: {
      async create(params, options) {
        calls.push({ params, options });
        if (result instanceof Error) throw result;
        return { content: [{ type: 'text', text: result }] };
      },
    },
  };
};
const fakeBudget = (result = { allowed: true, used: 1, limit: 10 }) => {
  const calls = [];
  const fn = async (...args) => {
    calls.push(args);
    if (result instanceof Error) throw result;
    return result;
  };
  fn.calls = calls;
  return fn;
};

const ITEMS = [
  { body: 'Kal ₹38,420 ki sale hui', facts: { sales: 38420 }, deepLink: 'https://app.restrobomb.com/x', outletId: 'o1', kind: 'morning' },
  { body: 'Paneer 600 g bacha hai', facts: { stockG: 600 }, outletId: 'o1', kind: 'morning' },
];
const msg = (over = {}) => ({ personKey: 'p1', kind: 'morning', items: ITEMS, ...over });
const ctx = (over = {}) => ({
  lang: 'hinglish', audience: 'owner', name: 'Raj', tz: 'Asia/Kolkata',
  budget: { restaurantId: 'r1', planTier: 'growth' },
  llm: fakeLlm('Raj, kal ₹38,420 ki sale. Paneer 600 g bacha.'),
  checkBudget: fakeBudget(),
  now: new Date('2026-10-28T03:00:00Z'),
  ...over,
});
const tpl = (m, c) => renderTemplate({ kind: m.kind, lang: c.lang, audience: c.audience, name: c.name, items: m.items });

test('alert → template, alert_kind; no budget check, no llm call', async () => {
  const c = ctx();
  const m = msg({ kind: 'alert' });
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'alert_kind', llmCalls: 0 });
  assert.equal(c.llm.calls.length, 0);
  assert.equal(c.checkBudget.calls.length, 0);
});

test('morning: valid llm text → via llm, first deep link appended', async () => {
  const c = ctx();
  const r = await composeMessage(msg(), c);
  assert.deepEqual(r, {
    text: 'Raj, kal ₹38,420 ki sale. Paneer 600 g bacha.\nhttps://app.restrobomb.com/x',
    via: 'llm', reason: null, llmCalls: 1,
  });
  assert.equal(c.llm.calls.length, 1);
  assert.deepEqual(c.checkBudget.calls, [['r1', 'growth', 'llm']]);
});

test('monday: no deep link on any item → llm text alone', async () => {
  const items = [{ body: 'Is hafte 23 regulars wapas laao', facts: { n: 23 }, outletId: 'o1' }];
  const c = ctx({ llm: fakeLlm('Is hafte 23 regulars wapas laao.') });
  const r = await composeMessage(msg({ kind: 'monday', items }), c);
  assert.equal(r.text, 'Is hafte 23 regulars wapas laao.');
  assert.equal(r.via, 'llm');
});

test('llm adds ₹45,000 not in facts → template, guard_digits', async () => {
  const c = ctx({ llm: fakeLlm('Kal ₹45,000 ki sale hui.') });
  const m = msg();
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'guard_digits', llmCalls: 1 });
});

test('emoji → guard_emoji', async () => {
  const r = await composeMessage(msg(), ctx({ llm: fakeLlm('Kal ₹38,420 ki sale 🎉') }));
  assert.equal(r.via, 'template');
  assert.equal(r.reason, 'guard_emoji');
  assert.equal(r.llmCalls, 1);
});

test('llm throws → llm_error', async () => {
  const r = await composeMessage(msg(), ctx({ llm: fakeLlm(new Error('boom')) }));
  assert.equal(r.via, 'template');
  assert.equal(r.reason, 'llm_error');
  assert.equal(r.llmCalls, 1);
});

test('timeout → llm_timeout', async () => {
  const err = Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
  const r = await composeMessage(msg(), ctx({ llm: fakeLlm(err) }));
  assert.equal(r.via, 'template');
  assert.equal(r.reason, 'llm_timeout');
  assert.equal(r.llmCalls, 1);
});

test('budget denied → template, budget; llm not called', async () => {
  const c = ctx({ checkBudget: fakeBudget({ allowed: false, used: 10, limit: 10 }) });
  const m = msg();
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'budget', llmCalls: 0 });
  assert.equal(c.llm.calls.length, 0);
});

test('empty llm text → empty_llm', async () => {
  const r = await composeMessage(msg(), ctx({ llm: fakeLlm('   ') }));
  assert.equal(r.reason, 'empty_llm');
  assert.equal(r.via, 'template');
  assert.equal(r.llmCalls, 1);
});

test('601 chars → guard_length; 600 passes', async () => {
  const long = await composeMessage(msg(), ctx({ llm: fakeLlm('a'.repeat(601)) }));
  assert.equal(long.reason, 'guard_length');
  const ok = await composeMessage(msg(), ctx({ llm: fakeLlm('a'.repeat(600)) }));
  assert.equal(ok.via, 'llm');
});

test('night success: template body + llm line + owner hinglish question', async () => {
  const items = [{ body: 'Aaj ₹41,200 ki sale', facts: { sales: 41200 }, deepLink: 'https://app.restrobomb.com/n', outletId: 'o1' }];
  const c = ctx({ llm: fakeLlm('Achha din tha, aaram karo.') });
  const r = await composeMessage(msg({ kind: 'night', items }), c);
  assert.equal(r.via, 'llm');
  assert.equal(r.llmCalls, 1);
  assert.ok(r.text.includes(nightBody({ items })));
  assert.ok(r.text.includes('Achha din tha, aaram karo.'));
  assert.ok(r.text.endsWith(NIGHT_QUESTION.owner.hinglish));
  assert.equal(r.text, [nightBody({ items }), 'Achha din tha, aaram karo.', NIGHT_QUESTION.owner.hinglish].join('\n'));
});

test('night llm line with stray digit → template night', async () => {
  const items = [{ body: 'Aaj ₹41,200 ki sale', facts: { sales: 41200 }, outletId: 'o1' }];
  const c = ctx({ llm: fakeLlm('Kal 9 baje milte hain.') });
  const m = msg({ kind: 'night', items });
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'guard_digits', llmCalls: 1 });
});

test('night llm line with a newline → template, guard_length', async () => {
  const c = ctx({ llm: fakeLlm('Achha din.\nAaram karo.') });
  const m = msg({ kind: 'night' });
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'guard_length', llmCalls: 1 });
});

test('manager night en → ends with the manager en question', async () => {
  const c = ctx({ lang: 'en', audience: 'manager', name: null, llm: fakeLlm('Good work today.') });
  const r = await composeMessage(msg({ kind: 'night' }), c);
  assert.equal(r.via, 'llm');
  assert.ok(r.text.endsWith('How was the shift today? Reply 1 to 5.'));
});

test('budget charged to items[0].outletId when budget.restaurantId absent', async () => {
  const c = ctx({ budget: { planTier: 'pro' } });
  await composeMessage(msg(), c);
  assert.deepEqual(c.checkBudget.calls, [['o1', 'pro', 'llm']]);
});

test('lang fr → hinglish template and question', async () => {
  const c = ctx({ lang: 'fr', llm: fakeLlm(new Error('down')) });
  const m = msg({ kind: 'night' });
  const r = await composeMessage(m, c);
  assert.equal(r.text, renderTemplate({ kind: 'night', lang: 'hinglish', audience: 'owner', items: m.items }));
  assert.ok(r.text.endsWith(NIGHT_QUESTION.owner.hinglish));
  const ok = await composeMessage(m, ctx({ lang: 'fr', llm: fakeLlm('Aaram karo.') }));
  assert.ok(ok.text.endsWith(NIGHT_QUESTION.owner.hinglish));
});

test('never throws: checkBudget that throws → template, budget', async () => {
  const c = ctx({ checkBudget: fakeBudget(new Error('redis down')) });
  const m = msg();
  const r = await composeMessage(m, c);
  assert.deepEqual(r, { text: tpl(m, c), via: 'template', reason: 'budget', llmCalls: 0 });
  assert.equal(c.llm.calls.length, 0);
});

test('unknown kind → TypeError (programmer error)', async () => {
  await assert.rejects(composeMessage(msg({ kind: 'weekly' }), ctx()), TypeError);
});
