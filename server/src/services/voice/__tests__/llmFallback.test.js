import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLlmFallback } from '../llmFallback.js';

const MENU = [{ _id: 'b1', name: 'BBQ Chicken', category: 'Grill' }, { _id: 'p1', name: 'Pancakes' }];

test('returns null (tier off) without any key', () => {
  assert.equal(createLlmFallback({ openaiKey: undefined, anthropicKey: undefined }), null);
});

test('openai path parses + validates itemIds against the menu', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"intent":"add","lines":[{"itemId":"b1","qty":1},{"itemId":"FAKE","qty":2}]}' } }] }) });
  const llm = createLlmFallback({ fetchImpl, openaiKey: 'k' });
  assert.equal(llm.provider, 'openai');
  const r = await llm.parse('haa 1 barbeque chicken add kar do', MENU);
  assert.equal(r.intent, 'add');
  assert.equal(r.lines.length, 1); // FAKE id dropped
  assert.equal(r.lines[0].itemId, 'b1');
  assert.equal(r.lines[0].name, 'BBQ Chicken');
});

test('anthropic path parses its response shape', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => ({ content: [{ text: '{"intent":"add","lines":[{"itemId":"p1","qty":2,"variantLabel":"Half"}]}' }] }) });
  const llm = createLlmFallback({ fetchImpl, openaiKey: undefined, anthropicKey: 'k' });
  assert.equal(llm.provider, 'anthropic');
  const r = await llm.parse('do pan cakes', MENU);
  assert.equal(r.lines[0].itemId, 'p1');
  assert.equal(r.lines[0].qty, 2);
  assert.equal(r.lines[0].variantHint, 'Half');
});

test('model failure / none intent / all-invalid ids → null (deterministic result stands)', async () => {
  const bad = createLlmFallback({ fetchImpl: async () => ({ ok: false }), openaiKey: 'k' });
  assert.equal(await bad.parse('x', MENU), null);
  const none = createLlmFallback({ fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: '{"intent":"none","lines":[]}' } }] }) }), openaiKey: 'k' });
  assert.equal(await none.parse('kya scene hai', MENU), null);
});
