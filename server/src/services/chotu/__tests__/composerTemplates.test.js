import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_LANGS } from '../../../models/ChotuNote.js';
import { NIGHT_QUESTION, INBOUND_REPLY, renderTemplate, nightBody, nightGentleLine, pickLang } from '../composer/templates.js';
import { checkDigits } from '../composer/digitGuard.js';

const KINDS = ['morning', 'night', 'monday', 'alert'];
const AUDIENCES = ['owner', 'manager'];
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}\u20E3\uFE0F]/u;

const items = [
  { id: 'a', outletId: 'o1', kind: 'alert', body: 'Paneer 600 g bacha, 7:40 tak chalega.', facts: { grams: 600 }, deepLink: 'https://app.restrobomb.com/inv' },
  { id: 'b', outletId: 'o1', kind: 'alert', body: 'Kal ₹38,420 ki sale hui.', facts: { sales: 38420 } },
];

function stripQuestion(out) {
  let s = out;
  for (const aud of AUDIENCES) for (const l of NOTE_LANGS) s = s.replace(NIGHT_QUESTION[aud][l], '');
  return s;
}

test('every kind x lang x audience: non-empty, no emoji, digit-guard ok', () => {
  for (const kind of KINDS) for (const lang of NOTE_LANGS) for (const audience of AUDIENCES) {
    const out = renderTemplate({ kind, lang, audience, name: 'Swati', items });
    assert.ok(out.trim().length > 0);
    assert.doesNotMatch(out, EMOJI);
    const facts = { bodies: items.map((i) => i.body), facts: items.map((i) => i.facts), deepLinks: items.map((i) => i.deepLink) };
    const r = checkDigits(stripQuestion(out), facts, { tz: 'Asia/Kolkata', maxListMarker: items.length });
    assert.equal(r.ok, true, `${kind}/${lang}/${audience}: ${r.offending}`);
  }
});

test('empty items never give an empty message or emoji', () => {
  for (const kind of KINDS) for (const lang of NOTE_LANGS) for (const audience of AUDIENCES) {
    const out = renderTemplate({ kind, lang, audience, name: null, items: [] });
    assert.ok(out.trim().length > 0);
    assert.doesNotMatch(out, EMOJI);
  }
});

test('morning: one item has no header; two get header and numbered lines; first link once', () => {
  const one = renderTemplate({ kind: 'morning', lang: 'hinglish', audience: 'owner', name: 'Swati', items: [items[1]] });
  assert.ok(!one.includes('Aaj dhyaan do:'));
  assert.ok(one.startsWith('Good morning Swati.'));
  const two = renderTemplate({ kind: 'morning', lang: 'hinglish', audience: 'owner', name: null, items });
  assert.ok(two.startsWith('Good morning boss.'));
  assert.ok(two.includes('Aaj dhyaan do:'));
  assert.ok(two.includes('\n1. Paneer'));
  assert.ok(two.includes('\n2. Kal'));
  assert.equal(two.split('https://app.restrobomb.com/inv').length - 1, 1);
  assert.ok(two.trimEnd().endsWith('https://app.restrobomb.com/inv'));
});

test('morning greetings: hi and manager without name', () => {
  assert.ok(renderTemplate({ kind: 'morning', lang: 'hi', audience: 'owner', name: null, items: [] }).startsWith('सुप्रभात बॉस।'));
  assert.ok(renderTemplate({ kind: 'morning', lang: 'en', audience: 'manager', name: null, items: [] }).startsWith('Good morning.'));
});

test('night ends with the fixed question per audience', () => {
  const o = renderTemplate({ kind: 'night', lang: 'hinglish', audience: 'owner', items });
  assert.ok(o.endsWith('Aaj ka din kaisa raha? 1 se 5 bhejo.'));
  const m = renderTemplate({ kind: 'night', lang: 'en', audience: 'manager', items });
  assert.ok(m.endsWith('How was the shift today? Reply 1 to 5.'));
  assert.equal(NIGHT_QUESTION.owner.hi, 'आज का दिन कैसा रहा? 1 से 5 भेजो।');
  assert.equal(NIGHT_QUESTION.manager.hi, 'आज की शिफ्ट कैसी रही? 1 से 5 भेजो।');
  assert.equal(NIGHT_QUESTION.manager.hinglish, 'Aaj ka shift kaisa raha? 1 se 5 bhejo.');
  assert.equal(NIGHT_QUESTION.owner.en, 'How was today? Reply 1 to 5.');
});

