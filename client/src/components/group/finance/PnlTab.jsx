import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupPnl, enterBranchApi, groupReportExportUrl } from '../../../api/group.js';
import { useAuthStore } from '../../../store/authStore.js';
import { FINANCE_METRICS } from '../../../config/financeMetrics.js';
import { inr, StatBand, Panel, SectionTitle, CompareBars, LedgerTable, ExportBar, ReportHead, LoadingState, ErrorState } from '../reports/ui.jsx';

// Nine metrics are targetable but the mirror is a plain array, not a map —
// this is the one lookup every label on this screen goes through, so a metric
// never reads under its raw key (`foodCost` instead of "Food cost") the way
// the combined strip used to before it was wired to the registry.
const METRIC_LABEL = new Map(FINANCE_METRICS.map((m) => [m.key, m.label]));
const metricLabel = (key) => METRIC_LABEL.get(key) || key;

function TargetMetIcon({ met }) {
  const common = { viewBox: '0 0 20 20', width: 12, height: 12, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  return met
    ? <svg {...common}><path d="M16 6 8 15l-4-4" /></svg>
    : <svg {...common}><path d="M10 6v5M10 14v.01" /></svg>;
}

/**
 * The verdict for one metric.
 *
 * The state is carried by an icon AND a label, never by colour alone: the whole
 * point of the annotation is that someone glancing at the row learns whether the
 * number was good, and colour alone excludes anyone who cannot distinguish it.
 */
function TargetVerdict({ entry, showTarget = false }) {
  if (!entry) return null;
  if (entry.mixed) {
    return <span className="text-[11px] text-ledger-muted">Target differs by branch</span>;
  }
  if (entry.partial) {
    return (
      <span className="text-[11px] text-ledger-muted">
        Target covers {entry.coveredBranches} of {entry.totalBranches} branches
      </span>
    );
  }

  const fmt = (n) => (entry.kind === 'money'
    ? `₹${Math.round(n).toLocaleString('en-IN')}`
    : `${Number(n).toFixed(1)} pts`);

  // The GAP is the headline, not the percentage. "₹60,000 under target" is
  // something a CFO can act on; "8% below" needs a second calculation before it
  // means anything.
  const delta = Math.abs(entry.actual - entry.target);
  // Derived from the numbers, never from `direction`: "over" has to mean the
  // actual sits above the target, whichever way good happens to point.
  const above = entry.actual > entry.target;
  const word = entry.met
    ? (delta < 0.005 ? 'On target' : `On target · ${fmt(delta)} clear`)
    : `${fmt(delta)} ${above ? 'over' : 'under'} target`;
  const targetLabel = entry.kind === 'money' ? `₹${Number(entry.target).toLocaleString('en-IN')}` : `${entry.target}%`;

  return (
    <span
      title={`Target ${targetLabel}`}
      className={`inline-flex items-center gap-1 text-[11px] font-semibold ${entry.met ? 'text-success-700' : 'text-danger-700'}`}
    >
      <TargetMetIcon met={entry.met} />
      {word}
      {showTarget ? <span className="font-normal text-ledger-muted">of {targetLabel}</span> : null}
      {entry.source === 'branch' ? <span className="font-normal text-ledger-muted">· branch target</span> : null}
    </span>
  );
}

/**
 * Every metric this branch has a target for, stacked in one cell.
 *
 * Nine metrics are targetable, and the server resolves all nine per branch —
 * so a branch can hold one, two, or (rarely) several verdicts at once. Each is
 * prefixed with the metric's label so the reader knows which number is being
 * judged, rather than a single unlabelled row that only ever meant food cost.
 * A column per metric was considered and rejected: the table already has six.
 */
function BranchTargets({ targets }) {
  const entries = Object.entries(targets || {});
  if (!entries.length) return null;
  return (
    <div className="flex flex-col items-start gap-1">
      {entries.map(([key, entry]) => (
        <div key={key} className="flex flex-wrap items-center gap-1.5">
          <span className="text-[10px] font-medium uppercase tracking-wide text-ledger-faint">{metricLabel(key)}</span>
          <TargetVerdict entry={entry} showTarget />
        </div>
      ))}
    </div>
  );
}

export default function PnlTab({ range }) {
  const navigate = useNavigate();
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { setPayload(await getGroupPnl(range.from, range.to)); }
    catch (e) { setError(e?.response?.data?.error || 'Failed to load report'); }
    finally { setLoading(false); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to]);
  useEffect(() => { load(); }, [load]);

  const openBranch = async (branch) => {
    try {
      const r = await enterBranchApi(branch.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: r.role || 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId, modulePerms: r.modulePerms || [] },
        restaurantId: r.restaurantId, name: r.branchName || branch.name, access: r.access,
      });
      navigate('/reports/sales' + (range?.from ? `?from=${range.from}&to=${range.to}` : ''));
    } catch (e) { setError(e?.response?.data?.error || e?.message || 'Couldn’t open that branch.'); }
  };
  const handleExport = (format) => window.open(groupReportExportUrl('pnl', { from: range.from, to: range.to, format }), '_blank');

  const c = payload?.combined || {};
  const branches = payload?.branches || [];
  const compareRows = branches.map((b) => ({
    id: b.restaurantId, name: b.name, value: b.netProfit || 0, valueLabel: inr(b.netProfit),
    secondary: `${Number(b.netMarginPct || 0).toFixed(1)}% margin`, access: b.access, live: b.live, _b: b,
  }));

  return (
    <div className="space-y-4">
      <ReportHead eyebrow="Profit & loss" title="Chain P&L" hint="Revenue, cost, and profit across every branch." right={<ExportBar onExport={handleExport} />} />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && !error && payload && (
        <div className="space-y-4">
          <StatBand
            hero={{ label: 'Revenue', value: inr(c.revenue) }}
            stats={[
              { label: 'Net margin', value: `${Number(c.netMarginPct || 0).toFixed(1)}%` },
              { label: 'Gross margin', value: `${Number(c.grossMarginPct || 0).toFixed(1)}%` },
              { label: 'Food cost', value: `${Number(c.foodCostPct || 0).toFixed(1)}%` },
            ]}
          />
          {Object.keys(payload?.combined?.targets || {}).length ? (
            <Panel>
              <SectionTitle hint="How the chain did against the targets you set.">Against target</SectionTitle>
              <ul className="flex flex-wrap gap-x-6 gap-y-2">
                {Object.entries(payload.combined.targets).map(([key, entry]) => (
                  <li key={key} className="flex items-center gap-2">
                    <span className="text-xs text-ledger-muted">{metricLabel(key)}</span>
                    <TargetVerdict entry={entry} showTarget />
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
          <Panel>
            <SectionTitle hint="Combined figures across the chain.">Combined P&L</SectionTitle>
            <LedgerTable
              head={['Line', 'Amount']}
              right={[1]} mono={[1]}
              rows={[
                ['Revenue', inr(c.revenue)],
                ['COGS', inr(c.cogs)],
                ['Gross profit', inr(c.grossProfit)],
                ['Labour', inr(c.labour)],
                ['Operating', inr(c.operating)],
                ['Net profit', inr(c.netProfit)],
              ]}
            />
          </Panel>
          <Panel>
            <SectionTitle hint="Net profit per branch — the taller the bar, the more it earns.">By branch</SectionTitle>
            <CompareBars rows={compareRows} onOpen={(r) => openBranch(r._b)} />
          </Panel>
          <Panel>
            <SectionTitle>Detail</SectionTitle>
            <LedgerTable
              head={['Branch', 'Revenue', 'Net profit', 'Net %', 'Food cost %', 'Against target']}
              right={[1, 2, 3, 4]} mono={[1, 2, 3, 4]}
              rows={branches.map((b) => [
                b.name,
                inr(b.revenue),
                inr(b.netProfit),
                `${Number(b.netMarginPct || 0).toFixed(1)}%`,
                `${Number(b.foodCostPct || 0).toFixed(1)}%`,
                <BranchTargets key={`${b.restaurantId}-t`} targets={b.targets} />,
              ])}
              empty="No P&L data for this window." />
          </Panel>
        </div>
      )}
    </div>
  );
}
