import { useState } from 'react';
import SalesReportTab from '../../components/group/reports/SalesReportTab.jsx';
import OffersReportTab from '../../components/group/reports/OffersReportTab.jsx';
import LeaderboardTab from '../../components/group/reports/LeaderboardTab.jsx';
import DiscountsTab from '../../components/group/reports/DiscountsTab.jsx';
import PaymentsTab from '../../components/group/reports/PaymentsTab.jsx';
import ExpensesReportTab from '../../components/group/reports/ExpensesReportTab.jsx';

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }

const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
];

function presetRange(key) {
  const now = new Date();
  if (key === 'today') {
    const s = ymd(now);
    return { from: s, to: s };
  }
  if (key === 'week') {
    const day = now.getDay(); // 0 = Sunday
    const diffToMonday = day === 0 ? 6 : day - 1;
    const start = new Date(now);
    start.setDate(now.getDate() - diffToMonday);
    return { from: ymd(start), to: ymd(now) };
  }
  // month
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: ymd(start), to: ymd(now) };
}

function TabIcon({ tab }) {
  const common = { viewBox: '0 0 20 20', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (tab === 'sales') return <svg {...common}><path d="M3 15l4-5 3 3 6-8" /><path d="M13 5h3v3" /></svg>;
  if (tab === 'offers') return <svg {...common}><path d="M9 3l2 2h4a1 1 0 0 1 1 1v4l2 2-2 2v4a1 1 0 0 1-1 1h-4l-2 2-2-2H3a1 1 0 0 1-1-1v-4l-2-2 2-2V6a1 1 0 0 1 1-1h4l2-2z" /><path d="M7 13l6-6" /></svg>;
  if (tab === 'leaderboard') return <svg {...common}><path d="M6 4h8v3a4 4 0 0 1-8 0V4z" /><path d="M6 5H4a2 2 0 0 0 2 3M14 5h2a2 2 0 0 1-2 3" /><path d="M8 11v2M12 11v2M7 16h6M8 13h4l1 3H7l1-3z" /></svg>;
  if (tab === 'discounts') return <svg {...common}><circle cx="6" cy="6" r="1.5" /><circle cx="14" cy="14" r="1.5" /><path d="M14.5 5.5l-9 9" /></svg>;
  if (tab === 'payments') return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" /></svg>;
  if (tab === 'expenses') return <svg {...common}><path d="M4 4h12v12l-2-1.2-2 1.2-2-1.2-2 1.2-2-1.2L4 16V4z" /><path d="M7 8h6M7 11h4" /></svg>;
  return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /></svg>;
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="14" height="12" rx="2" /><path d="M3 8h14M7 3v3M13 3v3" />
    </svg>
  );
}

// Tabs are listed here so later tasks (Offers/Leaderboard/Discounts/Payments) can append entries.
const TABS = [
  { key: 'sales', label: 'Sales', Component: SalesReportTab },
  { key: 'offers', label: 'Offers', Component: OffersReportTab },
  { key: 'leaderboard', label: 'Leaderboard', Component: LeaderboardTab },
  { key: 'discounts', label: 'Discounts', Component: DiscountsTab },
  { key: 'payments', label: 'Payments', Component: PaymentsTab },
  { key: 'expenses', label: 'Expenses', Component: ExpensesReportTab },
];

function prettyRange(range) {
  if (!range?.from) return '';
  if (range.from === range.to) return range.from;
  return `${range.from} → ${range.to}`;
}

export default function GroupReports() {
  const [tab, setTab] = useState('sales');
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [customOpen, setCustomOpen] = useState(false);

  const usingCustom = customOpen && custom.from && custom.to;
  const range = usingCustom ? custom : presetRange(preset);

  const pickPreset = (key) => { setCustomOpen(false); setCustom({ from: '', to: '' }); setPreset(key); };

  const seg = (on) =>
    `rounded-md px-3 py-1.5 text-xs font-medium transition ${on ? 'bg-ledger-ink text-white shadow-sm' : 'text-ledger-muted hover:text-ledger-ink'}`;

  const ActiveTab = TABS.find((t) => t.key === tab)?.Component || SalesReportTab;

  return (
    <div className="min-h-full bg-ledger-paper font-sans text-ledger-ink">
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-5 sm:px-6">
        {/* header band */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-ledger-faint">Chain reports</p>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-ledger-ink">Every branch, one ledger</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg border border-ledger-line bg-ledger-card p-0.5 shadow-ledger">
              {PRESETS.map((p) => (
                <button key={p.key} type="button" className={seg(!customOpen && preset === p.key)} onClick={() => pickPreset(p.key)}>{p.label}</button>
              ))}
              <button type="button" onClick={() => setCustomOpen((v) => !v)} className={`inline-flex items-center gap-1.5 ${seg(customOpen)}`}>
                <CalendarIcon />Custom
              </button>
            </div>
          </div>
        </div>

        {customOpen && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-ledger-line bg-ledger-card px-3 py-2.5 shadow-ledger">
            <span className="font-mono text-[11px] uppercase tracking-wider text-ledger-faint">Range</span>
            <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
              className="rounded-lg border border-ledger-line bg-ledger-paper px-2.5 py-1.5 font-mono text-sm text-ledger-ink focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
            <span className="text-sm text-ledger-faint">to</span>
            <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
              className="rounded-lg border border-ledger-line bg-ledger-paper px-2.5 py-1.5 font-mono text-sm text-ledger-ink focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
            {!usingCustom && <span className="text-xs text-ledger-faint">Pick both dates to apply.</span>}
          </div>
        )}

        {/* ledger tab strip */}
        <div className="mt-5 border-b border-ledger-line">
          <div className="-mb-px flex flex-wrap gap-x-1 gap-y-0">
            {TABS.map(({ key, label }) => {
              const on = tab === key;
              return (
                <button key={key} type="button" onClick={() => setTab(key)}
                  className={`relative inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ${on ? 'border-ledger-brand text-ledger-ink' : 'border-transparent text-ledger-faint hover:text-ledger-muted'}`}>
                  <TabIcon tab={key} />{label}
                </button>
              );
            })}
          </div>
        </div>

        {/* active report */}
        <div className="mt-5" key={`${tab}-${range.from}-${range.to}`}>
          <ActiveTab range={range} />
        </div>

        <p className="mt-8 text-center font-mono text-[11px] text-ledger-faint">Showing {prettyRange(range)} · figures are net of tax</p>
      </div>
    </div>
  );
}
