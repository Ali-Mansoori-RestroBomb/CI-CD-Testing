/**
 * ItemSheet — slide-up customization sheet for a single menu item.
 *
 * SIZE: required single-select from `item.priceVariants`, pre-selected to the
 * first variant. ADD-ONS: flattened from `item.modifierGroups[].options`,
 * each showing its own `+priceAdjust`, but SELECTION follows each group's
 * schema (`required`/`min`/`max`, defaults false/0/1 — mirrors the dine-in
 * `ItemDetailSheet`): a group with `max <= 1` is single-select (picking a new
 * option replaces the prior one in that group); `max > 1` allows up to `max`
 * simultaneous picks (further picks beyond the cap are ignored). A `required`
 * (or `min >= 1`) group blocks the Add button until satisfied. Quantity
 * stepper (min 1). The Add button always shows the live line total —
 * (selected variant price, or item.price if there are no variants) + sum of
 * selected add-on adjustments, x qty — and calls
 * `onAdd({ variantKey, variantLabel, addOns, qty })` on tap, where `addOns`
 * is the flattened array of selected `{ id, label, priceAdjust }` option
 * objects across all groups. The parent is responsible for closing the sheet
 * after onAdd.
 */
import { useMemo, useState } from 'react';

function CloseIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

function MinusIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 12h14" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 5v14M5 12h14" />
    </svg>
  );
}

function pickDefaultVariant(variants) {
  if (!variants?.length) return null;
  return variants[0];
}

/**
 * Whether `group` (schema defaults: required=false, min=0, max=1) currently
 * has a valid selection — used to gate the Add button for required groups.
 */
function groupSatisfied(group, selectedIds) {
  const min = group.required ? Math.max(group.min ?? 1, 1) : group.min ?? 0;
  if (min <= 0) return true;
  const options = group.options || [];
  const selectedCount = options.filter((opt) => selectedIds.includes(opt.id)).length;
  return selectedCount >= min;
}

