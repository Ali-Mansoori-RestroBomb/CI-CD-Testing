import { useState, useMemo, useEffect, useRef } from 'react';
import { SPICE_LABELS } from '../../constants/menu.js';
import { trackUpsell } from '../../api.js';

export default function ItemDetailSheet({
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
}) {
  const [selectedModsByGroup, setSelectedModsByGroup] = useState({});
  const sizeNudgeTrackedRef = useRef(false);
  if (!item) return null;
  const itemId = item._id?.toString?.() ?? item._id;
  const modifierGroups = item.modifierGroups || [];
  const selectedModifiers = useMemo(() => {
    const out = [];
    modifierGroups.forEach((grp) => {
      const chosen = selectedModsByGroup[grp.id];
      if (chosen && grp.options) {
        const opt = grp.options.find((o) => o.id === chosen);
        if (opt) out.push({ modifierGroupId: grp.id, optionId: opt.id, label: opt.label, priceAdjust: Number(opt.priceAdjust) || 0 });
      }
    });
    return out;
  }, [modifierGroups, selectedModsByGroup]);
  const modifierTotal = selectedModifiers.reduce((s, m) => s + m.priceAdjust, 0);
  const totalPrice = (effectivePrice + modifierTotal) * quantity;

  const aggressiveness = upsellConfig?.aggressiveness ?? 'moderate';
  const showSizeNudge = (aggressiveness === 'moderate' || aggressiveness === 'active') &&
    item.priceVariants?.length > 1 && showVariantSelector;

  const sizeNudgeInfo = useMemo(() => {
    if (!showSizeNudge) return null;
    const variants = item.priceVariants;
    const currentKey = selectedVariant?.key ?? variants[0].key;
    const currentIdx = variants.findIndex((v) => v.key === currentKey);
    if (currentIdx < 0 || currentIdx >= variants.length - 1) return null;
    const next = variants[currentIdx + 1];
    const current = variants[currentIdx];
    const diff = next.price - current.price;
    if (diff <= 0) return null;
    return { diff, nextVariant: next };
  }, [showSizeNudge, item.priceVariants, selectedVariant]);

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
    onVariantSelect(itemId, { key: v.key, label: v.label, price: v.price });
    if (restaurantId) {
      trackUpsell(restaurantId, {
        type: 'accepted', source: 'size_nudge',
        triggerItemId: itemId, suggestedItemId: null,
      }).catch(() => {});
    }
  };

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
            <h3 className="text-lg font-semibold text-gray-900">{item.name}</h3>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-gray-500 hover:bg-gray-100"
              aria-label="Close"
            >
              ×
            </button>
          </div>
          {item.imageUrl && (
            <img
              src={item.imageUrl}
              alt=""
              className="mb-4 w-full rounded-xl object-cover"
              style={{ maxHeight: '220px' }}
            />
          )}
          <div className="mb-2 flex flex-wrap gap-1.5">
            {item.isVeg !== false && (
              <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Veg</span>
            )}
            {item.spiceLevel && item.spiceLevel !== 'none' && SPICE_LABELS[item.spiceLevel] && (
              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">
                {SPICE_LABELS[item.spiceLevel]}
              </span>
            )}
            {isSuggested && (
              <span className="rounded bg-primary-100 px-1.5 py-0.5 text-xs text-primary-800">
                Highly reordered
              </span>
            )}
          </div>
          {item.description && (
            <p className="mb-3 text-sm text-gray-600">{item.description}</p>
          )}
          {item.priceVariants?.length > 0 && showVariantSelector ? (
            <div className="mb-3">
              <p className="text-xs font-medium text-gray-600">Choose option</p>
              <div className="mt-1 flex flex-wrap gap-2">
                {item.priceVariants.map((v) => {
                  const isSelected = (selectedVariant?.key ?? item.priceVariants[0].key) === v.key;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => onVariantSelect(itemId, { key: v.key, label: v.label, price: v.price })}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                        isSelected
                          ? 'border-primary-600 bg-primary-50 text-primary-700'
                          : 'border-gray-300 bg-white text-gray-700'
                      }`}
                    >
                      {v.label} — ₹{v.price}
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
                  Only ₹{sizeNudgeInfo.diff} more for {sizeNudgeInfo.nextVariant.label}
                </button>
              )}
            </div>
          ) : (
            <p className="mb-3 font-medium text-gray-900">₹{effectivePrice}</p>
          )}
          {modifierGroups.length > 0 && (
            <div className="mb-3 space-y-2">
              {modifierGroups.map((grp) => (
                <div key={grp.id}>
                  <p className="text-xs font-medium text-gray-600">
                    {grp.name}
                    {grp.required ? ' *' : ''}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {(grp.options || []).map((opt) => {
                      const isSelected = selectedModsByGroup[grp.id] === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setSelectedModsByGroup((p) => ({
                              ...p,
                              [grp.id]: grp.max <= 1 ? (isSelected ? undefined : opt.id) : opt.id,
                            }))
                          }
                          className={`rounded-lg border px-3 py-1.5 text-sm ${
                            isSelected ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-300 bg-white text-gray-700'
                          }`}
                        >
                          {opt.label}
                          {Number(opt.priceAdjust) > 0 ? ` +₹${opt.priceAdjust}` : ''}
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
            onChange={(e) => onInstructionChange(item._id, e.target.value)}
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
                effectivePrice + modifierTotal,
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
