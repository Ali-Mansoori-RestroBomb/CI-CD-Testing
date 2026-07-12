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
  const common = { viewBox: '0 0 20 20', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (tab === 'sales') {
    return <svg {...common}><path d="M3 15l4-5 3 3 6-8" /><path d="M13 5h3v3" /></svg>;
  }
  if (tab === 'offers') {
    return (
      <svg {...common}>
        <path d="M9 3l2 2h4a1 1 0 0 1 1 1v4l2 2-2 2v4a1 1 0 0 1-1 1h-4l-2 2-2-2H3a1 1 0 0 1-1-1v-4l-2-2 2-2V6a1 1 0 0 1 1-1h4l2-2z" />
        <circle cx="7.5" cy="8.5" r="0.75" fill="currentColor" /><path d="M7 13l6-6" />
      </svg>
    );
  }
  if (tab === 'leaderboard') {
    return (
      <svg {...common}>
        <path d="M6 4h8v3a4 4 0 0 1-8 0V4z" />
        <path d="M6 5H4a2 2 0 0 0 2 3M14 5h2a2 2 0 0 1-2 3" />
        <path d="M8 11v2M12 11v2M7 16h6M8 13h4l1 3H7l1-3z" />
      </svg>
    );
  }
  if (tab === 'discounts') {
    return <svg {...common}><circle cx="6" cy="6" r="1.5" /><circle cx="14" cy="14" r="1.5" /><path d="M14.5 5.5l-9 9" /></svg>;
  }
  if (tab === 'payments') {
    return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" /></svg>;
  }
  return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /><path d="M3 9h14M7 12h2" /></svg>;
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

export default function GroupReports() {
  const [tab, setTab] = useState('sales');
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [customOpen, setCustomOpen] = useState(false);

  const usingCustom = customOpen && custom.from && custom.to;
  const range = usingCustom ? custom : presetRange(preset);

  const pickPreset = (key) => { setCustomOpen(false); setCustom({ from: '', to: '' }); setPreset(key); };
  const datePill = (on) =>
    `rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? 'bg-primary-600 text-white shadow-sm' : 'bg-white text-gray-600 ring-1 ring-inset ring-gray-200 hover:bg-gray-50'}`;

  const ActiveTab = TABS.find((t) => t.key === tab)?.Component || SalesReportTab;

  return (
    <div className="space-y-5 px-4 pb-8">
      <div className="flex flex-wrap gap-1 rounded-xl bg-gray-100 p-1">
        {TABS.map(({ key, label }) => {
          const on = tab === key;
          return (
            <button key={key} type="button"
              onClick={() => setTab(key)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-medium transition ${on ? 'bg-white text-gray-900 shadow-sm ring-1 ring-black/5' : 'text-gray-500 hover:text-gray-900'}`}>
              <TabIcon tab={key} />{label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.key} type="button" className={datePill(!customOpen && preset === p.key)}
              onClick={() => pickPreset(p.key)}>{p.label}</button>
          ))}
          <button type="button" onClick={() => setCustomOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 ${datePill(customOpen)}`}>
            <CalendarIcon />Custom
          </button>
        </div>
      </div>

      {customOpen && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
          <span className="text-sm font-medium text-gray-600">Range</span>
          <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          <span className="text-sm text-gray-400">to</span>
          <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
            className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          {!usingCustom && <span className="text-xs text-gray-400">Pick both dates to apply</span>}
        </div>
      )}

      <ActiveTab range={range} />
    </div>
  );
}
