/**
 * QsrCounterSection — QSR / Counter settings for segment === 'qsr'.
 *
 * Displays:
 *   - Counter QR link (copy-to-clipboard)
 *   - Kiosk mode link (copy + open in new tab)
 *   - Ordering flow mode (read-only; configure from Ordering Flow page)
 *   - Takeaway status (read-only)
 *
 * Save wiring: no PATCH needed here — pure link display + clipboard copy.
 * Clipboard feedback via notify('success', msg).
 *
 * Props: { restaurant, notify, refetch }
 */

// Copy icon (20×20, 1.5 stroke, currentColor, no fill)
const IconCopy = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="16"
    height="16"
    aria-hidden="true"
  >
    <rect x="7" y="7" width="10" height="10" rx="1.5" />
    <path d="M13 7 V4.5 a1.5 1.5 0 00-1.5-1.5 H4.5 A1.5 1.5 0 003 4.5 v7 A1.5 1.5 0 004.5 13 H7" />
  </svg>
);

const IconExternal = (
  <svg
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="16"
    height="16"
    aria-hidden="true"
  >
    <path d="M11 4 h5 v5" />
    <path d="M16 4 l-8 8" />
    <path d="M9 5 H4 a1 1 0 00-1 1 v10 a1 1 0 001 1 h10 a1 1 0 001-1 v-5" />
  </svg>
);

function getPwaBase() {
  return (
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_PWA_URL) ||
    (typeof import.meta !== 'undefined' && import.meta.env?.DEV
      ? 'http://localhost:5174'
      : 'https://order.restrobomb.com')
  ).replace(/\/$/, '');
}

export default function QsrCounterSection({ restaurant, notify }) {
  const rid = restaurant?._id;
  const pwaBase = getPwaBase();
  const counterUrl = `${pwaBase}/r/${rid}/counter`;
  const kioskUrl = `${pwaBase}/r/${rid}/kiosk`;

  const copyToClipboard = (url, label) => {
    navigator.clipboard?.writeText(url).then(
      () => notify('success', label),
      () => notify('error', 'Could not copy — try selecting the link manually'),
    );
  };

  const flowMode = restaurant?.settings?.orderingFlow?.mode;
  const flowLabel = flowMode === 'guided' ? 'Guided (decision tree)' : 'Direct (category tabs)';
  const takeawayLabel = restaurant?.settings?.takeawayEnabled ? 'enabled' : 'disabled';

  return (
    <div className="space-y-4">
      {/* Ordering flow (read-only) */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Ordering flow</p>
        <p className="text-sm text-slate-600">
          Mode:{' '}
          <span className="font-semibold">{flowLabel}</span>
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Configure your ordering flow and decision tree from the{' '}
          <a href="/ordering-flow" className="text-orange-600 underline focus-visible:outline-orange-500">
            Ordering Flow
          </a>{' '}
          page.
        </p>
      </div>

      {/* Counter QR link */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Counter QR link (for customers in line)</p>
        <p className="mb-1 text-xs text-slate-500">
          Print this QR and place it at the counter. Customers scan to order from their phone.
        </p>
        <p className="mb-2 break-all font-mono text-sm text-slate-800">{counterUrl}</p>
        <button
          type="button"
          onClick={() => copyToClipboard(counterUrl, 'Counter link copied')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
        >
          {IconCopy}
          Copy counter link
        </button>
      </div>

      {/* Kiosk mode */}
      <div className="rounded-lg border border-orange-200 bg-orange-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Kiosk mode (tablet at counter)</p>
        <p className="mb-1 text-xs text-slate-500">
          Open this URL on a tablet and place it at the counter. Customers tap to order, get a
          token, and the screen auto-resets for the next person.
        </p>
        <p className="mb-2 break-all font-mono text-sm text-slate-800">{kioskUrl}</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => copyToClipboard(kioskUrl, 'Kiosk link copied')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            {IconCopy}
            Copy kiosk link
          </button>
          <a
            href={kioskUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-100 px-3 py-1.5 text-sm font-medium text-orange-800 shadow-sm transition hover:bg-orange-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
          >
            {IconExternal}
            Open kiosk
          </a>
        </div>
      </div>

      {/* Takeaway (read-only) */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Takeaway</p>
        <p className="text-sm text-slate-600">
          Takeaway is <span className="font-semibold">{takeawayLabel}</span> for counter orders.
        </p>
      </div>
    </div>
  );
}
