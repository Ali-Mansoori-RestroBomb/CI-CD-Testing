import { useState } from 'react';

/** Collapsible "How to join via group code" for table-occupied / friend view. */
export default function GroupCodeInstructionCollapsible() {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4 w-full max-w-xs rounded-xl border border-primary-200 bg-primary-50/80">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-3 py-2.5 text-left text-sm font-medium text-primary-800"
      >
        <span>Show group code instruction</span>
        <span className="text-primary-600" aria-hidden>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="border-t border-primary-200 px-3 py-2.5 text-xs text-primary-800">
          <p className="mb-1.5 font-medium">How to join via group code</p>
          <ol className="list-decimal list-inside space-y-1">
            <li>Scan the table QR at the restaurant (or open the link shared by your friend).</li>
            <li>Go to the <strong>More</strong> tab (bottom navigation).</li>
            <li>Enter the 6-letter code from your friend and tap <strong>Join</strong>.</li>
          </ol>
        </div>
      )}
    </div>
  );
}
