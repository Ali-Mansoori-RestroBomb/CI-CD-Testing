// client/src/pages/kitchen/components/MadeItemsSection.jsx
//
// The "made" half of a cafe singles card. Ticking an item used to make the
// row vanish outright — no cursor, no toast, no undo, and a partial
// quantity (×2 Cappuccino, 1 made) re-rendered as ×1, indistinguishable
// from an order that only ever wanted one. This renders the already-made
// lines dimmed, below the outstanding work list, so the whole ticket's
// state stays visible: what's left, and what's already done.
//
// Rendered by BOTH the Make Next grid and the Queue Board "Making Now"
// column (same reasoning as BatchCard: one component, so the two copies
// don't drift).

export default function MadeItemsSection({ items }) {
  if (!items || items.length === 0) return null;
  return (
    <div className="mt-2 border-t border-dashed border-gray-200 pt-2" data-testid="made-items">
      <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Made</p>
      <ul className="space-y-1 text-sm text-gray-400">
        {items.map((item, j) => (
          <li key={j} className="flex items-center gap-1.5">
            <svg className="h-4 w-4 shrink-0 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span className="line-through">
              ×{item.quantity} {item.name}{item.variantLabel ? ` ${item.variantLabel}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
