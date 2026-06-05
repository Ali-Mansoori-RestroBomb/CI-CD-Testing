// client/src/pages/superadmin/finderInsights/format.js
// Pure formatting helpers for the Finder Insights dashboard. No React/DOM, so
// they unit-test under plain `node --test`.

export function num(n) {
  return n == null || Number.isNaN(n) ? '—' : String(n);
}

export function pctStr(ratio) {
  if (ratio == null || Number.isNaN(ratio)) return '—';
  return `${(ratio * 100).toFixed(1)}%`;
}

export function secsToMin(s) {
  if (!s || Number.isNaN(s)) return '0m 0s';
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}m ${sec}s`;
}

export function funnelStages(funnel) {
  const f = funnel || {};
  const search = f.search || 0;
  const rate = (n) => (search ? n / search : 0);
  return [
    { key: 'search', label: 'Searched', count: f.search || 0, rate: 1 },
    { key: 'viewed', label: 'Viewed', count: f.viewed || 0, rate: rate(f.viewed || 0) },
    { key: 'im_going', label: "I'm going", count: f.im_going || 0, rate: rate(f.im_going || 0) },
    { key: 'went', label: 'Went', count: f.went || 0, rate: rate(f.went || 0) },
  ];
}
