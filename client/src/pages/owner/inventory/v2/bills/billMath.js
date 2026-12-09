/**
 * Live preview of a bill's tax (spec §5.4). The server recomputes on save and
 * is the authority; this copy must agree with server/src/services/v2/purchaseTax.js
 * on the shared vectors in __tests__/billMath.test.js. Whole-paise, half-up.
 */
const num = (v) => (v === '' || v === null || v === undefined ? 0 : Number(v) || 0);
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;

export function computeLine(line, taxMode) {
  const qtyMilli = Math.round(num(line.billedQty) * 1000);
  const pricePaise = Math.round(num(line.unitPrice) * 100);
  const grossPaise = Math.floor((qtyMilli * pricePaise + 500) / 1000);
  const taxablePaise = Math.max(0, grossPaise - Math.round(num(line.discount) * 100));
  const rate100 = Math.round(num(line.gstRatePercent) * 100);
  let cgst = 0; let sgst = 0; let igst = 0;
  if (taxMode === 'intra') { cgst = Math.floor((taxablePaise * rate100 + 10000) / 20000); sgst = cgst; }
  else if (taxMode === 'inter') igst = Math.floor((taxablePaise * rate100 + 5000) / 10000);
  const cess = taxMode === 'unregistered' ? 0 : Math.round(num(line.cess) * 100);
  const ignored = line.match?.status === 'ignored';
  const pack = num(line.packSize);
  return {
    taxableValue: taxablePaise / 100, cgst: cgst / 100, sgst: sgst / 100, igst: igst / 100, cess: cess / 100,
    lineTotal: r2((taxablePaise + cgst + sgst + igst + cess) / 100),
    stockQty: ignored ? 0 : r3(num(line.billedQty) * (pack > 0 ? pack : 1)),
  };
}

export function computeBill(lines, taxMode) {
  const out = lines.map((l) => ({ ...l, ...computeLine(l, taxMode) }));
  const sum = (k) => r2(out.reduce((s, l) => s + l[k], 0));
  const taxable = sum('taxableValue'); const cgst = sum('cgst'); const sgst = sum('sgst'); const igst = sum('igst'); const cess = sum('cess');
  const subtotal = r2(taxable + cgst + sgst + igst + cess);
  const grandTotal = Math.round(subtotal);
  return { lines: out, totals: { taxable, cgst, sgst, igst, cess, subtotal, roundOff: r2(grandTotal - subtotal), grandTotal } };
}
