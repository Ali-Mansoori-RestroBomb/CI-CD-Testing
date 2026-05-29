import { parse as parseCsv } from 'csv-parse';
import ExcelJS from 'exceljs';
import fs from 'node:fs';

export async function parseFile({ filepath, mime, maxRows }) {
  if (mime?.includes('sheet') || filepath.match(/\.(xlsx|xls)$/i)) return parseXlsx(filepath, maxRows);
  return parseCsvFile(filepath, maxRows);
}

function parseCsvFile(filepath, maxRows) {
  return new Promise((resolve, reject) => {
    /** All raw records including the header row (columns:false so we see every row). */
    const allRecords = [];
    let rejected = false;
    const safeReject = (err) => { if (!rejected) { rejected = true; fileStream.destroy(); reject(err); } };

    const fileStream = fs.createReadStream(filepath);
    fileStream.on('error', safeReject);

    // Use columns:false so the header row is the first data record — that way we always
    // capture it even when there are no subsequent data rows.
    const csvStream = parseCsv({ columns: false, skip_empty_lines: true, relax_column_count: true, bom: true });
    fileStream.pipe(csvStream);

    csvStream
      .on('data', (record) => {
        // +1 to account for the header row itself being included in allRecords
        if (allRecords.length > maxRows) {
          safeReject(new Error('IMPORT_ROW_BUDGET_EXCEEDED'));
          return;
        }
        allRecords.push(record);
      })
      .on('end', () => {
        if (rejected) return;
        if (allRecords.length === 0) { resolve({ headers: [], rows: [] }); return; }
        const headers = allRecords[0]; // first row is always the header
        const rows = allRecords.slice(1).map((record) => {
          const obj = {};
          headers.forEach((h, i) => { obj[h] = record[i] ?? ''; });
          return obj;
        });
        resolve({ headers, rows });
      })
      .on('error', safeReject);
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
