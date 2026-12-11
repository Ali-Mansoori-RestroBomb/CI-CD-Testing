import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { useAuthStore } from '../../../store/authStore.js';
import { downloadQrPdfs } from '../../../api/quickOnboarding.js';

const POLL_MS = 5000;
const POLL_FOR_MS = 10 * 60 * 1000;

export function buildWhatsAppLink(phone, credentials, restaurantName) {
  const text = [
    `Your RestroBomb login for ${restaurantName}`,
    `Sign in: ${credentials.loginUrl}`,
    `Login: ${credentials.loginId}`,
    `Password: ${credentials.password}`,
    'You will be asked to choose your own password when you sign in.',
  ].join('\n');
  return `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;
}

// The password lives only in this component's props: never logged, never stored.
export default function CredentialsCard({ result, pollStatus, ownerPhone, heading }) {
  const { restaurant, tables, credentials } = result;
  const user = useAuthStore((s) => s.user);
  const canOpenSettings = user?.role === 'root' || (user?.permissions || []).includes('restaurants');
  const [status, setStatus] = useState(null);
  const [timedOut, setTimedOut] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pdfError, setPdfError] = useState(false);

  useEffect(() => {
    const started = Date.now();
    let stopped = false;
    const id = setInterval(async () => {
      if (Date.now() - started > POLL_FOR_MS) { clearInterval(id); setTimedOut(true); return; }
      try {
        const s = await pollStatus(restaurant._id);
        if (stopped) return;
        setStatus(s);
        if (s?.ownerSignedIn && s?.passwordChanged) clearInterval(id);
      } catch { /* keep polling */ }
    }, POLL_MS);
    return () => { stopped = true; clearInterval(id); };
  }, [pollStatus, restaurant._id]);

  // The password is unrecoverable once this page is left.
  useEffect(() => {
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  // In-app navigation (sidebar, header links) never fires beforeunload, and the
  // app runs on <BrowserRouter>, where react-router's useBlocker is unavailable.
  // A capture-phase click listener runs before <Link>'s own handler; cancelling
  // preventDefault()s the click, which <Link> honours by not navigating.
  // Programmatic navigate() calls are not covered.
  useEffect(() => {
    const guard = (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target instanceof Element ? e.target.closest('a[href]') : null;
      if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
      if (!window.confirm("Leave this page? The password won't be shown again.")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener('click', guard, true);
    return () => document.removeEventListener('click', guard, true);
  }, []);

  // The global print stylesheet (index.css) only hides the rest of the page
  // while this class is on <body>, so other dashboard prints are untouched.
  useEffect(() => {
    document.body.classList.add('print-credentials-card');
    return () => document.body.classList.remove('print-credentials-card');
  }, []);

  const copy = async () => {
    const write = navigator.clipboard?.writeText;
    if (typeof write !== 'function') return;
    try {
      await navigator.clipboard.writeText(`Login: ${credentials.loginId}\nPassword: ${credentials.password}\n${credentials.loginUrl}`);
      setCopied(true);
    } catch { /* permission denied / insecure context: leave the button as Copy */ }
  };

  const pdf = async () => {
    setPdfError(false);
    try { await downloadQrPdfs(restaurant); } catch { setPdfError(true); }
  };

  return (
    <div className="credentials-card mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-5 print:border-0">
      <h2 className="text-lg font-semibold text-gray-900">{heading || `${restaurant.name} is live ✓`}</h2>
      <div className="mt-4 flex gap-4">
        <div data-testid="login-qr" data-value={credentials.loginUrl}>
          <QRCodeSVG value={credentials.loginUrl} size={112} />
        </div>
        <dl className="text-sm">
          <dt className="text-gray-500">Login</dt>
          <dd className="font-mono text-base text-gray-900">{credentials.loginId}</dd>
          <dt className="mt-2 text-gray-500">Password</dt>
          <dd className="font-mono text-base text-gray-900">{credentials.password}</dd>
        </dl>
      </div>
      <div className="mt-4 flex flex-wrap gap-2 print:hidden">
        <button type="button" onClick={copy} className="rounded border px-3 py-1.5 text-sm">{copied ? 'Copied' : 'Copy'}</button>
        {ownerPhone && (
          <a href={buildWhatsAppLink(ownerPhone, credentials, restaurant.name)} target="_blank" rel="noreferrer" className="rounded border px-3 py-1.5 text-sm">Send on WhatsApp</a>
        )}
        <button type="button" onClick={() => window.print()} className="rounded border px-3 py-1.5 text-sm">Print card</button>
      </div>
      <p className="mt-4 text-sm print:hidden">
        {status?.ownerSignedIn
          ? `✓ Owner signed in${status.passwordChanged ? ' · password set' : ''}`
          : timedOut ? 'Not signed in yet — the card still works.' : '⏳ Waiting for owner to sign in…'}
      </p>
      <div className="mt-4 flex flex-wrap gap-3 text-sm print:hidden">
        <Link to={`/superadmin/restaurants/quick/${restaurant._id}/menu`} target="_blank" rel="noreferrer" className="text-indigo-600">Add menu from photos</Link>
        {tables.count > 0 && (
          <button type="button" onClick={pdf} className="text-indigo-600">QR PDFs ({tables.count} tables)</button>
        )}
        {canOpenSettings && <Link to={`/superadmin/restaurants/${restaurant._id}`} target="_blank" rel="noreferrer" className="text-indigo-600">Open full settings</Link>}
      </div>
      {pdfError && <p className="mt-2 text-sm text-red-600 print:hidden" role="alert">Could not download the QR PDF.</p>}
      <p className="mt-4 text-xs text-amber-700 print:hidden">⚠ Password won't be shown again.</p>
    </div>
  );
}
