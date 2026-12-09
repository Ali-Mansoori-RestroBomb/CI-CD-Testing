import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { fetchMasterRegister, fetchCashPosition } from '../../api/reports.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import DailyReport from './cash-register/DailyReport.jsx';
import { downloadCsv } from '../../utils/downloadCsv.js';

const money = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const signed = (n) => (n == null ? '—' : (n < 0 ? `−${Math.abs(n).toLocaleString('en-IN')}` : n.toLocaleString('en-IN')));
const monthLabel = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const thisMonth = () => new Date().toISOString().slice(0, 7);
const stepMonth = (ym, delta) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const STATUS = {
  clean: { label: 'OK', cls: 'bg-emerald-50 text-emerald-700' },
  variance: { label: 'SHORT CASH', cls: 'bg-red-50 text-red-700' },
  not_counted: { label: 'NOT COUNTED', cls: 'bg-amber-50 text-amber-800' },
  never_opened: { label: 'NO REGISTER', cls: 'bg-red-100 text-red-800' },
  off: { label: 'OFF', cls: 'bg-gray-50 text-gray-400' },
};

export default function MasterRegisterPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const rid = user?.restaurantId;
  const gated = restaurant && !hasPlanFeature(restaurant, 'shiftReports');

  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openShiftId, setOpenShiftId] = useState(null);
  // Running cash pools (all-time + today) — independent of the selected month.
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!rid || gated) return;
    fetchCashPosition(rid).then(setPos).catch(() => setPos(null));
  }, [rid, gated]);

  const load = useCallback(() => {
    if (!rid || gated) return;
    setLoading(true); setError('');
    fetchMasterRegister(rid, month)
      .then(setData)
      .catch((e) => setError(e.response?.data?.error || 'Could not load the master register'))
      .finally(() => setLoading(false));
  }, [rid, month, gated]);
  useEffect(load, [load]);

  const canGoNext = useMemo(() => month < thisMonth(), [month]);

  if (gated) {
    return (
      <div>
        <PageHeader title="Master Register" subtitle="Monthly cash audit — every day, every rupee" />
        <Alert variant="info">The Master Register is available on Growth plans and above. Please upgrade to access this feature.</Alert>
      </div>
    );
  }

  const exportCsv = () => {
    if (!data) return;
    const st = (d) => (STATUS[d.status] || STATUS.off).label + (d.flags.floatBreak ? ` FLOAT ${d.flags.floatGap}` : '');
    const lines = [
      ['Date', 'Status', 'Sales', 'Cash', 'UPI', 'Card/Online', 'Expected', 'Counted', 'Short cash', 'Exp cash', 'Exp digital', 'Personal', 'Paid to suppliers', 'Deposits in', 'Banked', 'Discounts', 'Bogus punch', 'Cancelled', 'Closed by'].join(','),
      ...data.days.map((d) => [
        d.date, st(d), d.sales ?? '', d.byMethod?.cash ?? '', d.byMethod?.upi ?? '',
        d.byMethod ? d.byMethod.card + d.byMethod.online : '', d.cashExpected ?? '', d.cashCounted ?? '', d.variance ?? '',
        d.expCash ?? '', d.expDigital ?? '', d.personalUse ?? '', d.supplierPayments ?? '', d.depositsIn ?? '', d.bankOut ?? '',
        d.discounts ?? '', d.internalMenu ?? '', d.cancelledAmount ?? '', `"${d.closedByName || ''}"`,
      ].join(',')),
      '',
      `Month totals,,${data.statement.in.sales},${data.statement.in.byMethod.cash},${data.statement.in.byMethod.upi},${data.statement.in.byMethod.card + data.statement.in.byMethod.online},${data.statement.cashAudit.expected},${data.statement.cashAudit.counted},${data.statement.cashAudit.variance},${data.statement.out.expCash},${data.statement.out.expDigital},${data.statement.out.personalUse},${data.statement.out.supplierPayments ?? 0},${data.statement.in.depositsIn},${data.statement.out.bankOut},${data.statement.giveaways.discounts},${data.statement.giveaways.internalMenu},${data.statement.giveaways.cancelledAmount},`,
    ];
    downloadCsv(`master-register-${month}.csv`, lines.join('\n'));
  };

  const s = data?.statement;
  return (
    <div>
      <PageHeader title="Master Register" subtitle="Monthly cash audit — every day, every rupee" />

      <div className="mb-4 flex items-center gap-3 max-md:flex-wrap">
        <button type="button" aria-label="Previous month" onClick={() => setMonth((m) => stepMonth(m, -1))}
          className="rounded-lg border border-gray-200 p-2 hover:bg-gray-50">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 18l-6-6 6-6" /></svg>
        </button>
        <span className="min-w-[10rem] text-center text-base font-bold">{monthLabel(month)}</span>
        <button type="button" aria-label="Next month" disabled={!canGoNext} onClick={() => setMonth((m) => stepMonth(m, 1))}
          className="rounded-lg border border-gray-200 p-2 hover:bg-gray-50 disabled:opacity-30">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 6l6 6-6 6" /></svg>
        </button>
        <button type="button" onClick={exportCsv} disabled={!data}
          className="ml-auto rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40">
          Export CSV
        </button>
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {loading && <p className="py-8 text-center text-sm text-gray-400">Loading…</p>}

      {pos && (
        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <StatCard label="Cash in hand" value={money(pos.cashInHand.total)} sub={`Today ${money(pos.cashInHand.today)}`} />
          <StatCard label="Cash in bank" value={money(pos.cashInBank.total)} sub={`Today ${money(pos.cashInBank.today)}`} />
          <StatCard label="Float (fixed)" value={money(pos.float)} sub={`In the till · held cash = float + hand`} />
        </div>
      )}

      {!loading && data && (
        <>
          {s && (
            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard label="Money in (sales)" value={money(s.in.sales)}
                sub={`Cash ${money(s.in.byMethod.cash)} · UPI ${money(s.in.byMethod.upi)} · Card ${money(s.in.byMethod.card)} · Online ${money(s.in.byMethod.online)}`} />
              <StatCard label="Money out" value={money(s.out.expCash + s.out.expDigital + s.out.personalUse + (s.out.supplierPayments || 0))}
                sub={`Cash exp ${money(s.out.expCash)} · Digital exp ${money(s.out.expDigital)} · Personal ${money(s.out.personalUse)}${s.out.supplierPayments ? ` · Paid to suppliers ${money(s.out.supplierPayments)}` : ''} · Banked ${money(s.out.bankOut)}`} />
              <StatCard label="Discounts & bogus punch" value={money(s.giveaways.discounts + s.giveaways.internalMenu)}
                sub={`Discounts ${money(s.giveaways.discounts)} · Bogus punch ${money(s.giveaways.internalMenu)} · Cancelled ${money(s.giveaways.cancelledAmount)}`} />
              <StatCard label="Short cash (month)" value={<span className={s.cashAudit.variance < 0 ? 'text-red-600' : ''}>{signed(s.cashAudit.variance)}</span>}
                sub={`Expected ${money(s.cashAudit.expected)} · Counted ${money(s.cashAudit.counted)}`}
                chips={[
                  s.cashAudit.daysNotCounted > 0 && `${s.cashAudit.daysNotCounted} not counted`,
                  s.cashAudit.daysNeverOpened > 0 && `${s.cashAudit.daysNeverOpened} no register`,
                  s.cashAudit.floatBreaks > 0 && `${s.cashAudit.floatBreaks} float breaks`,
                ].filter(Boolean)} />
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white max-md:rounded-2xl">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="border-b bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <th className="px-3 py-2">Date</th><th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Sales</th><th className="px-3 py-2 text-right">Cash</th>
                  <th className="px-3 py-2 text-right">UPI</th><th className="px-3 py-2 text-right">Card/Online</th>
                  <th className="px-3 py-2 text-right">Counted</th><th className="px-3 py-2 text-right">Short cash</th>
                  <th className="px-3 py-2 text-right">Exp cash</th><th className="px-3 py-2 text-right">Exp digital</th>
                  <th className="px-3 py-2 text-right">Personal</th><th className="px-3 py-2 text-right">Paid to suppliers</th>
                  <th className="px-3 py-2 text-right">Discounts</th>
                  <th className="px-3 py-2 text-right">Internal</th><th className="px-3 py-2 text-right">Cancelled</th>
                  <th className="px-3 py-2">Closed by</th>
                </tr>
              </thead>
              <tbody>
                {data.days.map((d, i) => {
                  const st = STATUS[d.status] || STATUS.off;
                  return (
                    <tr key={`${d.date}-${i}`}
                      onClick={() => d.shiftId && setOpenShiftId(d.shiftId)}
                      className={`border-b last:border-0 ${d.shiftId ? 'cursor-pointer hover:bg-gray-50' : ''} ${d.status === 'off' ? 'text-gray-300' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{d.date.slice(8)}</td>
                      <td className="px-3 py-2">
                        <span className={`rounded px-1.5 py-0.5 text-[11px] font-bold ${st.cls}`}>{st.label}</span>
                        {d.flags.floatBreak && (
                          <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-bold text-red-700">FLOAT {signed(d.flags.floatGap)}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.sales)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.cash) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.upi) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.byMethod ? money(d.byMethod.card + d.byMethod.online) : '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.status === 'not_counted' ? <span className="font-semibold text-amber-700">not counted</span> : money(d.cashCounted)}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${d.variance < 0 ? 'text-red-600' : d.variance > 0 ? 'text-amber-600' : ''}`}>{signed(d.variance)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.expCash)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.expDigital)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.personalUse)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.supplierPayments)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.discounts)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.internalMenu)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(d.cancelledAmount)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{d.closedByName || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs text-gray-400">
            Expected cash is bookkeeping — it is only as real as what was recorded. The physical count at day close is the
            ground truth. Digital totals are what staff marked, not bank-settled money.
          </p>

          {data.leaks && (
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              <LeakPanel title="Discounts by staff" empty="No discounts this month"
                total={money(data.leaks.discountsByStaff.reduce((s, d) => s + d.amount, 0))}
                rows={data.leaks.discountsByStaff.map((d) => ({ key: d.name, left: d.name, mid: `${d.bills} bills`, right: money(d.amount) }))} />
              <LeakPanel title="Internal punches" empty="No internal punches"
                total={money(data.leaks.internalByStaff.reduce((s, r) => s + r.menu, 0))}
                rows={[
                  ...(data.leaks.internalByStaff.length ? [{ key: 'sec-staff', section: 'By staff' }] : []),
                  ...data.leaks.internalByStaff.map((r) => ({ key: `s-${r.staffName}`, left: r.staffName, mid: `${r.count}×`, right: money(r.menu) })),
                  ...(data.leaks.internalByReason.length ? [{ key: 'sec-reason', section: 'By reason' }] : []),
                  ...data.leaks.internalByReason.map((r) => ({ key: `r-${r.reason}`, left: r.reason.replace(/_/g, ' '), mid: `${r.count}×`, right: money(r.menu), muted: true })),
                ]} />
              <LeakPanel title="Bogus punch — by dish" empty="No bogus punches"
                total={money((data.leaks.internalByDish || []).reduce((s, d) => s + d.menu, 0))}
                rows={(data.leaks.internalByDish || []).map((d) => ({ key: d.name, left: d.name, mid: `×${d.qty}`, right: money(d.menu) }))} />
              <LeakPanel title="Credit purchases" empty="No unpaid credit purchases"
                total={money(data.leaks.creditPOs.total)} totalLabel="owed"
                rows={data.leaks.creditPOs.items.map((p) => ({ key: p.poId, left: p.supplierName, mid: new Date(p.receivedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), right: money(p.amount) }))} />
            </div>
          )}
        </>
      )}

      {openShiftId && <DailyReport rid={rid} shiftId={openShiftId} onClose={() => setOpenShiftId(null)} />}
    </div>
  );
}

function LeakPanel({ title, rows, empty, total, totalLabel }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-gray-100 pb-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</p>
        {total != null && rows.length > 0 && (
          <p className="shrink-0 text-xs font-bold tabular-nums text-gray-700">
            {totalLabel && <span className="mr-1 font-normal text-gray-400">{totalLabel}</span>}{total}
          </p>
        )}
      </div>
      {rows.length === 0 && <p className="py-1 text-sm text-gray-400">{empty}</p>}
      <ul className="space-y-1">
        {rows.map((r) => (
          r.section ? (
            <li key={r.key} className="pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-gray-400">{r.section}</li>
          ) : (
            <li key={r.key} className={`flex items-baseline justify-between gap-2 text-sm ${r.muted ? 'text-gray-400' : 'text-gray-800'}`}>
              <span className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate">{r.left}</span>
                {r.mid && <span className="shrink-0 text-[11px] text-gray-400">{r.mid}</span>}
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{r.right}</span>
            </li>
          )
        ))}
      </ul>
    </div>
  );
}

function StatCard({ label, value, sub, chips = [] }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-3 max-md:rounded-2xl max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <p className="text-xs font-medium uppercase text-gray-500">{label}</p>
      <p className="mt-1 text-lg font-bold tabular-nums tracking-tight">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-gray-400">{sub}</p>}
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map((c) => <span key={c} className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">{c}</span>)}
        </div>
      )}
    </div>
  );
}
