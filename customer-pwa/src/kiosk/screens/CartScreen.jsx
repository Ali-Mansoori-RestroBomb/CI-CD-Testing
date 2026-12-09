/**
 * CartScreen — review + adjust the kiosk cart before checkout.
 *
 * Lists each cart line with a qty stepper (`onQty(lineId, ±1)`), a per-line
 * note (`onLineNote(lineId, text)` → stored on `line.instructions`), and a
 * remove control. Below the list: an order-wide note (`orderNote` /
 * `onOrderNote`) and an optional tip (`tip` / `onTip`, preset chips + a ±₹10
 * stepper). A sticky footer keeps the running Subtotal / Tip / Total and the
 * Checkout button always in view (no scrolling to the bottom on a tall kiosk).
 */
import { useState } from 'react';
import KioskHeader from './KioskHeader.jsx';
import KioskDoodles from './KioskDoodles.jsx';
import UpsellStrip from './UpsellStrip.jsx';
import { redeemPreview } from '../kioskMode.js';
import { kioskBillTotals } from '../kioskTotals.js';

const TIP_PRESETS = [20, 50, 80];

function StarIcon() {
  return (
    <svg className="h-5 w-5 shrink-0" fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 2.5l2.9 6.06 6.6.78-4.9 4.5 1.32 6.56L12 17.9 6.08 20.9 7.4 14.34 2.5 9.84l6.6-.78L12 2.5z" />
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

function RemoveIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M4 7h16M9 7V4a1 1 0 011-1h4a1 1 0 011 1v3" />
    </svg>
  );
}

function NoteIcon() {
  return (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 4H7a2 2 0 00-2 2v12a2 2 0 002 2h12a2 2 0 002-2v-4M18.5 2.5a2.1 2.1 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
    </svg>
  );
}

function AddMoreIcon() {
  return (
    <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v14M5 12h14" />
    </svg>
  );
}

function lineSubLabel(line) {
  const parts = [];
  if (line.variantLabel) parts.push(line.variantLabel);
  (line.addOns || []).forEach((addOn) => parts.push(`+${addOn.label}`));
  return parts.join(' · ');
}

