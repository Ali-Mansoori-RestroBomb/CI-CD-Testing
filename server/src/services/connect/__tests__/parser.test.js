import { test, expect } from 'vitest';
import { parseFile } from '../parser.service.js';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const fx = (name) => path.join(__dirname, 'fixtures', name);

test('parses CSV', async () => {
  const out = await parseFile({ filepath: fx('sample.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows.length).toBe(2);
  expect(out.rows[0]).toEqual({ a: '1', b: '2', c: '3' });
});

test('throws on too many rows', async () => {
  await expect(
    parseFile({ filepath: fx('huge.csv'), mime: 'text/csv', maxRows: 5 })
  ).rejects.toThrow(/IMPORT_ROW_BUDGET_EXCEEDED/);
});

test('parses XLSX', async () => {
  const out = await parseFile({ filepath: fx('sample.xlsx'), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows.length).toBe(1);
});

// ─── Edge cases ───────────────────────────────────────────────────────────────

test('CSV: empty file → headers:[] rows:[]', async () => {
  const out = await parseFile({ filepath: fx('empty.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.headers).toEqual([]);
  expect(out.rows).toEqual([]);
});

test('CSV: header-only file → non-empty headers, rows:[]', async () => {
  const out = await parseFile({ filepath: fx('headers-only.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows).toEqual([]);
});

test('CSV: UTF-8 BOM is stripped from first header', async () => {
  const out = await parseFile({ filepath: fx('bom.csv'), mime: 'text/csv', maxRows: 100 });
  // The BOM character \uFEFF must NOT appear in the first header
  expect(out.headers[0]).toBe('a');
  expect(out.headers[0]).not.toContain('\uFEFF');
  expect(out.rows.length).toBe(1);
});

test('CSV: mixed CRLF + LF line endings → all rows parsed', async () => {
  const out = await parseFile({ filepath: fx('mixed-endings.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.rows.length).toBe(2);
  expect(out.rows[0].a).toBe('1');
  expect(out.rows[1].a).toBe('4');
});

test('CSV: quoted fields containing commas → single field value', async () => {
  const out = await parseFile({ filepath: fx('quoted-commas.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.rows.length).toBe(1);
  expect(out.rows[0].name).toBe('Smith, John');
  expect(out.rows[0].address).toBe('123 Main St, NY');
});

test('CSV: quoted fields containing newlines → single field value', async () => {
  const out = await parseFile({ filepath: fx('quoted-newlines.csv'), mime: 'text/csv', maxRows: 100 });
  // The row with the embedded newline may appear as 1 logical row
  expect(out.rows.length).toBeGreaterThanOrEqual(1);
  const smithRow = out.rows.find((r) => r.name === 'Smith');
  expect(smithRow).toBeTruthy();
  expect(smithRow.notes).toContain('Order note:');
});

test('CSV: formula injection cell is treated as plain string, not eval-ed', async () => {
  const out = await parseFile({ filepath: fx('formula-injection.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.rows.length).toBe(1);
  // The raw string literal must come through unchanged
  expect(out.rows[0].a).toBe('=SYSTEM("ls")');
  expect(out.rows[0].c).toBe('=CMD|/C calc');
});

test('XLSX: header-only sheet → headers populated, rows:[]', async () => {
  const out = await parseFile({ filepath: fx('headers-only.xlsx'), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows).toEqual([]);
});

test('XLSX: multiple sheets → returns first sheet only', async () => {
  const out = await parseFile({ filepath: fx('multi-sheet.xlsx'), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxRows: 100 });
  // First sheet has headers x, y
  expect(out.headers).toEqual(['x', 'y']);
  expect(out.rows.length).toBe(1);
  expect(out.rows[0].x).toBe('1');
});

test('non-existent file path → rejects with file-not-found-style error', async () => {
  await expect(
    parseFile({ filepath: fx('does-not-exist.csv'), mime: 'text/csv', maxRows: 100 })
  ).rejects.toThrow();
});
