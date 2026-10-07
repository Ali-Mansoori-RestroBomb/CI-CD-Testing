import Anthropic from '@anthropic-ai/sdk';
import client, { AI_MODELS } from '../claudeClient.js';

/**
 * One supplier bill (1–5 photos/PDF pages) → structured JSON (spec §7 step 3).
 * No database here. Structured outputs (output_config.format) instead of a
 * forced tool: forced tool_choice is rejected by current Claude models.
 */

const str = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const num = { anyOf: [{ type: 'number' }, { type: 'null' }] };

const LINE = {
  type: 'object',
  additionalProperties: false,
  properties: {
    description: { type: 'string' }, hsn: str, qty: num, unit: str, mrp: num, rate: num, discount: num,
    taxable: num, gstRate: num, cgst: num, sgst: num, igst: num, cess: num, total: num,
    kind: { type: 'string', enum: ['goods', 'fee', 'discount', 'roundoff'] },
  },
  required: ['description', 'hsn', 'qty', 'unit', 'mrp', 'rate', 'discount', 'taxable', 'gstRate', 'cgst', 'sgst', 'igst', 'cess', 'total', 'kind'],
};

export const BILL_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    vendor: { type: 'string', enum: ['hyperpure', 'blinkit', 'zepto', 'other'] },
    supplierName: str, supplierGstin: str, buyerGstin: str,
    invoiceNumber: str, invoiceDate: str,
    legible: { type: 'boolean' },
    lines: { type: 'array', items: LINE },
    totals: {
      type: 'object',
      additionalProperties: false,
      properties: { taxable: num, cgst: num, sgst: num, igst: num, cess: num, roundOff: num, grandTotal: num },
      required: ['taxable', 'cgst', 'sgst', 'igst', 'cess', 'roundOff', 'grandTotal'],
    },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['vendor', 'supplierName', 'supplierGstin', 'buyerGstin', 'invoiceNumber', 'invoiceDate', 'legible', 'lines', 'totals', 'notes'],
};

export const SYSTEM_PROMPT = `You transcribe Indian supplier bills (tax invoices) for a restaurant's stock records. A person reviews every bill before it changes stock, so accuracy matters more than completeness: copy what is printed and use null for anything absent or unreadable — never estimate a number.

Fields:
- supplierName / supplierGstin: the seller. buyerGstin: the GSTIN of the buyer / "bill to" party, if printed.
- invoiceNumber exactly as printed. invoiceDate as YYYY-MM-DD; Indian bills write dates day first (05/10/2026 is 5 October 2026).
- lines: one entry per item row, in printed order. description: the item text as printed, including any pack size ("Amul Taaza Toned Milk 1 L x 12"). qty: the billed quantity. unit: the billed unit as printed (kg, pcs, crate, pkt…). rate: price per billed unit before tax. If only an amount is printed, leave rate null and fill taxable. discount: rupee discount on the line. gstRate: the total GST percent (CGST% + SGST%, or IGST%). cgst/sgst/igst/cess: rupee amounts. total: the line amount including tax, if printed. Numbers only: no currency symbols, no thousands separators.
- kind: "goods" for items; "fee" for delivery, handling, packaging or platform fees and tips; "discount" for a separate discount or coupon row (give its amount as a positive number in taxable); "roundoff" for a round-off row. A discount printed inside an item row goes in that row's discount field instead.
- totals: as printed at the bottom of the bill.
- legible: false if this is not a bill, or most item rows cannot be read.
- notes: short notes a reviewer needs (for example "page 2 is cut off", or the other invoice numbers when one document holds several invoices — then transcribe the items of all of them).

Known layouts:
- vendor "hyperpure": seller Zomato Hyperpure Private Limited ("Hyperpure by Zomato"). Item rows usually carry HSN, quantity, unit price, taxable value and GST split.
- vendor "blinkit": seller shown with Blinkit / Blink Commerce Private Limited, or a marketplace seller on a Blinkit invoice. Item descriptions carry the pack size; quantity counts packs.
- vendor "zepto": seller shown with Zepto, Kiranakart Technologies or a marketplace seller on a Zepto invoice. Item descriptions carry the pack size; quantity counts packs.
- otherwise vendor "other" — including handwritten local bills (no GSTIN, no tax: leave the tax fields null).`;

function block(f) {
  const data = Buffer.from(f.data).toString('base64');
  if (f.contentType === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } };
  return { type: 'image', source: { type: 'base64', media_type: f.contentType, data } };
}

export function buildRequest(files) {
  return {
    model: AI_MODELS.vision,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: BILL_SCHEMA } },
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: [...files.map(block), { type: 'text', text: 'Transcribe this supplier bill.' }] }],
  };
}

export function parseResponse(message) {
  const model = message?.model;
  const usage = { inputTokens: message?.usage?.input_tokens ?? null, outputTokens: message?.usage?.output_tokens ?? null };
  if (message?.stop_reason === 'refusal') return { ok: false, error: 'refused', model, usage };
  if (message?.stop_reason === 'max_tokens') return { ok: false, error: 'incomplete', model, usage };
  const text = (message?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  let bill;
  try { bill = JSON.parse(text); } catch { return { ok: false, error: 'bad_output', model, usage }; }
  if (!bill || typeof bill !== 'object' || !Array.isArray(bill.lines)) return { ok: false, error: 'bad_output', model, usage };
  if (bill.legible === false) return { ok: false, error: 'unreadable', model, usage };
  return { ok: true, bill, model, usage };
}

export function classifyError(err) {
  if (err instanceof Anthropic.APIConnectionTimeoutError) return 'timeout';
  if (err instanceof Anthropic.APIConnectionError) return 'provider_unavailable';
  if (err instanceof Anthropic.RateLimitError) return 'rate_limited';
  if (err instanceof Anthropic.InternalServerError) return 'provider_unavailable';
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'not_configured';
  if (err instanceof Anthropic.BadRequestError) return 'bad_request';
  return 'provider_error';
}

const defaultCreate = (params, opts) => client.beta.messages.create(params, opts);

/** Never throws: every failure is an { ok: false, error } the runner can show. */
export async function extractBill(files, { create = defaultCreate } = {}) {
  // The SDK reports a missing key as a plain Error; say what is wrong instead of "try again".
  if (create === defaultCreate && !process.env.CLAUDE_API_KEY && !process.env.ANTHROPIC_API_KEY) {
    return { ok: false, error: 'not_configured' };
  }
  try {
    const message = await create(buildRequest(files), { timeout: 150_000, maxRetries: 1 });
    return parseResponse(message);
  } catch (err) {
    return { ok: false, error: classifyError(err) };
  }
}
