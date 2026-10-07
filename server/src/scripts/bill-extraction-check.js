/**
 * Go/no-go for bill reading (spec §10): run ≥ 20 real bills (≥ 5 each of
 * Hyperpure, Blinkit, Zepto and handwritten local) BEFORE turning on
 * INVOICE_EXTRACTION_ENABLED anywhere. Real bills stay out of git — keep them in
 * a local folder with a hand-checked <name>.expected.json beside each file.
 *
 *   BILL_EXTRACTION_LIVE=1 node src/scripts/bill-extraction-check.js ~/bills [--min=0.9]
 *
 * Every run calls Claude once per bill and spends real money.
 */
import 'dotenv/config'; // claudeClient reads the key at import time; server.js is not loaded here
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };

export function scoreBill(expected, actual) {
  const misses = [];
  let linesRight = 0;
  const goods = (actual.lines || []).filter((l) => (l.kind ?? 'goods') === 'goods');
  expected.lines.forEach((e, i) => {
    const a = goods[i];
    if (!a) { misses.push(`${e.description}: missing`); return; }
    const wrong = [];
    if (!(Math.abs((a.qty ?? NaN) - e.qty) <= 0.001)) wrong.push(`qty ${a.qty} ≠ ${e.qty}`);
    if (!(Math.abs((a.rate ?? NaN) - e.rate) <= 0.01)) wrong.push(`rate ${a.rate} ≠ ${e.rate}`);
    if (a.gstRate !== e.gstRate) wrong.push(`gst ${a.gstRate} ≠ ${e.gstRate}`);
    if (wrong.length) misses.push(`${e.description}: ${wrong.join(', ')}`); else linesRight += 1;
  });
  const totalRight = Math.abs((actual.totals?.grandTotal ?? NaN) - expected.grandTotal) <= 1;
  if (!totalRight) misses.push(`total ${actual.totals?.grandTotal} ≠ ${expected.grandTotal}`);
  return { lines: expected.lines.length, linesRight, totalRight, misses };
}

async function main() {
  if (process.env.BILL_EXTRACTION_LIVE !== '1') { console.error('Set BILL_EXTRACTION_LIVE=1 — this calls Claude and costs money.'); process.exit(1); }
  const dir = process.argv[2];
  const min = Number((process.argv.find((a) => a.startsWith('--min=')) || '--min=0.9').slice(6));
  if (!dir || !fs.existsSync(dir)) { console.error('Usage: node src/scripts/bill-extraction-check.js <dir> [--min=0.9]'); process.exit(1); }
  const { extractBill } = await import('../services/v2/invoiceExtract.js');
  const byVendor = new Map();
  let lines = 0; let right = 0; let n = 0;
  for (const name of fs.readdirSync(dir).sort()) {
    const ext = name.split('.').pop().toLowerCase();
    if (!MIME[ext]) continue;
    const expectedPath = path.join(dir, name.replace(/\.[^.]+$/, '.expected.json'));
    if (!fs.existsSync(expectedPath)) { console.warn(`skip ${name}: no .expected.json`); continue; }
    const expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
    const res = await extractBill([{ contentType: MIME[ext], data: fs.readFileSync(path.join(dir, name)) }]);
    const s = res.ok ? scoreBill(expected, res.bill) : { lines: expected.lines.length, linesRight: 0, totalRight: false, misses: [`failed: ${res.error}`] };
    n += 1; lines += s.lines; right += s.linesRight;
    const v = byVendor.get(expected.vendor) || { lines: 0, right: 0, bills: 0 };
    byVendor.set(expected.vendor, { lines: v.lines + s.lines, right: v.right + s.linesRight, bills: v.bills + 1 });
    console.log(`${s.misses.length ? '✗' : '✓'} ${name}: ${s.linesRight}/${s.lines} lines, total ${s.totalRight ? 'ok' : 'wrong'}${s.misses.length ? ` — ${s.misses.join('; ')}` : ''}`);
  }
  let vendorOk = true;
  for (const [vendor, v] of byVendor) {
    const va = v.right / Math.max(v.lines, 1);
    if (va < 0.8) vendorOk = false;
    console.log(`  ${vendor}: ${v.bills} bills, ${(100 * va).toFixed(1)}% lines right${va < 0.8 ? ' — BELOW 80%' : ''}`);
  }
  const acc = right / Math.max(lines, 1);
  console.log(`${n} bills, ${(100 * acc).toFixed(1)}% lines right (min ${(100 * min).toFixed(0)}% overall, 80% per vendor)`);
  process.exit(acc >= min && vendorOk ? 0 : 1);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
