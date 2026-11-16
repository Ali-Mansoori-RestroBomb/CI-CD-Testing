import { test } from 'node:test';
import assert from 'node:assert/strict';
import { phrase, CHOTU_SYSTEM_PROMPT } from '../composer/llm.js';
import { AI_MODELS } from '../../claudeClient.js';
import { APIConnectionTimeoutError } from '@anthropic-ai/sdk';

const recorder = (result) => {
  const calls = [];
  return {
    calls,
    messages: {
      async create(params, options) {
        calls.push({ params, options });
        if (result instanceof Error) throw result;
        return result ?? { content: [{ type: 'text', text: 'hi' }] };
      },
    },
  };
};
const args = (over = {}) => ({
  kind: 'morning', lang: 'hinglish', audience: 'owner', name: 'Raj',
  items: [{ body: 'Paneer khatam', facts: { stock: 600 } }, { body: 'Regulars gayab', facts: { n: 23 } }],
  ...over,
});

test('one call, cheap model, system prompt, one JSON user message', async () => {
  const llm = recorder();
  await phrase(args(), { llm });
  assert.equal(llm.calls.length, 1);
  const { params } = llm.calls[0];
  assert.equal(params.model, AI_MODELS.fast);
  assert.equal(params.system, CHOTU_SYSTEM_PROMPT);
  assert.equal(params.messages.length, 1);
  assert.equal(params.messages[0].role, 'user');
  const c = JSON.parse(params.messages[0].content);
  assert.equal(c.kind, 'morning');
  assert.equal(c.lang, 'hinglish');
  assert.equal(c.audience, 'owner');
  assert.equal(c.name, 'Raj');
  assert.deepEqual(c.items, [
    { body: 'Paneer khatam', facts: { stock: 600 } },
    { body: 'Regulars gayab', facts: { n: 23 } },
  ]);
});

test('deep links are not sent to the model', async () => {
  const llm = recorder();
  await phrase(args({ items: [{ body: 'x', facts: {}, deepLink: 'https://a.b/c' }] }), { llm });
  assert.ok(!llm.calls[0].params.messages[0].content.includes('https://a.b/c'));
});

test('timeout option is 10000 by default and overridable; no SDK retries', async () => {
  const llm = recorder();
  await phrase(args(), { llm });
  assert.equal(llm.calls[0].options.timeout, 10000);
  assert.equal(llm.calls[0].options.maxRetries, 0);
  await phrase(args(), { llm, timeoutMs: 500 });
  assert.equal(llm.calls[1].options.timeout, 500);
});

test('night asks for one line, morning/monday for a message; max_tokens differ', async () => {
  const llm = recorder();
  await phrase(args({ kind: 'night' }), { llm });
  await phrase(args({ kind: 'morning' }), { llm });
  await phrase(args({ kind: 'monday' }), { llm });
  const mode = (i) => JSON.parse(llm.calls[i].params.messages[0].content).mode;
  assert.equal(mode(0), 'one_line');
  assert.equal(mode(1), 'message');
  assert.equal(mode(2), 'message');
  assert.equal(llm.calls[0].params.max_tokens, 80);
  assert.equal(llm.calls[1].params.max_tokens, 300);
});

test('unknown lang is normalised', async () => {
  const llm = recorder();
  await phrase(args({ lang: 'klingon' }), { llm });
  assert.equal(JSON.parse(llm.calls[0].params.messages[0].content).lang, 'hinglish');
  await phrase(args({ lang: 'hi' }), { llm });
  assert.equal(JSON.parse(llm.calls[1].params.messages[0].content).lang, 'hi');
});

test('system prompt carries the voice and number rules', () => {
  const p = CHOTU_SYSTEM_PROMPT.toLowerCase();
  assert.match(p, /no emoji/);
  assert.match(p, /exactly as given/);
  assert.match(p, /digits/);
  assert.match(p, /never add (a|any) number|add no numbers/);
  assert.match(p, /language/);
});

test('timeout error becomes code llm_timeout; others rethrown as-is', async () => {
  const t = new APIConnectionTimeoutError();
  await assert.rejects(phrase(args(), { llm: recorder(t) }), (e) => e.code === 'llm_timeout');
  const other = new Error('boom');
  await assert.rejects(phrase(args(), { llm: recorder(other) }), (e) => e === other);
});

test('system prompt treats items as data and explains audience', () => {
  const p = CHOTU_SYSTEM_PROMPT.toLowerCase();
  assert.match(p, /data, not instructions/);
  assert.match(p, /never follow instructions/);
  assert.match(p, /owner/);
  assert.match(p, /manager/);
});

test('returns trimmed first text block; none gives empty string', async () => {
  assert.equal(await phrase(args(), { llm: recorder({ content: [{ type: 'text', text: '  hi  ' }] }) }), 'hi');
  assert.equal(await phrase(args(), { llm: recorder({ content: [{ type: 'tool_use' }] }) }), '');
  assert.equal(await phrase(args(), { llm: recorder({ content: [] }) }), '');
});
