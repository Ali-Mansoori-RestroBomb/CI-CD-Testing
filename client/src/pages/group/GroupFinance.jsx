import { useEffect, useState } from 'react';
import { getChainSuppliers } from '../../api/supplierCredit.js';
import PnlTab from '../../components/group/finance/PnlTab.jsx';
import GstTab from '../../components/group/finance/GstTab.jsx';
import CashTab from '../../components/group/finance/CashTab.jsx';
import ApprovalsTab from '../../components/group/finance/ApprovalsTab.jsx';
import TargetsTab from '../../components/group/finance/TargetsTab.jsx';
import SuppliersTab from '../../components/group/finance/SuppliersTab.jsx';
import PurchasesTab from '../../components/group/finance/PurchasesTab.jsx';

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
  if (tab === 'pnl') return <svg {...common}><path d="M3 15l4-5 3 3 6-8" /><path d="M13 5h3v3" /></svg>;
  if (tab === 'gst') return <svg {...common}><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M7 10h6M7 13h4M7 7h6" /></svg>;
  if (tab === 'cash') return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /><circle cx="10" cy="10" r="2" /><path d="M5 8v0M15 12v0" /></svg>;
  if (tab === 'approvals') return <svg {...common}><path d="M8 4H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3" /><rect x="7" y="3" width="6" height="3" rx="1" /><path d="M7 11l2 2 4-4" /></svg>;
  if (tab === 'targets') return <svg {...common}><circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3" /><path d="M10 3v2M10 15v2M3 10h2M15 10h2" /></svg>;
  if (tab === 'suppliers') return <svg {...common}><path d="M3 7h14v9H3z" /><path d="M7 7V4h6v3" /><path d="M7 11h6" /></svg>;
  if (tab === 'purchases') return <svg {...common}><path d="M4 4h2l2 9h7l2-6H7" /><circle cx="9" cy="16" r="1" /><circle cx="15" cy="16" r="1" /></svg>;
  return <svg {...common}><rect x="3" y="5" width="14" height="10" rx="2" /></svg>;
}

function CalendarIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4.5" width="14" height="12" rx="2" /><path d="M3 8h14M7 3v3M13 3v3" />
    </svg>
  );
}

// Tabs are listed here so later tasks can restyle/extend entries. `creditOnly`
// tabs show only when some branch has flags.supplierCredit on (spec §9).
const TABS = [
  { key: 'pnl', label: 'P&L', Component: PnlTab },
  { key: 'gst', label: 'GST', Component: GstTab },
  { key: 'cash', label: 'Cash', Component: CashTab },
  { key: 'approvals', label: 'Approvals', Component: ApprovalsTab },
  { key: 'suppliers', label: 'Suppliers', Component: SuppliersTab, creditOnly: true },
  { key: 'purchases', label: 'Purchases', Component: PurchasesTab, creditOnly: true },
  { key: 'targets', label: 'Targets', Component: TargetsTab },
];

function prettyRange(range) {
  if (!range?.from) return '';
  if (range.from === range.to) return range.from;
  return `${range.from} → ${range.to}`;
}

export default function GroupFinance() {
  const [tab, setTab] = useState('pnl');
  const [preset, setPreset] = useState('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [customOpen, setCustomOpen] = useState(false);
  const [creditOn, setCreditOn] = useState(false);

  useEffect(() => {
    let live = true;
    getChainSuppliers({ enabledOnly: 1 })
      .then((r) => { if (live) setCreditOn(r?.enabled === true); })
      .catch(() => { if (live) setCreditOn(false); });
    return () => { live = false; };
  }, []);
  const tabs = TABS.filter((t) => !t.creditOnly || creditOn);

  const usingCustom = customOpen && custom.from && custom.to;
  const range = usingCustom ? custom : presetRange(preset);

  const pickPreset = (key) => { setCustomOpen(false); setCustom({ from: '', to: '' }); setPreset(key); };

  const seg = (on) =>
    `rounded-md px-3 py-1.5 text-xs font-medium transition ${on ? 'bg-ledger-ink text-white shadow-sm' : 'text-ledger-muted hover:text-ledger-ink'}`;

  const activeTabDef = tabs.find((t) => t.key === tab) || tabs[0];
  const ActiveTab = activeTabDef.Component;

  return (
    <div className="min-h-full bg-ledger-paper font-sans text-ledger-ink">
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-5 sm:px-6">
        {/* header band */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-ledger-faint">Chain finance</p>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-ledger-ink">The money</h1>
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
            {tabs.map(({ key, label }) => {
              const on = activeTabDef.key === key;
              return (
                <button key={key} type="button" onClick={() => setTab(key)}
                  className={`relative inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition ${on ? 'border-ledger-brand text-ledger-ink' : 'border-transparent text-ledger-faint hover:text-ledger-muted'}`}>
                  <TabIcon tab={key} />{label}
                </button>
              );
            })}
          </div>
        </div>

        {/* active tab */}
        <div className="mt-5" key={`${activeTabDef.key}-${range.from}-${range.to}`}>
          <ActiveTab range={range} />
        </div>

        {activeTabDef.key !== 'approvals' && activeTabDef.key !== 'targets' && activeTabDef.key !== 'suppliers' && activeTabDef.key !== 'purchases' && (
          <p className="mt-8 text-center font-mono text-[11px] text-ledger-faint">Consolidated across all branches{tab === 'approvals' ? '' : ` · ${prettyRange(range)}`}</p>
        )}
      </div>
    </div>
  );
}
