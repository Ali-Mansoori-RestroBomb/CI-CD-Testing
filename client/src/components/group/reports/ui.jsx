// "The Ledger" — shared UI kit for the chain reports console.
// Warm hospitality-finance aesthetic: IBM Plex Sans headings, IBM Plex Mono figures,
// warm paper canvas, restrained orange, and the signature per-branch comparison bars.
// No emoji — inline SVG only.

export const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
export const num = (n) => (Number(n) || 0).toLocaleString('en-IN');

// ── figures (mono, the ledger texture) ───────────────────────────────────────
const FIG_SIZE = { xl: 'text-[2.1rem] sm:text-[2.5rem] leading-none', lg: 'text-2xl', md: 'text-lg', sm: 'text-sm', xs: 'text-xs' };
const FIG_TONE = { ink: 'text-ledger-ink', brand: 'text-ledger-brand', muted: 'text-ledger-muted', faint: 'text-ledger-faint' };
export function Figure({ children, size = 'md', tone = 'ink', className = '' }) {
  return <span className={`font-mono tabular-nums tracking-tight ${FIG_SIZE[size]} ${FIG_TONE[tone]} ${className}`}>{children}</span>;
}

export function Eyebrow({ children, className = '' }) {
  return <p className={`font-mono text-[10.5px] font-medium uppercase tracking-[0.16em] text-ledger-faint ${className}`}>{children}</p>;
}

