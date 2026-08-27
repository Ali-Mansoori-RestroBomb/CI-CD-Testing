/**
 * Bottom sheet that jumps the menu to a category.
 *
 * The chip rail lives in the sticky top bar, which on a tall phone is the furthest
 * point from the thumb, and it hides a dozen categories behind a horizontal scroll.
 * This shows all of them at once, opened from a button in the bottom bar.
 */
export default function CategoryJumpSheet({ open, categories = [], activeCategory, onJump, onClose }) {
  if (!open || !categories.length) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/40"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Jump to category"
    >
      <div
        className="mt-auto flex max-h-[70vh] flex-col rounded-t-2xl bg-white shadow-xl safe-area-inset-bottom"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
          <h3 className="text-base font-semibold text-gray-900">Jump to</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100"
            aria-label="Close"
          >
            <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="flex-1 overflow-y-auto py-1">
          {categories.map((c) => {
            const isCurrent = c.key === activeCategory;
            return (
              <button
                key={c.key}
                type="button"
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => {
                  onJump(c.key);
                  onClose();
                }}
                className={`flex w-full items-center justify-between px-4 py-3 text-left text-sm active:bg-gray-100 ${
                  isCurrent ? 'font-semibold text-primary-700' : 'text-gray-800'
                }`}
              >
                <span className="truncate">{c.label}</span>
                <span className={`ml-3 shrink-0 text-xs ${isCurrent ? 'text-primary-600' : 'text-gray-400'}`}>
                  {c.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
