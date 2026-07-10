import { test, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAdvisorWhatsApp, deliverAdvisor, sendAdvisorBrief,
  __setGatewaySend, __setAdvisorForTest,
} from './advisorDelivery.js';

const restaurant = { _id: 'r1', name: 'Sip & Kush', owner: { phone: '9876543210' } };
const advisor = { items: [
  { title: '⚠️ Avocado khatam — reorder karo' },
  { title: '💸 3 bill unpaid — ₹880 pending' },
] };

describe('advisor whatsapp delivery', () => {
  let calls;
  beforeEach(() => { calls = []; __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; }); });

  test('formats a brief with the top items (Hinglish)', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', advisor);
    assert.match(msg, /Sip & Kush/);
    assert.match(msg, /Avocado khatam/);
    assert.match(msg, /bill unpaid/);
  });

  test('format returns null when no items', () => {
    assert.equal(formatAdvisorWhatsApp('X', { items: [] }), null);
    assert.equal(formatAdvisorWhatsApp('X', null), null);
  });

  test('brief prepends acknowledgments above the items', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', {
      acknowledgments: ['✅ Milk theek ho gaya — badhiya!'],
      items: [{ title: '⚠️ Avocado khatam' }],
    });
    const ackIdx = msg.indexOf('Milk theek');
    const itemIdx = msg.indexOf('Avocado khatam');
    assert.ok(ackIdx > -1 && itemIdx > -1 && ackIdx < itemIdx);   // ack appears before items
  });

  test('brief sends when there are only acknowledgments (no items)', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', {
      acknowledgments: ['✅ Milk theek ho gaya — badhiya!'],
      items: [],
    });
    assert.match(msg, /Milk theek/);
  });

  test('format returns null when no items and no acknowledgments', () => {
    assert.equal(formatAdvisorWhatsApp('X', { items: [], acknowledgments: [] }), null);
  });

  test('brief includes the awareness summary line when present', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', {
      awareness: { summary: 'High-volume counter; peak 20:00.' },
      acknowledgments: [],
      items: [{ title: '⚠️ Avocado khatam' }],
    });
    assert.match(msg, /Sling ne seekha/);
    assert.match(msg, /High-volume counter/);
  });

  test('brief omits the awareness line when profile absent', () => {
    const msg = formatAdvisorWhatsApp('Sip & Kush', { awareness: null, acknowledgments: [], items: [{ title: 'x' }] });
    assert.doesNotMatch(msg, /Sling ne seekha/);
  });

  test('format returns null when only awareness is present (no items, no acknowledgments)', () => {
    assert.equal(formatAdvisorWhatsApp('X', {
      awareness: { summary: 'High-volume counter; peak 20:00.' },
      items: [],
      acknowledgments: [],
    }), null);
  });

  test('deliverAdvisor sends from the platform number to the owner', async () => {
    await deliverAdvisor(restaurant, 'hello');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].to, '9876543210');
    assert.equal(calls[0].kind, 'text');
    assert.equal(calls[0].payload.text, 'hello');
    assert.ok(calls[0].instanceKey);   // platform instance key
  });

  test('deliverAdvisor blocks when no owner phone', async () => {
    const r = await deliverAdvisor({ _id: 'r1', name: 'X', owner: {} }, 'hi');
    assert.equal(r.status, 'blocked');
    assert.equal(calls.length, 0);
  });

  test('sendAdvisorBrief fetches, formats, and delivers', async () => {
    __setAdvisorForTest(async () => advisor);
    const r = await sendAdvisorBrief(restaurant);
    assert.notEqual(r.status, 'skipped');
    assert.equal(calls.length, 1);
    assert.match(calls[0].payload.text, /Avocado khatam/);
  });

  test('sendAdvisorBrief skips when the advisor has no items', async () => {
    __setAdvisorForTest(async () => ({ items: [] }));
    const r = await sendAdvisorBrief(restaurant);
    assert.equal(r.status, 'skipped');
    assert.equal(calls.length, 0);
  });
});
