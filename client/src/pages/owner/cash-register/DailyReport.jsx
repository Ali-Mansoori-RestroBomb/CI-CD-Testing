import { useState, useEffect } from 'react';
import Button from '../../../components/ui/Button.jsx';
import { getDailyReport } from '../../../api/cashRegister.js';
import { shareDailyReportPdf } from './dailyReportPdf.js';

const WhatsappIcon = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.46 1.32 4.96L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.18 8.18 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.25-8.24 2.2 0 4.27.86 5.83 2.42a8.19 8.19 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.24-.64.8-.79.97-.14.16-.29.18-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.42-.56-.43h-.48c-.16 0-.43.06-.65.31-.22.25-.85.84-.85 2.04s.87 2.37 1 2.53c.12.16 1.72 2.62 4.16 3.68.58.25 1.03.4 1.39.51.58.19 1.11.16 1.53.1.47-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.22-.16-.47-.28Z" />
  </svg>
);

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
// A 'YYYY-MM-DD' business date is a calendar day, not an instant: format it in UTC so the
// browser's timezone can't shift it. Anything else (older responses) is an instant.
const dateStr = (d) => {
  try {
    const ymd = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
    return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', ...(ymd ? { timeZone: 'UTC' } : {}) });
  } catch { return ''; }
};

// Escape owner-entered strings (ingredient/vendor/category names) before they enter the
// HTML string — this feeds innerHTML + a print window, so untrusted text must be neutralised.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// One HTML string, used both for the on-screen preview and the print window (DRY + print fidelity).
const REASON_LABELS = { staff_meal: 'Staff meal', complimentary: 'Complimentary', tasting: 'Tasting', owner: 'Owner', remake: 'Remake' };

