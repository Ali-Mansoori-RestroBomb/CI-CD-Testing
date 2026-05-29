import { parse as parseCsv } from 'csv-parse';
import ExcelJS from 'exceljs';
import fs from 'node:fs';

export async function parseFile({ filepath, mime, maxRows }) {
  if (mime?.includes('sheet') || filepath.match(/\.(xlsx|xls)$/i)) return parseXlsx(filepath, maxRows);
  return parseCsvFile(filepath, maxRows);
}

function parseCsvFile(filepath, maxRows) {
  return new Promise((resolve, reject) => {
    const headers = [];
    const rows = [];
    let count = 0;
    const stream = fs.createReadStream(filepath)
      .pipe(parseCsv({ columns: true, skip_empty_lines: true, relax_column_count: true, bom: true }))
      .on('headers', (h) => headers.push(...h))
      .on('data', (row) => {
        if (count === 0 && headers.length === 0) headers.push(...Object.keys(row));
        count++;
        if (count > maxRows) {
          stream.destroy();
          return reject(new Error('IMPORT_ROW_BUDGET_EXCEEDED'));
        }
        rows.push(row);
      })
      .on('end', () => resolve({ headers, rows }))
      .on('error', reject);
  });
}

async function parseXlsx(filepath, maxRows) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(filepath);
  const sheet = wb.worksheets[0];
  if (!sheet || sheet.rowCount === 0) return { headers: [], rows: [] };
  if (sheet.rowCount - 1 > maxRows) throw new Error('IMPORT_ROW_BUDGET_EXCEEDED');
  const headerRow = sheet.getRow(1);
  const headers = headerRow.values.slice(1).map((v) => (v == null ? '' : String(v)));
  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, idx) => {
    if (idx === 1) return;
    const obj = {};
    const vals = row.values.slice(1);
    headers.forEach((h, i) => { obj[h] = vals[i] ?? null; });
    rows.push(obj);
  });
  return { headers, rows };
}