export default function CartScreen({
  restaurant,
  cart,
  onQty,
  onRemove,
  onAddMore,
  onCheckout,
  onBack,
  onLineNote,
  orderNote = '',
  onOrderNote,
  tip = 0,
  onTip,
  upsellSuggestions = [],
  onAddUpsell,
  loyalty = null,
  redeemOn = false,
  onToggleRedeem,
  onIdentify,
  gstRatePercent = 0,
  charges = [],
}) {
  const items = cart?.items || [];
  const subtotal = cart?.total ?? 0;
  // Server is the source of truth; this mirrors previewRedeem to drive the UI.
  const redeem = loyalty ? redeemPreview(loyalty.points, subtotal, loyalty.perPoint, loyalty.min) : { points: 0, amount: 0 };
  const redeemAmount = redeemOn ? redeem.amount : 0;
  const { rate, cgstAmount: cgst, roundOff, grandTotal } = kioskBillTotals({
    subtotal, redeemAmount, tip, gstRatePercent, charges,
  });
  const [openNotes, setOpenNotes] = useState(() => new Set());

  const toggleNote = (lineId) =>
    setOpenNotes((prev) => {
      const next = new Set(prev);
      next.has(lineId) ? next.delete(lineId) : next.add(lineId);
      return next;
    });

  return (
    <div data-testid="kiosk-cart-screen" className="flex h-screen w-full flex-col bg-stone-50">
      <KioskHeader restaurant={restaurant} onBack={onBack} cartCount={cart?.count || 0} />

      <div className="relative flex min-h-0 flex-1 flex-col">
        <KioskDoodles />

        <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
          <p className="mb-4 text-2xl font-extrabold tracking-tight text-stone-900">Your cart</p>

          {items.length === 0 ? (
            <p className="text-base text-stone-500" data-testid="kiosk-cart-empty">Your cart is empty.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {items.map((line) => {
                const subLabel = lineSubLabel(line);
                const noteOpen = openNotes.has(line.lineId) || Boolean(line.instructions);
                return (
                  <div key={line.lineId} data-testid={`kiosk-cart-line-${line.lineId}`} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-bold text-stone-900">{line.name}</p>
                        {subLabel && <p className="truncate text-sm text-stone-500">{subLabel}</p>}
                      </div>
                      <div className="flex shrink-0 items-center gap-3">
                        <button type="button" data-testid={`kiosk-cart-qty-dec-${line.lineId}`} aria-label={`Decrease quantity of ${line.name}`} onClick={() => onQty(line.lineId, -1)} className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-primary-600 text-primary-600 active:scale-95">
                          <MinusIcon />
                        </button>
                        <span data-testid={`kiosk-cart-qty-value-${line.lineId}`} className="w-6 text-center text-base font-extrabold tabular-nums text-stone-900">{line.qty}</span>
                        <button type="button" data-testid={`kiosk-cart-qty-inc-${line.lineId}`} aria-label={`Increase quantity of ${line.name}`} onClick={() => onQty(line.lineId, 1)} className="flex h-11 w-11 items-center justify-center rounded-full border-2 border-primary-600 text-primary-600 active:scale-95">
                          <PlusIcon />
                        </button>
                        <span className="w-16 text-right text-base font-bold tabular-nums text-stone-900">₹{line.price * line.qty}</span>
                        <button type="button" data-testid={`kiosk-cart-remove-${line.lineId}`} aria-label={`Remove ${line.name}`} onClick={() => onRemove(line.lineId)} className="flex h-11 w-11 items-center justify-center rounded-full text-stone-400 active:bg-stone-100">
                          <RemoveIcon />
                        </button>
                      </div>
                    </div>

                    {noteOpen ? (
                      <input
                        type="text"
                        data-testid={`kiosk-cart-note-${line.lineId}`}
                        value={line.instructions || ''}
                        onChange={(e) => onLineNote?.(line.lineId, e.target.value)}
                        placeholder="Note for this dish (e.g. less spicy, no onion)"
                        className="mt-3 w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                      />
                    ) : (
                      <button type="button" onClick={() => toggleNote(line.lineId)} className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-primary-700 active:scale-95">
                        <NoteIcon /> Add a note
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <button type="button" data-testid="kiosk-cart-add-more" onClick={onAddMore} className="mt-4 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed border-stone-300 py-3 text-base font-bold text-primary-700 active:scale-95">
            <AddMoreIcon />
            Add more items
          </button>

          {items.length > 0 && (
            <>
              {/* Order-wide note */}
              <div className="mt-6">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-400">Note for your order</p>
                <textarea
                  data-testid="kiosk-order-note"
                  value={orderNote}
                  onChange={(e) => onOrderNote?.(e.target.value)}
                  rows={2}
                  placeholder="Anything for the kitchen? Allergies, timing, extra napkins…"
                  className="w-full resize-none rounded-xl border border-stone-200 bg-white px-3 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                />
              </div>

              {/* Tip */}
              <div className="mt-6">
                <p className="mb-1 text-xs font-bold uppercase tracking-wide text-stone-400">Add a tip</p>
                <p className="mb-2.5 text-sm text-stone-500">100% goes to the team that made your food.</p>
                <div className="flex flex-wrap items-center gap-2">
                  {TIP_PRESETS.map((amt) => {
                    const active = tip === amt;
                    return (
                      <button
                        key={amt}
                        type="button"
                        data-testid={`kiosk-tip-${amt}`}
                        onClick={() => onTip?.(active ? 0 : amt)}
                        className={`min-h-[44px] rounded-full border-2 px-5 text-[15px] font-bold tabular-nums transition-colors active:scale-95 ${active ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-stone-200 text-stone-700'}`}
                      >
                        ₹{amt}
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-2 rounded-full border-2 border-stone-200 px-2 py-1">
                    <button type="button" data-testid="kiosk-tip-dec" aria-label="Decrease tip" onClick={() => onTip?.(Math.max(0, (tip || 0) - 10))} className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 active:scale-90">
                      <MinusIcon />
                    </button>
                    <span className="w-12 text-center text-[15px] font-bold tabular-nums text-stone-900">₹{tip || 0}</span>
                    <button type="button" data-testid="kiosk-tip-inc" aria-label="Increase tip" onClick={() => onTip?.((tip || 0) + 10)} className="flex h-9 w-9 items-center justify-center rounded-full text-stone-600 active:scale-90">
                      <PlusIcon />
                    </button>
                  </div>
                  {tip > 0 && (
                    <button type="button" data-testid="kiosk-tip-clear" onClick={() => onTip?.(0)} className="min-h-[44px] px-3 text-sm font-semibold text-stone-500 active:scale-95">
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Cart upsell — sits just above the totals, visible near checkout. */}
        <UpsellStrip suggestions={upsellSuggestions} onAdd={onAddUpsell} />

        {/* Sticky footer: loyalty + totals + checkout (always reachable) */}
        <div className="relative z-10 shrink-0 border-t border-stone-200 bg-white/95 px-4 py-4 backdrop-blur sm:px-6">
          {/* Loyalty: one-tap "use max" redeem for a recognized customer, or a
              prompt to add their number so points can be earned/redeemed. */}
          {items.length > 0 && loyalty && redeem.amount > 0 && (
            <button
              type="button"
              data-testid="kiosk-cart-redeem"
              aria-pressed={redeemOn}
              onClick={() => onToggleRedeem?.(!redeemOn)}
              className={`mb-3 flex w-full items-center justify-between gap-3 rounded-2xl border-2 px-4 py-3 text-left transition-colors active:scale-[0.99] ${redeemOn ? 'border-amber-500 bg-amber-50' : 'border-stone-200 bg-white'}`}
            >
              <span className="flex items-center gap-2.5">
                <span className={redeemOn ? 'text-amber-500' : 'text-stone-400'}><StarIcon /></span>
                <span className="flex flex-col">
                  <span className="text-sm font-bold text-stone-900">{loyalty.points} pts available</span>
                  <span className="text-xs text-stone-500">{redeemOn ? `Saving ₹${redeem.amount}` : `Tap to save ₹${redeem.amount}`}</span>
                </span>
              </span>
              <span className={`flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors ${redeemOn ? 'bg-amber-500' : 'bg-stone-300'}`}>
                <span className={`h-6 w-6 rounded-full bg-white shadow transition-transform ${redeemOn ? 'translate-x-5' : 'translate-x-0'}`} />
              </span>
            </button>
          )}
          {items.length > 0 && !loyalty && (
            <button
              type="button"
              data-testid="kiosk-cart-identify"
              onClick={onIdentify}
              className="mb-3 flex w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-amber-300 px-4 py-2.5 text-sm font-bold text-amber-700 active:scale-[0.99]"
            >
              <StarIcon /> Have points? Add your number
            </button>
          )}
          <div className="mb-3 space-y-1">
            <div className="flex items-center justify-between text-sm text-stone-500">
              <span>Subtotal</span>
              <span className="tabular-nums">₹{subtotal}</span>
            </div>
            {redeemOn && redeemAmount > 0 && (
              <div data-testid="kiosk-cart-redeem-line" className="flex items-center justify-between text-sm font-semibold text-amber-700">
                <span>Loyalty ({redeem.points} pts)</span>
                <span className="tabular-nums">−₹{redeemAmount}</span>
              </div>
            )}
            {charges.map((c) => (
              <div key={c.name} data-testid={`kiosk-cart-charge-${c.name}`} className="flex items-center justify-between text-sm text-stone-500">
                <span>{c.name}</span>
                <span className="tabular-nums">₹{Number(c.amount).toFixed(2)}</span>
              </div>
            ))}
            {rate > 0 && (
              <>
                <div className="flex items-center justify-between text-sm text-stone-500">
                  <span>CGST @ {(rate / 2).toFixed(1)}%</span>
                  <span className="tabular-nums">₹{cgst.toFixed(2)}</span>
                </div>
                <div className="flex items-center justify-between text-sm text-stone-500">
                  <span>SGST @ {(rate / 2).toFixed(1)}%</span>
                  <span className="tabular-nums">₹{cgst.toFixed(2)}</span>
                </div>
                {roundOff !== 0 && (
                  <div className="flex items-center justify-between text-sm text-stone-500">
                    <span>Round off</span>
                    <span className="tabular-nums">{roundOff > 0 ? '+' : ''}{roundOff.toFixed(2)}</span>
                  </div>
                )}
              </>
            )}
            {tip > 0 && (
              <div className="flex items-center justify-between text-sm text-stone-500">
                <span>Tip</span>
                <span className="tabular-nums">₹{tip}</span>
              </div>
            )}
            <div className="flex items-center justify-between pt-1">
              <span className="text-lg font-bold text-stone-900">Total</span>
              <span data-testid="kiosk-cart-total" className="text-2xl font-extrabold tabular-nums text-stone-900">₹{grandTotal}</span>
            </div>
          </div>

          <button
            type="button"
            data-testid="kiosk-cart-checkout"
            disabled={items.length === 0}
            onClick={onCheckout}
            className="min-h-[56px] w-full rounded-2xl bg-primary-600 text-lg font-extrabold text-white shadow-widget transition-transform active:scale-95 disabled:opacity-40"
          >
            Checkout
          </button>
        </div>
      </div>
    </div>
  );
}
