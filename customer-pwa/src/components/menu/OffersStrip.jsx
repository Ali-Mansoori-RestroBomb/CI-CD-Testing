/**
 * OffersStrip — the deals rail at the top of the menu page (flags.offersOnMenu).
 *
 * Fed by `menu.menuOffers`, built server-side in menuOffers.service.js. Three
 * card kinds, one action each:
 *   combo → add every item in the set at once (the set is what unlocks the price)
 *   deal  → add the one dish whose price is overridden right now
 *   code  → apply the promo code and move to the cart
 *
 * Combos are applied automatically at checkout by resolveAutoCombos, so a combo
 * card never "applies" anything — it exists purely so the customer can find out
 * the combo is there and assemble it in one tap. Before this rail, the only
 * signal a combo existed was a banner in the cart that appeared after the
 * customer had already, by chance, added one of its dishes.
 */

function TagIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
      <circle cx="7" cy="7" r="1.5" />
    </svg>
  );
}

function PlusIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
      strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

const KIND_LABEL = { combo: 'Combo', deal: 'Deal', code: 'Promo' };

/**
 * What the cart will actually charge for this card's contents.
 *
 * For a combo we prefer getEffectivePrice — the same function that sets the cart
 * line price, so zone markup and happy-hour overrides are already in it, and the
 * advertised saving matches the bill. The server figure is the fallback for when
 * a dish isn't in the menu payload (slot-filtered, say) and we cannot price it.
 *
 * Deals are never recomputed: their whole point is old-price → new-price, and
 * getEffectivePrice already returns the NEW price, which would show ₹0 saved.
 */
function resolvePricing(offer, itemsById, getEffectivePrice) {
  if (offer.kind !== 'combo' || typeof getEffectivePrice !== 'function') {
    return { wasPrice: offer.wasPrice, savings: offer.savings };
  }
  const rows = (offer.items || []).map((line) => ({ line, item: itemsById.get(String(line.menuItemId)) }));
  if (rows.length === 0 || rows.some((r) => !r.item)) {
    return { wasPrice: offer.wasPrice, savings: offer.savings };
  }
  const wasPrice = rows.reduce((sum, { line, item }) => sum + getEffectivePrice(item) * (line.qty || 1), 0);
  return { wasPrice, savings: Math.max(0, wasPrice - (offer.price || 0)) };
}

function OfferCard({ offer, itemsById, getEffectivePrice, onAddOffer, onApplyCode }) {
  const isCode = offer.kind === 'code';
  const { wasPrice, savings } = resolvePricing(offer, itemsById, getEffectivePrice);
  const disabled = offer.available === false;

  const contents = (offer.items || [])
    .map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name))
    .join(' · ');

  return (
    <div
      data-testid="offer-card"
      className={`flex w-[15rem] shrink-0 flex-col rounded-2xl border bg-white p-3.5 shadow-sm ${
        disabled ? 'border-gray-200 opacity-60' : 'border-primary-200'
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary-700">
          <TagIcon />
          {KIND_LABEL[offer.kind] ?? 'Offer'}
        </span>
        {!isCode && savings > 0 && (
          <span className="shrink-0 text-[11px] font-bold text-green-700">Save ₹{savings}</span>
        )}
      </div>

      <p className="line-clamp-2 text-sm font-bold leading-snug text-gray-900">{offer.label}</p>

      {isCode ? (
        <>
          {offer.code && (
            <p className="mt-1.5 inline-block self-start rounded border border-dashed border-primary-300 bg-primary-50 px-2 py-1 font-mono text-xs font-bold tracking-wider text-primary-800">
              {offer.code}
            </p>
          )}
          <p className="mt-1 text-[11px] text-gray-500">
            {offer.minOrderAmount > 0 ? `Min ₹${offer.minOrderAmount}` : 'No minimum'}
          </p>
        </>
      ) : (
        <>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-black text-gray-900">₹{offer.price}</span>
            {wasPrice > offer.price && (
              <span className="line-through text-xs font-medium text-gray-400">₹{wasPrice}</span>
            )}
          </div>
          {contents && <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-gray-500">{contents}</p>}
        </>
      )}

      <div className="flex-1" />

      {isCode ? (
        <button
          type="button"
          onClick={() => onApplyCode?.(offer)}
          className="mt-3 w-full rounded-xl bg-primary-600 py-2 text-xs font-bold text-white active:scale-[0.98]"
        >
          Apply
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onAddOffer?.(offer)}
          aria-label={`Add ${offer.label} to cart`}
          className="mt-3 flex w-full items-center justify-center gap-1 rounded-xl bg-primary-600 py-2 text-xs font-bold text-white active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-gray-300"
        >
          {disabled ? (
            'Unavailable'
          ) : (
            <>
              <PlusIcon />
              {offer.kind === 'combo' ? `Add combo · ₹${offer.price}` : `Add · ₹${offer.price}`}
            </>
          )}
        </button>
      )}
    </div>
  );
}

export default function OffersStrip({
  offers = [],
  menuItems = [],
  getEffectivePrice,
  onAddOffer,
  onApplyCode,
}) {
  if (!Array.isArray(offers) || offers.length === 0) return null;

  const itemsById = new Map((menuItems || []).map((i) => [String(i._id), i]));

  return (
    // px-4 sm:px-6 with no centred max-width, matching CategoryIconGrid and
    // CuratedSection either side of it — a max-w-2xl band here floated the cards
    // in the middle of a wide screen while its neighbours ran full-bleed.
    <section
      data-testid="offers-strip"
      className="border-b border-gray-100 bg-primary-50/40 px-4 py-3 sm:px-6"
      aria-label="Offers"
    >
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">Offers</h2>
      <div className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {offers.map((offer) => (
          <OfferCard
            key={offer.id}
            offer={offer}
            itemsById={itemsById}
            getEffectivePrice={getEffectivePrice}
            onAddOffer={onAddOffer}
            onApplyCode={onApplyCode}
          />
        ))}
      </div>
    </section>
  );
}
