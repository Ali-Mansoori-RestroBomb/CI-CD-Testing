import { Component, useState, useMemo, useEffect, useRef } from 'react';
import { modifierGroupsForVariant } from '../../utils/variantModifiers.js';
import { SPICE_LABELS } from '../../constants/menu.js';
import { DishInfoPanel } from './DishInfo.jsx';
import { trackUpsell } from '../../api.js';

/** Catches render errors in the detail sheet so RouteErrorBoundary does not take over the whole menu. */
export class ItemDetailErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/40"
          onClick={this.props.onClose}
          role="alertdialog"
          aria-modal="true"
          aria-label="Item details error"
        >
          <div
            className="mt-auto rounded-t-2xl bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-center text-sm font-medium text-gray-900">Unable to load item details</p>
            <p className="mt-1 text-center text-xs text-gray-500">Something went wrong. Try again or pick another item.</p>
            <button
              type="button"
              onClick={this.props.onClose}
              className="mt-4 w-full rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-800"
            >
              Close
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ItemDetailSheetInner({
  item,
  effectivePrice,
  quantity,
  instructionValue,
  selectedVariant,
  showVariantSelector,
  isSuggested,
  onQuantityChange,
  onInstructionChange,
  onVariantSelect,
  onAddToCart,
  onClose,
  restaurantId,
  upsellConfig,
  priceForVariant,
}) {
  // A size's price on THIS table (the AC price of that size at an AC table).
  // Without a resolver (old callers) the plain size price, as before.
  const sizePrice = (v) => (priceForVariant ? priceForVariant(v) : v?.price);
  const sizeOption = (v) => ({ key: v?.key, label: v?.label, price: sizePrice(v) });
  const [selectedModsByGroup, setSelectedModsByGroup] = useState({});
  const sizeNudgeTrackedRef = useRef(false);
  const itemId = item?._id?.toString?.() ?? item?._id;
  // Narrowed to the chosen size (#11): a Large cup offers only Large flavours.
  // Options with no variantKeys are size-agnostic, so existing menus are unchanged.
  const activeVariantKey = selectedVariant?.key ?? item?.priceVariants?.[0]?.key;
  const modifierGroups = useMemo(
    () => modifierGroupsForVariant(item, activeVariantKey),
    [item, activeVariantKey]
  );
  // Switching size drops a flavour that does not exist in the new one — left
  // selected it would be invisible on screen yet still sent with the order.
  useEffect(() => {
    setSelectedModsByGroup((prev) => {
      const next = {};
      for (const grp of modifierGroups) {
        const chosen = prev[grp.id];
        if (chosen != null && (grp.options || []).some((o) => o?.id === chosen)) next[grp.id] = chosen;
      }
      const same = Object.keys(next).length === Object.keys(prev).length
        && Object.keys(next).every((k) => next[k] === prev[k]);
      return same ? prev : next;
    });
  }, [modifierGroups]);

  const selectedModifiers = useMemo(() => {
    const out = [];
    modifierGroups.forEach((grp) => {
      if (!grp || grp?.id == null) return;
      const chosen = selectedModsByGroup[grp.id];
      const opts = Array.isArray(grp?.options) ? grp.options : [];
      if (chosen != null && opts.length > 0) {
        const opt = opts.find((o) => o?.id === chosen);
        if (opt) out.push({ modifierGroupId: grp.id, optionId: opt.id, label: opt?.label ?? '', priceAdjust: Number(opt?.priceAdjust) || 0 });
      }
    });
    return out;
  }, [modifierGroups, selectedModsByGroup]);
  const safeEffectivePrice = Number(effectivePrice) || 0;
  const modifierTotal = selectedModifiers.reduce((s, m) => s + m.priceAdjust, 0);
  const totalPrice = (safeEffectivePrice + modifierTotal) * quantity;

  const aggressiveness = upsellConfig?.aggressiveness ?? 'moderate';
  const variantsArray = Array.isArray(item?.priceVariants) ? item.priceVariants : [];
  // No upsellConfig = upsell is off for the customer app → no "go bigger" nudge.
  const showSizeNudge = !!upsellConfig && (aggressiveness === 'moderate' || aggressiveness === 'active') &&
    variantsArray.length > 1 && showVariantSelector;

  const sizeNudgeInfo = useMemo(() => {
    if (!showSizeNudge || variantsArray.length < 2) return null;
    const v0 = variantsArray[0];
    if (!v0 || v0.key == null) return null;
    const currentKey = selectedVariant?.key ?? v0.key;
    const currentIdx = variantsArray.findIndex((v) => v?.key === currentKey);
    if (currentIdx < 0 || currentIdx >= variantsArray.length - 1) return null;
    const next = variantsArray[currentIdx + 1];
    const current = variantsArray[currentIdx];
    if (!next || !current || sizePrice(next) == null || sizePrice(current) == null) return null;
    const diff = sizePrice(next) - sizePrice(current);
    if (diff <= 0) return null;
    return { diff, nextVariant: next };
  }, [showSizeNudge, variantsArray, selectedVariant, priceForVariant]);

  useEffect(() => {
    if (sizeNudgeInfo && restaurantId && !sizeNudgeTrackedRef.current) {
      sizeNudgeTrackedRef.current = true;
      trackUpsell(restaurantId, {
        type: 'shown', source: 'size_nudge',
        triggerItemId: itemId, suggestedItemId: null,
      }).catch(() => {});
    }
  }, [sizeNudgeInfo, restaurantId, itemId]);

  const handleSizeNudgeAccept = () => {
    if (!sizeNudgeInfo) return;
    const v = sizeNudgeInfo.nextVariant;
    onVariantSelect(itemId, sizeOption(v));
    if (restaurantId) {
      trackUpsell(restaurantId, {
        type: 'accepted', source: 'size_nudge',
        triggerItemId: itemId, suggestedItemId: null,
      }).catch(() => {});
    }
  };

  if (!item) return null;

  const displayName = item?.name ?? 'Item';
  const imageSrc = item?.imageUrl ?? item?.image;
  const description = item?.description;
  const spiceKey = item?.spiceLevel;
  const spiceLabel = spiceKey && spiceKey !== 'none' ? SPICE_LABELS?.[spiceKey] : null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/40"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Item details"
    >
      <div
        className="mt-auto flex max-h-[90vh] flex-col rounded-t-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-1 overflow-y-auto p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">{displayName}</h3>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-gray-500 hover:bg-gray-100"
              aria-label="Close"
            >
              ×
            </button>
          </div>
          {imageSrc && (
            <img
              src={imageSrc}
              alt=""
              className="mb-4 w-full rounded-xl object-cover"
              style={{ maxHeight: '220px' }}
            />
          )}
          <div className="mb-2 flex flex-wrap gap-1.5">
            {item?.isVeg !== false && (
              <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Veg</span>
            )}
            {spiceLabel && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
                {spiceLabel}
              </span>
            )}
            {isSuggested && (
              <span className="rounded bg-primary-100 px-1.5 py-0.5 text-xs text-primary-800">
                Highly reordered
              </span>
            )}
          </div>
          {description && (
            <p className="mb-3 text-sm text-gray-600">{description}</p>
          )}
          <DishInfoPanel item={item} />
          {variantsArray.length > 0 && showVariantSelector ? (
            <div className="mb-3">
              <p className="text-xs font-medium text-gray-600">Choose option</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {variantsArray.map((v, idx) => {
                  const isSelected = (selectedVariant?.key ?? variantsArray[0]?.key) === v?.key;
                  return (
                    <button
                      key={v?.key ?? v?.label ?? idx}
                      type="button"
                      onClick={() => onVariantSelect(itemId, sizeOption(v))}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                        isSelected
                          ? 'border-primary-600 bg-primary-50 text-primary-700'
                          : 'border-gray-300 bg-white text-gray-700'
                      }`}
                    >
                      {v?.label} — ₹{sizePrice(v)}
                    </button>
                  );
                })}
              </div>
              {sizeNudgeInfo && (
                <button
                  type="button"
                  onClick={handleSizeNudgeAccept}
                  className="mt-2 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-sm text-amber-800 transition-colors hover:bg-amber-100"
                >
                  <span className="text-base">✨</span>
                  Only ₹{sizeNudgeInfo.diff} more for {sizeNudgeInfo.nextVariant?.label}
                </button>
              )}
            </div>
          ) : (
            <p className="mb-3 font-medium text-gray-900">₹{safeEffectivePrice}</p>
          )}
          {modifierGroups.length > 0 && (
            <div className="mb-3 space-y-2">
              {modifierGroups.map((grp, gidx) => (
                <div key={grp?.id ?? grp?.name ?? gidx}>
                  <p className="text-xs font-medium text-gray-600">
                    {grp?.name ?? 'Option'}
                    {grp?.required ? ' *' : ''}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {(Array.isArray(grp?.options) ? grp.options : []).map((opt, oidx) => {
                      if (!opt) return null;
                      const optId = opt?.id ?? `opt-${oidx}`;
                      const isSelected = selectedModsByGroup[grp?.id] === optId;
                      return (
                        <button
                          key={optId}
                          type="button"
                          onClick={() =>
                            setSelectedModsByGroup((p) => ({
                              ...p,
                              [grp?.id]: (grp?.max ?? 1) <= 1 ? (isSelected ? undefined : optId) : optId,
                            }))
                          }
                          className={`rounded-lg border px-3 py-1.5 text-sm ${
                            isSelected ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-300 bg-white text-gray-700'
                          }`}
                        >
                          {opt?.label ?? 'Option'}
                          {Number(opt?.priceAdjust) > 0 ? ` +₹${opt.priceAdjust}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          <label className="mb-1 block text-xs font-medium text-gray-600">
            Special instructions (optional)
          </label>
          <input
            type="text"
            placeholder="Add instructions"
            value={instructionValue}
            onChange={(e) => onInstructionChange(itemId, e.target.value)}
            className="mb-4 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-gray-700">Quantity</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onQuantityChange(Math.max(1, quantity - 1))}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-300 text-lg font-medium text-gray-700"
                aria-label="Decrease"
              >
                −
              </button>
              <span className="w-8 text-center font-medium">{quantity}</span>
              <button
                type="button"
                onClick={() => onQuantityChange(quantity + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-600 text-lg font-medium text-white"
                aria-label="Increase"
              >
                +
              </button>
            </div>
          </div>
        </div>
        <div className="border-t border-gray-200 p-4">
          <button
            type="button"
            onClick={() =>
              onAddToCart(
                item,
                quantity,
                safeEffectivePrice + modifierTotal,
                selectedVariant?.key,
                selectedVariant?.label,
                selectedModifiers.length ? selectedModifiers : undefined
              )
            }
            className="w-full rounded-lg bg-primary-600 py-3 font-medium text-white"
          >
            Add item – ₹{totalPrice}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ItemDetailSheet(props) {
  return (
    <ItemDetailErrorBoundary onClose={props.onClose}>
      <ItemDetailSheetInner {...props} />
    </ItemDetailErrorBoundary>
  );
}
