import { useEffect, useState } from 'react';
import {
  CATEGORY_ICON_KEYS, CATEGORY_ICON_LABELS, CategoryIcon, guessCategoryIcon,
} from './categoryIcons.jsx';

/**
 * Picks the icon a category shows in the customer app's category row
 * (flags.categoryIcons). A tap saves at once through `onPick(category, key)`
 * — `null` means "Automatic", the guess from the name — and closes on success.
 * A failed save keeps the picker open and says so, so a pick is never silently
 * lost.
 */
export default function CategoryIconPicker({ category, current, onPick, onClose }) {
  const [saving, setSaving] = useState(null);
  const [error, setError] = useState('');
  const guess = guessCategoryIcon(category);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const choose = async (key) => {
    setSaving(key ?? 'auto');
    setError('');
    try {
      await onPick(category, key);
      onClose();
    } catch {
      setError('Could not save the icon. Check your connection and try again.');
    } finally {
      setSaving(null);
    }
  };

  const tile = (key, label, selected, onClick, busy) => (
    <button
      key={key}
      type="button"
      onClick={onClick}
      disabled={saving !== null}
      aria-pressed={selected}
      aria-label={label}
      className={`flex flex-col items-center gap-1 rounded-xl border p-2 text-[11px] font-medium transition-colors disabled:opacity-60 ${
        selected ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-gray-200 text-gray-700 hover:bg-gray-50'
      }`}
    >
      <CategoryIcon icon={key === 'auto' ? guess : key} className="h-6 w-6" />
      <span className="line-clamp-1">{busy ? 'Saving…' : label}</span>
    </button>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 p-3 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Icon for ${category}`}
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-4 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-start justify-between gap-3">
          <h3 className="text-base font-semibold text-gray-900">Icon for {category}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-gray-500 hover:bg-gray-100">
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        <p className="mb-3 text-xs text-gray-500">Shown above the menu in the customer app.</p>
        {error && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {tile('auto', `Automatic (${CATEGORY_ICON_LABELS[guess]})`, !current, () => choose(null), saving === 'auto')}
          {CATEGORY_ICON_KEYS.map((key) =>
            tile(key, CATEGORY_ICON_LABELS[key] || key, current === key, () => choose(key), saving === key))}
        </div>
      </div>
    </div>
  );
}