function reportHtml(r) {
  const row = (a, b, cls = '') => `<tr class="${cls}"><td>${a}</td><td class="amt">${b}</td></tr>`;
  // Non-cash expenses (UPI/card/bank) are shown too — tag the mode so it's clear which
  // rows are cash vs not (only cash ones reduce cash-in-hand below).
  const modeTag = (m) => (m && m !== 'cash' ? ` <span class="q">${esc(String(m).toUpperCase())}</span>` : '');
  const expRows = (r.expenses?.groups || []).map((g) => (
    `<tr class="grp"><td colspan="2">${esc(g.category)}</td></tr>` +
    g.items.map((i) => `<tr><td>${esc(i.name)}${i.qty ? ` <span class="q">${esc(i.qty)} ${esc(i.unit || '')}</span>` : ''}${modeTag(i.mode)}</td><td class="amt">${money(i.amount)}</td></tr>`).join('')
  )).join('');
  const puRows = (r.personalUse?.items || []).map((i) => row(`${esc(i.name)}${modeTag(i.mode)}`, money(i.amount))).join('');
  const spRows = (r.supplierPayments || []).map((p) => row(
    `${esc(p.name)}${modeTag(p.mode)}${p.fromReserve ? ' <span class="q">(from reserve)</span>' : ''}`,
    money(p.amount),
  )).join('');
  const c = r.cash || {};
  const d = r.digital || {};
  // Envelope on (the server sends envelopeDeposited/envelopeBalance only then): the
  // counted-minus-float amount goes into the envelope, not straight to the bank.
  const envelopeOn = c.envelopeBalance != null || c.envelopeDeposited != null;
  const inc = r.internal || { total: { count: 0, cost: 0, menu: 0 }, byReason: [], byStaff: [], byDish: [], lines: [] };
  // One ledger grouped by give-away ticket: the header row says WHO gave it away and WHY, the
  // rows beneath say WHAT. The old by-dish / by-staff / by-reason tables each answered one axis
  // and none of them tied a dish to the person who gave it.
  const giveawayLines = (inc.lines || []).map((l) => (
    `<tr class="grp"><td>${esc(l.staffName || 'Unknown')} · ${esc(REASON_LABELS[l.reason] || l.reason)}${l.cost ? ` <span class="q">(cost ${money(l.cost)})</span>` : ''}</td><td class="amt">${money(l.menu)}</td></tr>` +
    (l.items || []).map((it) => `<tr><td class="sub">${esc(it.name)} <span class="q">×${it.qty}</span></td><td class="amt">${money(it.menu)}</td></tr>`).join('')
  )).join('');
  const internalBlock = (inc.total?.count || 0) === 0 ? '' : `
        <table>
          <thead><tr><th colspan="2">Bogus punch (not sales)</th></tr></thead>
          <tbody>
            ${giveawayLines || '<tr><td colspan="2" class="empty">None</td></tr>'}
            ${row('<b>Total bogus punch</b>', `<b>${money(inc.total.menu)}</b> <span class="q">(cost ${money(inc.total.cost)})</span>`, 'tot')}
          </tbody>
        </table>`;
  return `
  <div class="rpt">
    <div class="hd">
      <div class="cafe">${esc(r.restaurantName) || 'Restaurant'}</div>
      <div class="dt">Daily Report — ${dateStr(r.date)}${r.status === 'open' ? ' (open, so far)' : ''}</div>
    </div>
    <div class="cols">
      <div class="col">
        <table>
          <thead><tr><th colspan="2">Expenses</th></tr></thead>
          <tbody>
            ${expRows || '<tr><td colspan="2" class="empty">No expenses</td></tr>'}
            ${row('<b>TOTAL EXP</b>', `<b>${money(r.expenses?.total)}</b>`, 'tot')}
          </tbody>
        </table>
        <table>
          <thead><tr><th colspan="2">Personal Use</th></tr></thead>
          <tbody>
            ${puRows || '<tr><td colspan="2" class="empty">None</td></tr>'}
            ${row('<b>TOTAL P.USE</b>', `<b>${money(r.personalUse?.total)}</b>`, 'tot')}
          </tbody>
        </table>
        ${internalBlock}
      </div>
      <div class="col">
        <table>
          <thead><tr><th colspan="2">Dining Sale</th></tr></thead>
          <tbody>
            ${row('<b>Total Dining Sale</b>', `<b>${money(r.dining?.total)}</b>`)}
            ${row('Cash', money(r.dining?.cash))}
            ${row('UPI', money(r.dining?.upi))}
            ${row('Card', money(r.dining?.card))}
            ${row('Online', money(r.dining?.online))}
            ${r.dining?.unpaid > 0 ? row('Unpaid (open bills)', money(r.dining?.unpaid)) : ''}
          </tbody>
        </table>
        <table>
          <thead><tr><th colspan="2">Online Sale (Aggregator)</th></tr></thead>
          <tbody>${row('Swiggy', money(r.online?.swiggy))}${row('Zomato', money(r.online?.zomato))}</tbody>
        </table>
        ${r.extendedReport ? `<table>
          <tbody>${row('<b>GRAND TOTAL SALE (Dining + Online)</b>', `<b>${money(r.grandTotalSale)}</b>`, 'tot')}</tbody>
        </table>` : ''}
        <table>
          <thead><tr><th colspan="2">Cash</th></tr></thead>
          <tbody>
            ${row('Opening float', money(c.openingFloat))}
            ${row('+ Cash sales', money(c.cashSales))}
            ${row('+ Deposits', money(c.deposits))}
            ${row('− Expenses', money(c.expenses))}
            ${row('− Personal use', money(c.personalUse))}
            ${c.supplierPayments > 0 ? row('− Paid to suppliers', money(c.supplierPayments)) : ''}
            ${c.discounts ? row('<span class="q">Discounts given (in sales, not deducted)</span>', `<span class="q">${money(c.discounts)}</span>`) : ''}
            ${row('<b>Total</b>', `<b>${money(c.cashInHand)}</b>`, 'tot')}
            ${row('Cash in hand', c.cashInDrawer != null ? money(c.cashInDrawer) : '—')}
            ${row('Short cash', c.variance != null ? money(c.variance < 0 ? -c.variance : 0) : '—')}
            ${row('Excess cash', c.variance != null ? money(c.variance > 0 ? c.variance : 0) : '—')}
            ${r.extendedReport ? (
              row('Drawer (float kept for tomorrow)', c.retainedFloat != null ? money(c.retainedFloat) : '—')
              + row(`<b>${envelopeOn ? 'Cash to envelope (this close)' : 'Cash to bank'}</b>`, c.cashToBank != null ? `<b>${money(c.cashToBank)}</b>` : '—', 'tot')
            ) : ''}
            ${c.envelopeDeposited > 0 ? row('Deposited to bank', money(c.envelopeDeposited)) : ''}
            ${c.envelopeBalance != null ? row('Envelope balance (now)', money(c.envelopeBalance)) : ''}
          </tbody>
        </table>
        ${spRows ? `<table>
          <thead><tr><th colspan="2">Supplier payments</th></tr></thead>
          <tbody>${spRows}</tbody>
        </table>` : ''}
        ${(d.salesIn || d.expenses || d.withdrawals || d.supplierPayments) ? `<table>
          <thead><tr><th colspan="2">Digital (UPI / Card)</th></tr></thead>
          <tbody>
            ${row('UPI collected', money(d.upiSales))}
            ${row('Card collected', money(d.cardSales))}
            ${d.onlineSales > 0 ? row('Online collected', money(d.onlineSales)) : ''}
            ${row('<b>Digital collected</b>', `<b>${money(d.salesIn)}</b>`)}
            ${row('− Digital expenses', money(d.expenses))}
            ${row('− Digital withdrawals', money(d.withdrawals))}
            ${d.supplierPayments > 0 ? row('− Paid to suppliers (digital)', money(d.supplierPayments)) : ''}
            ${row('<b>Net to bank</b>', `<b>${money(d.netToBank)}</b>`, 'tot')}
          </tbody>
        </table>` : ''}
      </div>
    </div>
  </div>`;
}

