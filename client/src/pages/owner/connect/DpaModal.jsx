import { useState, useRef } from 'react';

const SCROLL_THRESHOLD_PX = 16;

export default function DpaModal({ text, onAccept, onCancel }) {
  const [scrolled, setScrolled] = useState(false);
  const ref = useRef(null);

  function handleScroll() {
    const el = ref.current;
    if (!el) return;
    if (el.scrollHeight - (el.scrollTop + el.clientHeight) <= SCROLL_THRESHOLD_PX) {
      setScrolled(true);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-2xl shadow-xl flex flex-col max-h-[90vh]">
        <header className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold">Data Processing Agreement</h2>
          <p className="text-sm text-slate-500 mt-1">
            Restrobomb processes your restaurant data on your behalf. Please scroll through and accept.
          </p>
        </header>

        <div
          ref={ref}
          data-testid="dpa-scroller"
          onScroll={handleScroll}
          className="px-6 py-4 overflow-y-auto whitespace-pre-wrap text-sm text-slate-700 flex-1"
        >
          {text}
        </div>

        {!scrolled && (
          <p className="px-6 pb-2 text-xs text-slate-500" role="status">
            ▼ Please scroll to read all of the agreement
          </p>
        )}

        <footer className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={!scrolled}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Accept
          </button>
        </footer>
      </div>
    </div>
  );
}