test('night helpers: body and gentle line are digit-free text', () => {
  assert.equal(nightBody({ lang: 'en', items: [] }), '');
  assert.ok(nightBody({ lang: 'en', items }).includes('Kal ₹38,420'));
  for (const l of NOTE_LANGS) {
    for (const a of AUDIENCES) {
      const g = nightGentleLine({ lang: l, audience: a });
      assert.ok(g.length > 0);
      assert.doesNotMatch(g, /\d/);
    }
  }
});

test('monday opens with the one move then remaining plain lines', () => {
  const out = renderTemplate({ kind: 'monday', lang: 'hinglish', audience: 'owner', items });
  assert.ok(out.startsWith('Is hafte ek kaam: Paneer 600 g bacha'));
  assert.ok(out.includes('\nKal ₹38,420 ki sale hui.'));
  assert.ok(renderTemplate({ kind: 'monday', lang: 'en', audience: 'owner', items }).startsWith('One thing this week:'));
  assert.ok(renderTemplate({ kind: 'monday', lang: 'hi', audience: 'owner', items }).startsWith('इस हफ्ते एक काम:'));
});

test('alert: one line per item, each body once', () => {
  const out = renderTemplate({ kind: 'alert', lang: 'en', audience: 'manager', items });
  for (const i of items) assert.equal(out.split(i.body).length - 1, 1);
  assert.equal(out.split('\n').filter((l) => l.includes('Paneer') || l.includes('Kal')).length, 2);
});

test('lang null or unknown behaves as hinglish', () => {
  const base = renderTemplate({ kind: 'morning', lang: 'hinglish', audience: 'owner', name: 'S', items });
  assert.equal(renderTemplate({ kind: 'morning', lang: null, audience: 'owner', name: 'S', items }), base);
  assert.equal(renderTemplate({ kind: 'morning', lang: 'fr', audience: 'owner', name: 'S', items }), base);
  assert.equal(pickLang('fr'), 'hinglish');
  assert.equal(pickLang(undefined), 'hinglish');
  assert.equal(pickLang('hi'), 'hi');
});

test('empty body and undefined facts never print undefined/null', () => {
  const odd = [{ id: 'x', outletId: 'o', kind: 'alert', body: '', facts: undefined }];
  for (const kind of KINDS) {
    const out = renderTemplate({ kind, lang: 'en', audience: 'owner', name: undefined, items: odd });
    assert.doesNotMatch(out, /undefined|null/);
    assert.ok(out.trim().length > 0);
  }
});

test('10 alerts sharing one deep link: 10 lines, link once', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ id: `i${i}`, outletId: 'o', kind: 'alert', body: `Item${i} khatam`, deepLink: 'https://x.test/l' }));
  const out = renderTemplate({ kind: 'alert', lang: 'hinglish', audience: 'manager', items: many });
  assert.equal(out.split('\n').filter((l) => l.startsWith('Item')).length, 10);
  assert.equal(out.split('https://x.test/l').length - 1, 1);
});

test('night: the deep link travels inside nightBody and the message is body + gentle + question', () => {
  for (const lang of NOTE_LANGS) for (const audience of AUDIENCES) {
    const body = nightBody({ lang, items });
    assert.equal(body.split('https://app.restrobomb.com/inv').length - 1, 1);
    const expected = [body, nightGentleLine({ lang, audience }), NIGHT_QUESTION[audience][lang]].filter(Boolean).join('\n');
    assert.equal(renderTemplate({ kind: 'night', lang, audience, items }), expected);
  }
});

// B5.2 (#211): the four lines Chotu says back to an inbound reply.
test('INBOUND_REPLY: every intent in every language, one line, no emoji', () => {
  for (const intent of ['score', 'stop', 'less', 'help']) {
    for (const lang of NOTE_LANGS) {
      const line = INBOUND_REPLY[intent][lang];
      assert.equal(typeof line, 'string', `${intent}/${lang}`);
      assert.ok(line.trim().length > 0, `${intent}/${lang} is empty`);
      assert.ok(!EMOJI.test(line), `${intent}/${lang} has an emoji`);
      assert.ok(!line.includes('\n'), `${intent}/${lang} is more than one line`);
    }
  }
});

test('the help line names both of the only two preferences inbound can change', () => {
  assert.match(INBOUND_REPLY.help.hinglish, /1 se 5/);
  assert.match(INBOUND_REPLY.help.hinglish, /kam/);
  assert.match(INBOUND_REPLY.help.hinglish, /stop/);
});