export default function ItemSheet({ item, onAdd, onClose }) {
  const variants = item?.priceVariants || [];
  const modifierGroups = item?.modifierGroups || [];
  const addOnOptions = useMemo(
    () => modifierGroups.flatMap((group) => group.options || []),
    [modifierGroups]
  );

  const [variantKey, setVariantKey] = useState(() => pickDefaultVariant(variants)?.key ?? null);
  const [selectedAddOnIds, setSelectedAddOnIds] = useState([]);
  const [qty, setQty] = useState(1);

  if (!item) return null;

  const selectedVariant = variants.find((v) => v.key === variantKey) || null;
  const basePrice = selectedVariant ? selectedVariant.price : item.price;
  const selectedAddOns = addOnOptions.filter((opt) => selectedAddOnIds.includes(opt.id));
  const addOnsTotal = selectedAddOns.reduce((sum, opt) => sum + (opt.priceAdjust || 0), 0);
  const lineTotal = (basePrice + addOnsTotal) * qty;

  // A group not yet satisfied (required, with too few selections) blocks Add.
  const unsatisfiedGroup = modifierGroups.find((group) => !groupSatisfied(group, selectedAddOnIds));

  const toggleAddOn = (group, id) => {
    const max = group.max ?? 1;
    const groupOptionIds = (group.options || []).map((opt) => opt.id);
    setSelectedAddOnIds((prev) => {
      const inGroup = prev.filter((existing) => groupOptionIds.includes(existing));
      const outsideGroup = prev.filter((existing) => !groupOptionIds.includes(existing));
      const isSelected = inGroup.includes(id);

      if (max <= 1) {
        // Single-select: picking a new option replaces whatever else was
        // chosen in this group (radio behavior).
        return [...outsideGroup, ...(isSelected ? [] : [id])];
      }

      if (isSelected) {
        return [...outsideGroup, ...inGroup.filter((existing) => existing !== id)];
      }
      if (inGroup.length >= max) {
        // Already at the cap — ignore further picks rather than bump one out.
        return prev;
      }
      return [...outsideGroup, ...inGroup, id];
    });
  };

  const handleAdd = () => {
    if (unsatisfiedGroup) return;
    onAdd({
      variantKey: selectedVariant?.key ?? null,
      variantLabel: selectedVariant?.label ?? null,
      addOns: selectedAddOns.map(({ id, label, priceAdjust }) => ({ id, label, priceAdjust })),
      qty,
    });
  };

  return (
    <div
      data-testid="kiosk-item-sheet"
      className="fixed inset-0 z-30 flex items-end bg-black/50"
      role="dialog"
      aria-modal="true"
    >
      <div className="flex h-[80vh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-widget">
        {/* Fixed top zone — everything the customer must reach lives here:
            title, quantity, total, and the Add button. Options scroll below. */}
        <div className="shrink-0 border-b border-stone-200 px-5 pt-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xl font-extrabold tracking-tight text-stone-900">{item.name}</p>
              {item.description && <p className="mt-0.5 line-clamp-1 text-sm text-stone-500">{item.description}</p>}
            </div>
            <button
              type="button"
              data-testid="kiosk-item-sheet-close"
              onClick={onClose}
              aria-label="Close"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-stone-400 transition-colors active:bg-stone-100"
            >
              <CloseIcon />
            </button>
          </div>

          {/* Action row: quantity + Add (with live total) */}
          <div className="mb-4 mt-4 flex items-center gap-3">
            <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-stone-200 px-2 py-1.5">
              <button
                type="button"
                data-testid="kiosk-qty-dec"
                aria-label="Decrease quantity"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="flex h-10 w-10 items-center justify-center rounded-full text-stone-700 active:scale-90 disabled:opacity-40"
                disabled={qty <= 1}
              >
                <MinusIcon />
              </button>
              <span data-testid="kiosk-qty-value" className="w-7 text-center text-lg font-extrabold tabular-nums text-stone-900">
                {qty}
              </span>
              <button
                type="button"
                data-testid="kiosk-qty-inc"
                aria-label="Increase quantity"
                onClick={() => setQty((q) => q + 1)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-stone-700 active:scale-90"
              >
                <PlusIcon />
              </button>
            </div>

            <button
              type="button"
              data-testid="kiosk-item-sheet-add"
              onClick={handleAdd}
              disabled={Boolean(unsatisfiedGroup)}
              className="flex min-h-[52px] flex-1 items-center justify-center gap-2 rounded-2xl bg-primary-600 px-4 text-lg font-extrabold text-white shadow-sm transition-opacity active:scale-95 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <span>{unsatisfiedGroup ? `Choose ${unsatisfiedGroup.name}` : 'Add'}</span>
              {!unsatisfiedGroup && <span className="tabular-nums">· ₹{lineTotal}</span>}
            </button>
          </div>

          {unsatisfiedGroup && (
            <p data-testid="kiosk-item-sheet-required-hint" className="pb-3 text-sm font-semibold text-red-600">
              Please choose {unsatisfiedGroup.name} to continue.
            </p>
          )}
        </div>

        {/* Scrollable options */}
        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
          {variants.length > 0 && (
            <div className="mb-5">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-400">Choose size · required</p>
              <div className="flex flex-col gap-2">
                {variants.map((variant) => {
                  const selected = variant.key === variantKey;
                  return (
                    <button
                      key={variant.key}
                      type="button"
                      data-testid={`kiosk-variant-${variant.key}`}
                      aria-pressed={selected}
                      onClick={() => setVariantKey(variant.key)}
                      className={`flex min-h-[56px] items-center justify-between rounded-2xl border-2 px-4 py-3 text-left text-base font-semibold transition-colors ${
                        selected ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-stone-200 text-stone-700'
                      }`}
                    >
                      <span>{variant.label}</span>
                      <span className="tabular-nums">₹{variant.price}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {modifierGroups.map((group) => {
            const max = group.max ?? 1;
            const groupLabel = group.required ? 'required' : max > 1 ? `optional · up to ${max}` : 'optional';
            return (
              <div key={group.id} className="mb-5">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-400">
                  {group.name} · {groupLabel}
                </p>
                <div className="flex flex-col gap-2">
                  {(group.options || []).map((option) => {
                    const selected = selectedAddOnIds.includes(option.id);
                    return (
                      <button
                        key={option.id}
                        type="button"
                        data-testid={`kiosk-addon-${option.id}`}
                        aria-pressed={selected}
                        onClick={() => toggleAddOn(group, option.id)}
                        className={`flex min-h-[56px] items-center justify-between rounded-2xl border-2 px-4 py-3 text-left text-base font-semibold transition-colors ${
                          selected ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-stone-200 text-stone-700'
                        }`}
                      >
                        <span>
                          {option.label} <span className="text-sm font-normal text-stone-500">+₹{option.priceAdjust}</span>
                        </span>
                        <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${selected ? 'bg-primary-600' : 'bg-stone-200'}`}>
                          <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${selected ? 'translate-x-5' : 'translate-x-0.5'}`} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