function TriUp() { return <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 2l3.2 5.5H1.8z" fill="currentColor" /></svg>; }
function TriDown() { return <svg width="8" height="8" viewBox="0 0 10 10" aria-hidden="true"><path d="M5 8L1.8 2.5h6.4z" fill="currentColor" /></svg>; }
export function Delta({ value }) {
  if (value == null || !Number.isFinite(value)) return null;
  const up = value >= 0;
  return (
    <span className={`inline-flex items-center gap-0.5 font-mono text-xs font-semibold ${up ? 'text-success-600' : 'text-danger-600'}`}>
      {up ? <TriUp /> : <TriDown />}{Math.abs(value).toFixed(1)}%
    </span>
  );
}

// ── panel + section title ─────────────────────────────────────────────────────
export function Panel({ children, className = '', pad = true }) {
  return <div className={`rounded-2xl border border-ledger-line bg-ledger-card shadow-ledger ${pad ? 'p-4 sm:p-5' : ''} ${className}`}>{children}</div>;
}

export function SectionTitle({ children, hint, right }) {
  return (
    <div className="mb-3 flex items-end justify-between gap-3">
      <div>
        <h3 className="font-display text-sm font-semibold text-ledger-ink">{children}</h3>
        {hint && <p className="mt-0.5 text-xs text-ledger-muted">{hint}</p>}
      </div>
      {right}
    </div>
  );
}

// ── hero stat band ────────────────────────────────────────────────────────────
// hero: { label, value, delta?, sub? }   stats: [{ label, value, sub? }]
export function StatBand({ hero, stats = [] }) {
  return (
    <Panel pad={false} className="overflow-hidden animate-ledger-rise">
      <div className="flex flex-col sm:flex-row">
        <div className="relative flex-1 bg-ledger-brandsoft/70 p-5 sm:p-6">
          <span className="absolute left-0 top-5 bottom-5 w-1 rounded-r bg-ledger-brand" aria-hidden="true" />
          <Eyebrow>{hero.label}</Eyebrow>
          <div className="mt-2 flex items-baseline gap-2.5">
            <Figure size="xl" tone="ink" className="font-medium">{hero.value}</Figure>
            <Delta value={hero.delta} />
          </div>
          {hero.sub && <p className="mt-1.5 text-xs text-ledger-muted">{hero.sub}</p>}
        </div>
        <div className={`grid flex-[1.5] grid-cols-2 ${stats.length >= 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
          {stats.map((s, i) => (
            <div key={i} className="border-t border-ledger-line p-4 sm:border-l sm:border-t-0">
              <Eyebrow>{s.label}</Eyebrow>
              <div className="mt-1.5"><Figure size="md">{s.value}</Figure></div>
              {s.sub && <p className="mt-0.5 text-[11px] text-ledger-faint">{s.sub}</p>}
            </div>
          ))}
        </div>
      </div>
    </Panel>
  );
}

// ── the signature: per-branch comparison bars ─────────────────────────────────
export function ViewOnlyTag() {
  return <span className="rounded-full bg-warning-50 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-warning-700">View only</span>;
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" /><circle cx="10" cy="10" r="2" />
    </svg>
  );
}
export function DrillButton({ onClick, label = 'View full report' }) {
  return (
    <button type="button" onClick={onClick} title={label}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ledger-muted opacity-0 transition hover:bg-ledger-brandsoft hover:text-ledger-brand focus:opacity-100 group-hover:opacity-100 sm:text-[11px]">
      <EyeIcon /><span className="hidden sm:inline">Open</span>
    </button>
  );
}

// rows: [{ id, name, value, valueLabel, secondary, access, live }]
export function CompareBars({ rows = [], onOpen, ranked = true }) {
  if (rows.length === 0) return <p className="py-6 text-center text-sm text-ledger-faint">No branches to compare for this period.</p>;
  // Rank must track bar length — sort descending by value so #1 is always the longest bar.
  const list = ranked ? [...rows].sort((a, b) => (Math.abs(Number(b.value) || 0) - (Math.abs(Number(a.value) || 0)))) : rows;
  const max = Math.max(1, ...list.map((r) => Math.abs(Number(r.value) || 0)));
  return (
    <div className="space-y-0.5">
      {list.map((r, i) => {
        const pct = Math.max(3, Math.round((Math.abs(Number(r.value) || 0) / max) * 100));
        const dim = r.live === false;
        return (
          <div key={r.id ?? i} className="group grid grid-cols-[1.4rem_1fr_auto] items-center gap-3 rounded-xl px-2 py-2.5 transition hover:bg-ledger-paper">
            {ranked ? <span className="text-center font-mono text-xs text-ledger-faint">{i + 1}</span> : <span />}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className={`truncate text-sm font-medium ${dim ? 'text-ledger-faint' : 'text-ledger-ink'}`}>{r.name}</span>
                {r.access === 'view' && <ViewOnlyTag />}
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-ledger-line">
                <div className="h-full rounded-full bg-gradient-to-r from-primary-400 to-primary-600 transition-[width] duration-500 ease-out" style={{ width: `${pct}%` }} />
              </div>
            </div>
            <div className="flex items-center gap-2 text-right">
              <div className="min-w-[4.5rem]">
                <Figure size="sm" className="font-medium">{r.valueLabel}</Figure>
                {r.secondary != null && <div className="font-mono text-[11px] text-ledger-faint">{r.secondary}</div>}
              </div>
              {onOpen && <DrillButton onClick={() => onOpen(r)} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── ledger table (hairline, mono right-aligned figures) ───────────────────────
// head: string[]  rows: cell[][]  right: number[] (right-align)  mono: number[] (mono font)
export function LedgerTable({ head, rows = [], right = [], mono = [], empty = 'Nothing to show for this period.' }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full">
        <thead>
          <tr className="border-b border-ledger-line">
            {head.map((h, i) => (
              <th key={i} className={`px-2 pb-2 font-mono text-[10.5px] font-medium uppercase tracking-wider text-ledger-faint ${right.includes(i) ? 'text-right' : 'text-left'}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <tr><td colSpan={head.length} className="py-8 text-center text-sm text-ledger-faint">{empty}</td></tr>}
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-ledger-line/60 transition last:border-0 hover:bg-ledger-paper">
              {r.map((c, j) => (
                <td key={j} className={`px-2 py-2.5 text-sm ${right.includes(j) ? 'text-right' : 'text-left'} ${mono.includes(j) ? 'font-mono tabular-nums text-ledger-ink' : 'text-ledger-ink'}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── export bar ────────────────────────────────────────────────────────────────
function DownloadIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v9M10 12l-3-3M10 12l3-3" /><path d="M4 14v1a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-1" />
    </svg>
  );
}
export function ExportBar({ onExport }) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-ledger-line bg-ledger-card shadow-ledger">
      <button type="button" onClick={() => onExport('csv')}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-ledger-muted transition hover:bg-ledger-paper hover:text-ledger-ink">
        <DownloadIcon />Export CSV
      </button>
      <span className="w-px bg-ledger-line" aria-hidden="true" />
      <button type="button" onClick={() => onExport('pdf')}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-ledger-muted transition hover:bg-ledger-paper hover:text-ledger-ink">
        <DownloadIcon />Export PDF
      </button>
    </div>
  );
}

// ── report header (eyebrow + title + optional export) ─────────────────────────
export function ReportHead({ eyebrow, title, hint, right }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        {eyebrow && <Eyebrow className="mb-1">{eyebrow}</Eyebrow>}
        <h2 className="font-display text-lg font-semibold text-ledger-ink">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-ledger-muted">{hint}</p>}
      </div>
      {right}
    </div>
  );
}

// ── states ────────────────────────────────────────────────────────────────────
export function LoadingState({ label = 'Loading the numbers…' }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-ledger-line bg-ledger-card p-8 text-sm text-ledger-muted shadow-ledger">
      <svg className="h-4 w-4 animate-spin text-ledger-brand" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.2" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      {label}
    </div>
  );
}
export function ErrorState({ message }) {
  return (
    <div className="rounded-2xl border border-danger-100 bg-danger-50 p-5 text-sm text-danger-700 shadow-ledger">
      <p className="font-medium">This report didn’t load.</p>
      <p className="mt-0.5 text-danger-600">{message || 'Check your connection and try again.'}</p>
    </div>
  );
}