const REPORT_CSS = `
  .rpt { font-family: system-ui, sans-serif; color: #111; max-width: 760px; margin: 0 auto; }
  .rpt .hd { text-align: center; border-bottom: 2px solid #111; padding-bottom: 6px; margin-bottom: 10px; }
  .rpt .cafe { font-size: 18px; font-weight: 800; }
  .rpt .dt { font-size: 12px; color: #444; }
  .rpt .cols { display: flex; gap: 16px; }
  .rpt .col { flex: 1; min-width: 0; }
  .rpt table { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 12px; }
  .rpt th { text-align: left; background: #f3f4f6; padding: 5px 8px; border: 1px solid #d1d5db; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  .rpt td { padding: 4px 8px; border: 1px solid #e5e7eb; }
  .rpt td.amt { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .rpt tr.grp td { background: #fafafa; font-weight: 700; }
  .rpt td.sub { padding-left: 20px; }
  .rpt tr.tot td { border-top: 2px solid #111; }
  .rpt .q { color: #6b7280; font-size: 11px; }
  .rpt .empty { color: #9ca3af; text-align: center; }
`;

export default function DailyReport({ rid, shiftId, onClose }) {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    setReport(null); setError('');
    getDailyReport(rid, shiftId)
      .then(({ data }) => setReport(data?.hasData ? data : null))
      .catch(() => setError('Could not build the report'));
  }, [rid, shiftId]);

  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState('');
  const share = async () => {
    if (!report || sharing) return;
    setSharing(true);
    try {
      const how = await shareDailyReportPdf(report);
      // On desktop WhatsApp is not an OS share target, so the PDF is downloaded and
      // WhatsApp Web is opened to drag it into. That is the intended path, not an error.
      setNotice(how === 'whatsapp-web'
        ? 'PDF downloaded — drag it into the WhatsApp Web tab that just opened.'
        : '');
    } catch {
      setError('Could not prepare the PDF');
    } finally {
      setSharing(false);
    }
  };

  const print = () => {
    if (!report) return;
    const w = window.open('', '_blank', 'width=900,height=1000');
    if (!w) return;
    w.document.write(`<html><head><title>Daily Report</title><style>${REPORT_CSS}
      @media print { @page { margin: 12mm; } }
      body { margin: 16px; }</style></head><body>${reportHtml(report)}</body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => { w.print(); }, 300);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="relative w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-bold">Daily report</h3>
          <div className="flex flex-wrap items-center gap-2">
            {report && <Button onClick={print}>Print / Save PDF</Button>}
            {report && (
              // Shares the PDF itself through the OS share sheet, where WhatsApp is one
              // of the targets. A wa.me link cannot carry an attachment, so on browsers
              // that can't share files the PDF downloads instead.
              <button
                type="button"
                onClick={share}
                disabled={sharing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-3 py-2 text-sm font-semibold text-white transition hover:bg-[#1EBE5B] disabled:opacity-60"
              >
                <WhatsappIcon className="h-4 w-4" />
                {sharing ? 'Preparing…' : 'Share on WhatsApp'}
              </button>
            )}
            <Button variant="secondary" onClick={onClose}>Close</Button>
          </div>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {notice && <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-700">{notice}</p>}
        {!report && !error && <p className="py-8 text-center text-sm text-gray-400">No data yet — open the drawer and record the day.</p>}
        {report && (
          <>
            <style>{REPORT_CSS}</style>
            <div dangerouslySetInnerHTML={{ __html: reportHtml(report) }} />
          </>
        )}
      </div>
    </div>
  );
}
