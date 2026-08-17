// client/src/pages/owner/spotmap/ItemPickerSheet.jsx
// Bottom-sheet picker for portion/size variants and add-on modifier groups.
// ui-ux-pro-max guidance:
//   • Dark scrim (bg-black/50) separates sheet from background content
//   • Sheet slides from bottom (mt-auto in fixed flex-col container)
//   • min 44px touch targets on all interactive elements
//   • Orange accent (#f97316) for POS fast-action style
//   • Required-group visual feedback (green "Required" badge when satisfied, red when not)
//   • Inline SVG icons only — no emoji
//   • Quantity stepper: minus/plus with clear visual contrast
//   • Live total updates as user picks options
//   • Add button disabled (grey/opacity) until required groups satisfied

import { useState, useMemo, useEffect } from 'react';
import { resolveZonePrice , resolveModifierPriceAdjust } from '../../../utils/zonePrice.js';
import { modifierGroupsForVariant } from '../../../utils/variantModifiers.js';
import { isChannelItem, channelVariant } from '../../../utils/channelPrice.js';

/* ── inline SVG helpers ──────────────────────────────────────────────────── */
function XIcon({ className = 'w-5 h-5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function MinusIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function PlusIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

/* ── helpers ─────────────────────────────────────────────────────────────── */
const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

/** Collision-safe local ID for picker lines (not stored server-side). */
function newLineId() {
  return `L${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/* ── component ───────────────────────────────────────────────────────────── */
/**
 * Props
 *   item            MenuItem (full model object)
 *   effectivePrice  number — pre-computed zone/offer/base price to use as
 *                   starting price when NOT showing the variant picker
 *   channel         'dinein' | 'takeaway' — the order's mode; picks the channel
 *                   price automatically and keeps it out of the picker
 *   zoneVariant     { key, label } | null — auto-selected zone variant when
 *                   variantType === 'zone' (passed from OrderScreen)
 *   onAdd(line)     called with the completed cart line
 *   onClose()       dismiss the sheet
 *
 * Cart line returned:
 *   { lineId, menuItemId, name, price (variant price, NOT modifier-inclusive),
 *     quantity, variantKey?, variantLabel?,
 *     selectedModifiers?: [{ modifierGroupId, optionId, label, priceAdjust }],
 *     modifierTotal?: number }
 *
 * Server contract obeyed:
 *   • price = chosen priceVariants[].price (or effectivePrice for non-picker items)
 *   • selectedModifiers shape: [{ modifierGroupId, optionId }] sent to server
 *   • server adds modifierTotal itself; we never send a modifier-inclusive price
 */
export default function ItemPickerSheet({ item, effectivePrice, zoneVariant, channel, onAdd, onClose, spotZone, globalZoneCfg, upsellItems = [] }) {
  const priceVariants = Array.isArray(item?.priceVariants) ? item.priceVariants : [];

  // Dine-in / takeaway prices resolve from the ORDER's own mode, exactly like zone
  // variants resolve from the spot — see utils/channelPrice.js. The callers already
  // skip this sheet for a channel-only item, but 34 of Kill your cravings' 40 items
  // ALSO carry a modifier group, so the sheet opened for the add-on and then rendered
  // "Dine-in / Takeaway" as size pills next to it. Staff picked a channel per line and
  // the mode toggle above did nothing.
  const autoChannelVariant = isChannelItem(item) ? channelVariant(item, channel) : null;

  // Zone detection mirrors OrderScreen.isZoneMenuItem: covers both explicit
  // variantType:'zone' and legacy items whose keys are ac/non_ac.
  // Zone variants are auto-picked by the spot; the picker must NOT show them as
  // selectable size pills — only modifier groups should be shown.
  const isZoneItem =
    item?.variantType === 'zone' ||
    (priceVariants.length > 0 && priceVariants.some((v) => v?.key === 'ac' || v?.key === 'non_ac'));

  // Only real size/portion choices are pickable — never zone, never channel.
  const showVariantPicker = priceVariants.length > 1 && !isZoneItem && !autoChannelVariant;

  /* ── selected variant ────────────────────────────────────────────────── */
  const [selectedVariant, setSelectedVariant] = useState(
    showVariantPicker ? priceVariants[0] : null
  );

  /* ── modifier selections: { [groupId]: string[] } ────────────────────── */
  const [selectedModsByGroup, setSelectedModsByGroup] = useState({});

  /* ── quantity ─────────────────────────────────────────────────────────── */
  const [qty, setQty] = useState(1);

  /* ── zone-resolved price for a single variant row ───────────────────── */
  // For new-model items (item.zonePricingMode defined): uses resolveZonePrice.
  // For legacy items (no zonePricingMode): falls back to v.price.
  const priceOfVariant = (v) => {
    if (item?.zonePricingMode !== undefined) {
      return resolveZonePrice(v, { zone: spotZone, mode: item.zonePricingMode, globalZoneCfg });
    }
    return Number(v?.price) || 0;
  };

  /* ── resolved line base price ─────────────────────────────────────────── */
  const linePrice = useMemo(() => {
    if (showVariantPicker && selectedVariant) return priceOfVariant(selectedVariant);
    return Number(effectivePrice) || 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showVariantPicker, selectedVariant, effectivePrice, spotZone, item?.zonePricingMode, globalZoneCfg]);

  // The variant key/label to attach to the cart line
  const resolvedVariantKey = showVariantPicker
    ? selectedVariant?.key
    : (autoChannelVariant?.key ?? zoneVariant?.key);
  const resolvedVariantLabel = showVariantPicker
    ? selectedVariant?.label
    : (autoChannelVariant?.label ?? zoneVariant?.label);

  /* ── modifier groups, narrowed to the chosen size (#11) ───────────────── */
  // A Large cup offers only Large flavours. Options with no variantKeys are
  // size-agnostic and always shown, so existing menus are unaffected.
  const modifierGroups = useMemo(
    () => modifierGroupsForVariant(item, resolvedVariantKey),
    [item, resolvedVariantKey]
  );

  // Switching size must drop a flavour that does not exist in the new one.
  // Left selected it would be invisible on screen yet still punched — and the
  // server now refuses it, so the counter would see a baffling error.
  useEffect(() => {
    setSelectedModsByGroup((prev) => {
      let changed = false;
      const next = {};
      for (const grp of modifierGroups) {
        const valid = new Set((grp.options || []).map((o) => o.id));
        const kept = (prev[grp.id] || []).filter((id) => valid.has(id));
        if (kept.length !== (prev[grp.id] || []).length) changed = true;
        if (kept.length) next[grp.id] = kept;
      }
      // A group dropped entirely for this size also loses its selections.
      if (Object.keys(prev).length !== Object.keys(next).length) changed = true;
      return changed ? next : prev;
    });
  }, [modifierGroups]);

  /* ── modifier list + total ─────────────────────────────────────────────── */
  const { selectedModifiers, modifierTotal } = useMemo(() => {
    const mods = [];
    for (const grp of modifierGroups) {
      if (!grp || grp.id == null) continue;
      const chosen = selectedModsByGroup[grp.id] || [];
      for (const optId of chosen) {
        const opt = (grp.options || []).find((o) => o?.id === optId);
        if (opt) {
          mods.push({
            modifierGroupId: grp.id,
            optionId: opt.id,
            label: opt.label || '',
            // Zone-aware add-on price (AC vs non-AC) — mirrors the server's resolution.
            priceAdjust: resolveModifierPriceAdjust(opt, item, spotZone, globalZoneCfg),
          });
        }
      }
    }
    return {
      selectedModifiers: mods,
      modifierTotal: mods.reduce((s, m) => s + m.priceAdjust, 0),
    };
  }, [modifierGroups, selectedModsByGroup, item, spotZone, globalZoneCfg]);

  const unitTotal = linePrice + modifierTotal;
  const grandTotal = unitTotal * qty;

  /* ── validation: required groups must have ≥ min selection ──────────────── */
  const requiredUnsatisfied = modifierGroups.some((grp) => {
    if (!grp?.required) return false;
    const minNeeded = Math.max(1, Number(grp?.min) || 1);
    return (selectedModsByGroup[grp.id]?.length || 0) < minNeeded;
  });

  /* ── modifier toggle ──────────────────────────────────────────────────── */
  function toggleOption(groupId, optionId, max) {
    setSelectedModsByGroup((prev) => {
      const current = prev[groupId] || [];
      const isSelected = current.includes(optionId);
      let next;
      if (Number(max) <= 1) {
        // single-select: toggle off if same, else replace
        next = isSelected ? [] : [optionId];
      } else {
        if (isSelected) {
          next = current.filter((id) => id !== optionId);
        } else if (current.length < Number(max)) {
          next = [...current, optionId];
        } else {
          // at max; replace oldest
          next = [...current.slice(1), optionId];
        }
      }
      return { ...prev, [groupId]: next };
    });
  }

  /* ── upsell picks (owner-curated 'goes well with' — separate lines) ────── */
  const [upsellPicks, setUpsellPicks] = useState([]);
  const toggleUpsell = (u) =>
    setUpsellPicks((prev) => (prev.some((x) => String(x._id) === String(u._id))
      ? prev.filter((x) => String(x._id) !== String(u._id))
      : [...prev, u]));

  /* ── build + emit cart line ──────────────────────────────────────────── */
  function handleAdd() {
    if (requiredUnsatisfied) return;
    const line = {
      lineId: newLineId(),
      menuItemId: item._id,
      name: item.name,
      price: linePrice, // variant price ONLY — server computes modifier total
      quantity: qty,
      ...(resolvedVariantKey
        ? { variantKey: resolvedVariantKey, variantLabel: resolvedVariantLabel }
        : {}),
      ...(selectedModifiers.length
        ? { selectedModifiers, modifierTotal }
        : {}),
    };
    onAdd(line, upsellPicks);
  }

  /* ── render ──────────────────────────────────────────────────────────── */
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/50"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={item?.name ?? 'Add item'}
    >
      <div
        className="mt-auto flex max-h-[88dvh] flex-col rounded-t-2xl max-sm:rounded-t-[28px] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Grab handle — mobile only */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0"><span className="h-1.5 w-10 rounded-full bg-gray-200" aria-hidden="true" /></div>
        {/* ── Header ── */}
        <div className="flex items-center justify-between px-4 pt-4 max-sm:pt-1.5 pb-3 border-b border-slate-100 shrink-0">
          <div className="min-w-0 flex-1 pr-2">
            <div className="text-[17px] font-black text-slate-900 leading-tight">
              {item?.name}
            </div>
            {!showVariantPicker && (
              <div className="text-[13px] text-slate-500 mt-0.5">{rupee(effectivePrice)}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-2.5 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
            style={{ minWidth: 44, minHeight: 44 }}
          >
            <XIcon />
          </button>
        </div>

        {/* ── Scrollable body ── */}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {/* Non-zone variant picker */}
          {showVariantPicker && (
            <div className="mb-5">
              <div className="text-[11px] font-black text-slate-400 uppercase tracking-widest mb-2.5">
                Choose size
              </div>
              <div className="flex flex-wrap gap-2">
                {priceVariants.map((v) => {
                  const isSelected = selectedVariant?.key === v.key;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => setSelectedVariant(v)}
                      className={`rounded-xl border-2 px-4 py-2.5 text-[14px] font-black transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 ${
                        isSelected
                          ? 'border-orange-500 bg-orange-50 text-orange-700 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-orange-300 hover:bg-orange-50/50'
                      }`}
                      style={{ minHeight: 50 }}
                      aria-pressed={isSelected}
                    >
                      {v.label}
                      <span className={`ml-2 text-[13px] font-semibold tabular-nums ${isSelected ? 'text-orange-500' : 'text-slate-400'}`}>
                        {rupee(priceOfVariant(v))}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Modifier groups */}
          {modifierGroups.map((grp, gidx) => {
            const grpId = grp?.id ?? `g${gidx}`;
            const opts = Array.isArray(grp?.options) ? grp.options : [];
            const chosenIds = selectedModsByGroup[grpId] || [];
            const max = Number(grp?.max) || 1;
            const isRequired = grp?.required === true;
            const minNeeded = Math.max(1, Number(grp?.min) || 1);
            const isSatisfied = !isRequired || chosenIds.length >= minNeeded;
            return (
              <div key={grpId} className="mb-5">
                <div className="flex items-center gap-2 mb-2.5">
                  <div className="text-[11px] font-black text-slate-400 uppercase tracking-widest">
                    {grp?.name ?? 'Option'}
                  </div>
                  {isRequired && (
                    <span
                      className={`text-[10px] font-black rounded px-1.5 py-0.5 ${
                        isSatisfied
                          ? 'bg-green-100 text-green-700'
                          : 'bg-red-100 text-red-600'
                      }`}
                    >
                      Required
                    </span>
                  )}
                  {max > 1 && (
                    <span className="ml-auto text-[10px] text-slate-400 font-semibold">
                      Pick up to {max}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {opts.map((opt, oidx) => {
                    if (!opt) return null;
                    const optId = opt?.id ?? `o${oidx}`;
                    const isSelected = chosenIds.includes(optId);
                    const adjPrice = resolveModifierPriceAdjust(opt, item, spotZone, globalZoneCfg);
                    return (
                      <button
                        key={optId}
                        type="button"
                        onClick={() => toggleOption(grpId, optId, max)}
                        className={`rounded-xl border-2 px-4 py-2 text-[13px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60 ${
                          isSelected
                            ? 'border-orange-500 bg-orange-50 text-orange-700 shadow-sm'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-orange-300 hover:bg-orange-50/50'
                        }`}
                        style={{ minHeight: 46 }}
                        aria-pressed={isSelected}
                      >
                        {opt?.label ?? 'Option'}
                        {adjPrice > 0 && (
                          <span className={`ml-1.5 text-[12px] font-semibold tabular-nums ${isSelected ? 'text-orange-500' : 'text-slate-400'}`}>
                            +{rupee(adjPrice)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Goes well with — owner-curated upsell items. Each pick becomes its
              own order line (never multiplies with this item's quantity). */}
          {upsellItems.length > 0 && (
            <div className="mb-5">
              <div className="text-[11px] font-black text-slate-400 uppercase tracking-widest mb-2.5">
                Goes well with
              </div>
              <div className="flex flex-wrap gap-2">
                {upsellItems.map((u) => {
                  const isSelected = upsellPicks.some((x) => String(x._id) === String(u._id));
                  return (
                    <button
                      key={u._id}
                      type="button"
                      onClick={() => toggleUpsell(u)}
                      className={`rounded-xl border-2 px-4 py-2 text-[13px] font-bold transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60 ${
                        isSelected
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700 shadow-sm'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/50'
                      }`}
                      style={{ minHeight: 46 }}
                      aria-pressed={isSelected}
                    >
                      {u.name}
                      <span className={`ml-1.5 text-[12px] font-semibold tabular-nums ${isSelected ? 'text-emerald-500' : 'text-slate-400'}`}>
                        +{rupee(u.price)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* ── Footer: quantity stepper + total + Add ── */}
        <div className="border-t border-slate-100 px-4 pt-3 pb-5 max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))] shrink-0">
          {/* Qty stepper row */}
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className="w-11 h-11 rounded-xl bg-slate-100 flex items-center justify-center text-slate-700 hover:bg-slate-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60"
              >
                <MinusIcon />
              </button>
              <span className="text-[18px] font-black text-slate-900 w-7 text-center select-none">
                {qty}
              </span>
              <button
                type="button"
                onClick={() => setQty((q) => q + 1)}
                aria-label="Increase quantity"
                className="w-11 h-11 rounded-xl bg-orange-500 text-white flex items-center justify-center hover:bg-orange-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60"
              >
                <PlusIcon />
              </button>
            </div>
            <div className="text-right">
              {qty > 1 && (
                <div className="text-[11px] text-slate-400 font-medium">
                  {rupee(unitTotal)} × {qty}
                </div>
              )}
              <div className="text-[20px] font-black tabular-nums text-slate-900 leading-none">
                {rupee(grandTotal)}
              </div>
            </div>
          </div>

          {/* Add button */}
          <button
            type="button"
            onClick={handleAdd}
            disabled={requiredUnsatisfied}
            aria-label={requiredUnsatisfied ? 'Select required options to add' : `Add ${item?.name ?? 'item'}`}
            className="w-full bg-orange-500 max-sm:bg-gradient-to-b max-sm:from-blue-600 max-sm:to-blue-700 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl max-sm:rounded-2xl py-4 text-[15px] font-black flex items-center justify-center gap-2 hover:bg-orange-600 max-sm:shadow-[0_12px_26px_-10px_rgba(37,99,235,0.6)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500/60"
            style={{ minHeight: 52 }}
          >
            {requiredUnsatisfied ? 'Select required options' : `Add — ${rupee(grandTotal)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
