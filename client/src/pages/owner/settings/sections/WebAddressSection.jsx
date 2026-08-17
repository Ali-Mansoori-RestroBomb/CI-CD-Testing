/**
 * WebAddressSection — owner sets/edits their public link "slug", which becomes
 * their PWA subdomain (<slug>.restrobomb.com) used by the QR menu + review links
 * and the ordering PWA.
 *
 * Self-PATCHes /restaurants/me { slug } for full control over the server's
 * reserved / taken / format errors. Warns + requires an explicit confirm when
 * CHANGING an existing slug, because that breaks any already-printed QR codes
 * or shared links.
 *
 * Props: { restaurant, refetch, notify }
 */
import { useEffect, useMemo, useState } from 'react';
import axios from '../../../../api/axiosInstance.js';

function normalizeSlug(raw) {
  return String(raw || '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function rootDomain() {
  const h = (typeof window !== 'undefined' && window.location?.hostname) || '';
  if (!h || h === 'localhost' || /^[0-9.]+$/.test(h)) return 'restrobomb.com';
  const parts = h.split('.');
  return parts.length >= 2 ? parts.slice(-2).join('.') : h;
}

export default function WebAddressSection({ restaurant, refetch, notify }) {
  const current = restaurant?.slug || '';
  const [value, setValue] = useState(current);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    setValue(restaurant?.slug || '');
    setConfirming(false);
  }, [restaurant?.slug]);

  const domain = useMemo(() => rootDomain(), []);
  const preview = normalizeSlug(value);
  const changed = !!preview && preview !== current;

  async function doSave() {
    setSaving(true);
    try {
      await axios.patch('/restaurants/me', { slug: value });
      notify?.('success', current ? 'Your link was updated' : 'Your link is set');
      setConfirming(false);
      refetch?.();
    } catch (err) {
      notify?.('error', err?.response?.data?.error || 'Could not update your link');
    } finally {
      setSaving(false);
    }
  }

  function onSaveClick() {
    if (!preview) {
      notify?.('error', 'Enter a link name (letters, numbers and hyphens).');
      return;
    }
    if (preview === current) {
      notify?.('info', 'That’s already your link.');
      return;
    }
    if (current && !confirming) {
      setConfirming(true); // changing an existing slug → warn first
      return;
    }
    doSave();
  }

  return (
    <div>
      <p className="mb-4 text-sm text-slate-500">
        This is your restaurant’s web address. Your <strong>QR menu</strong> and{' '}
        <strong>review</strong> links (and your ordering page) all live under it. Pick something
        short and memorable.
      </p>

      <label htmlFor="rb-slug" className="mb-1.5 block text-sm font-medium text-slate-800">
        Your link name
      </label>
      <div className="flex items-stretch overflow-hidden rounded-lg border border-slate-300 focus-within:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500/20">
        <span className="flex select-none items-center bg-slate-50 px-3 text-sm text-slate-400">
          https://
        </span>
        <input
          id="rb-slug"
          type="text"
          value={value}
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          disabled={saving}
          onChange={(e) => {
            setValue(e.target.value);
            setConfirming(false);
          }}
          placeholder="the-corner-cafe"
          className="min-w-0 flex-1 border-0 px-2 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-0"
        />
        <span className="flex select-none items-center bg-slate-50 px-3 text-sm text-slate-400">
          .{domain}
        </span>
      </div>

      <p className="mt-2 text-xs text-slate-500">
        Your link will be{' '}
        <span className="font-mono font-medium text-slate-700">
          {preview || 'your-link'}.{domain}
        </span>
        . Lowercase letters, numbers and hyphens only.
      </p>

      {current ? (
        <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <p className="mb-1 font-medium text-slate-700">Your live links</p>
          <p className="truncate">
            Menu: <span className="font-mono text-slate-700">{current}.{domain}/menu/{restaurant?._id}</span>
          </p>
          <p className="truncate">
            Reviews: <span className="font-mono text-slate-700">{current}.{domain}/rev/{restaurant?._id}</span>
          </p>
        </div>
      ) : null}

      {confirming ? (
        <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <div className="flex items-start gap-2.5">
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              width="20"
              height="20"
              aria-hidden="true"
              className="mt-0.5 shrink-0 text-amber-600"
            >
              <path d="M10 7.5v3.5" />
              <path d="M10 14h.01" />
              <path d="M8.6 3.3 1.7 15a1.6 1.6 0 0 0 1.4 2.4h13.8a1.6 1.6 0 0 0 1.4-2.4L11.4 3.3a1.6 1.6 0 0 0-2.8 0z" />
            </svg>
            <div className="text-sm text-amber-800">
              <p className="font-semibold">
                Change your link from “{current}” to “{preview}”?
              </p>
              <p className="mt-1 text-amber-700">
                Any QR codes or links you’ve already printed or shared point to the old address and
                will stop working. You’ll need to reprint your QR after changing this.
              </p>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={doSave}
              disabled={saving}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
            >
              {saving ? 'Changing…' : 'Yes, change my link'}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              disabled={saving}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={onSaveClick}
          disabled={saving || !changed}
          className="mt-4 rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-orange-600 disabled:opacity-40"
        >
          {saving ? 'Saving…' : current ? 'Update link' : 'Set link'}
        </button>
      )}
    </div>
  );
}
