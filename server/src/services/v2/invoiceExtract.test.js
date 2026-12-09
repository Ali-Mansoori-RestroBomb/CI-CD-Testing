import { test } from 'node:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { buildRequest, parseResponse, classifyError, extractBill, BILL_SCHEMA } from './invoiceExtract.js';

const rawBill = {
  vendor: 'hyperpure', supplierName: 'Zomato Hyperpure Private Limited', supplierGstin: '27AAACZ1234A1Z5', buyerGstin: null,
  invoiceNumber: 'HP/24/991', invoiceDate: '2026-10-01', legible: true,
  lines: [{ description: 'Amul Taaza 1L x 12', hsn: '0401', qty: 2, unit: 'crate', mrp: 720, rate: 600, discount: null, taxable: 1200, gstRate: 5, cgst: 30, sgst: 30, igst: null, cess: null, total: 1260, kind: 'goods' }],
  totals: { taxable: 1200, cgst: 30, sgst: 30, igst: null, cess: null, roundOff: null, grandTotal: 1260 },
  notes: [],
};
const message = (over = {}) => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 1500, output_tokens: 800 },
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(rawBill) }], ...over });

test('request: images as base64 image blocks, PDFs as document blocks, structured output, no forced tool', () => {
  const p = buildRequest([
    { contentType: 'image/jpeg', data: Buffer.from('jpg') },
    { contentType: 'application/pdf', data: Buffer.from('%PDF') },
  ]);
  const [img, pdf, text] = p.messages[0].content;
  assert.deepEqual(img, { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from('jpg').toString('base64') } });
  assert.deepEqual(pdf, { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: Buffer.from('%PDF').toString('base64') } });
  assert.equal(text.type, 'text');
  assert.deepEqual(p.output_config.format, { type: 'json_schema', schema: BILL_SCHEMA });
  assert.equal(p.tool_choice, undefined);
  assert.equal(p.tools, undefined);
  assert.equal(p.max_tokens, 16000);
  assert.ok(p.system.includes('Hyperpure'));
});

test('schema is strict: every object closes additionalProperties and requires all its keys', () => {
  const walk = (s) => {
    if (s.anyOf) assert.ok(s.anyOf.some((x) => x.type === 'null'), 'nullable via anyOf');
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort());
      Object.values(s.properties).forEach(walk);
    }
    if (s.items) walk(s.items);
  };
  walk(BILL_SCHEMA);
});

test('parse: good JSON, refusal, truncation, unreadable, garbage', () => {
  const ok = parseResponse(message());
  assert.equal(ok.ok, true);
  assert.equal(ok.bill.invoiceNumber, 'HP/24/991');
  assert.deepEqual(ok.usage, { inputTokens: 1500, outputTokens: 800 });
  assert.equal(parseResponse(message({ stop_reason: 'refusal' })).error, 'refused');
  assert.equal(parseResponse(message({ stop_reason: 'max_tokens' })).error, 'incomplete');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: JSON.stringify({ ...rawBill, legible: false }) }] })).error, 'unreadable');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: '{not json' }] })).error, 'bad_output');
  assert.equal(parseResponse(message({ content: [{ type: 'text', text: '{"lines": "nope"}' }] })).error, 'bad_output');
});

test('errors are classified, most specific first', () => {
  assert.equal(classifyError(new Anthropic.APIConnectionTimeoutError()), 'timeout');
  assert.equal(classifyError(new Anthropic.APIConnectionError({ message: 'x' })), 'provider_unavailable');
  assert.equal(classifyError(new Anthropic.RateLimitError(429, {}, 'slow', new Headers())), 'rate_limited');
  assert.equal(classifyError(new Anthropic.InternalServerError(500, {}, 'oops', new Headers())), 'provider_unavailable');
  assert.equal(classifyError(new Anthropic.BadRequestError(400, {}, 'bad', new Headers())), 'bad_request');
  assert.equal(classifyError(new Anthropic.AuthenticationError(401, {}, 'key', new Headers())), 'not_configured');
  assert.equal(classifyError(new Error('?')), 'provider_error');
});

test('extractBill never throws', async () => {
  const files = [{ contentType: 'image/png', data: Buffer.from('p') }];
  const good = await extractBill(files, { create: async (params, opts) => { assert.deepEqual(opts, { timeout: 150_000, maxRetries: 1 }); return message(); } });
  assert.equal(good.ok, true);
  const bad = await extractBill(files, { create: async () => { throw new Anthropic.RateLimitError(429, {}, 'slow', new Headers()); } });
  assert.deepEqual(bad, { ok: false, error: 'rate_limited' });
  // The default caller refuses up front when no key is configured.
  const saved = [process.env.CLAUDE_API_KEY, process.env.ANTHROPIC_API_KEY];
  delete process.env.CLAUDE_API_KEY; delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(await extractBill(files), { ok: false, error: 'not_configured' });
  if (saved[0] !== undefined) process.env.CLAUDE_API_KEY = saved[0];
  if (saved[1] !== undefined) process.env.ANTHROPIC_API_KEY = saved[1];
});
