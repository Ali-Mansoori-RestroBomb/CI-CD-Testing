import { test, expect } from 'vitest';
import { parseFile } from '../parser.service.js';
import path from 'node:path';
import url from 'node:url';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));

test('parses CSV', async () => {
  const out = await parseFile({ filepath: path.join(__dirname, 'fixtures/sample.csv'), mime: 'text/csv', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows.length).toBe(2);
  expect(out.rows[0]).toEqual({ a: '1', b: '2', c: '3' });
});

test('throws on too many rows', async () => {
  await expect(
    parseFile({ filepath: path.join(__dirname, 'fixtures/huge.csv'), mime: 'text/csv', maxRows: 5 })
  ).rejects.toThrow(/IMPORT_ROW_BUDGET_EXCEEDED/);
});

test('parses XLSX', async () => {
  const out = await parseFile({ filepath: path.join(__dirname, 'fixtures/sample.xlsx'), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', maxRows: 100 });
  expect(out.headers).toEqual(['a', 'b', 'c']);
  expect(out.rows.length).toBe(1);
});
