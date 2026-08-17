// client/src/components/owner/OptionSizeLinks.jsx
// Per-option size scoping and size-specific stock draw (#11, Crunchiz).
//
// One product, several sizes, each with its OWN packets: a Large cup is filled
// from a Large-Mango packet. This panel sets both halves of that —
//   • which sizes offer this flavour  -> option.variantKeys
//   • which packet each size empties  -> option.variantLinks
//
// Only rendered for items that actually have sizes, so nothing changes for the
// ordinary "Extra cheese +₹30" add-on.
//
// Styling is inline to match the rest of AddonsEditor.

const chipBase = {
  border: '1px solid #e2e8f0',
  borderRadius: '999px',
  padding: '4px 11px',
  fontSize: '12px',
  fontWeight: '700',
  cursor: 'pointer',
  minHeight: '30px',
  background: '#fff',
  color: '#475569',
  transition: 'background 150ms ease, color 150ms ease, border-color 150ms ease',
};
const chipOn = {
  ...chipBase,
  background: '#2563eb',
  borderColor: '#2563eb',
  color: '#fff',
};
const smallInput = {
  padding: '6px 8px',
  border: '1px solid #e2e8f0',
  borderRadius: '7px',
  fontSize: '12px',
  color: '#0f172a',
  backgroundColor: '#fff',
  minHeight: '34px',
  outline: 'none',
};

export default function OptionSizeLinks({ option, priceVariants, ingredients, onUpdate }) {
  const keys = Array.isArray(option?.variantKeys) ? option.variantKeys.map(String) : [];
  const links = Array.isArray(option?.variantLinks) ? option.variantLinks : [];
  // No sizes ticked = offered in every size. That is the default, and it keeps
  // every add-on that existed before this panel behaving exactly as it did.
  const allSizes = keys.length === 0;
  const scoped = allSizes ? priceVariants : priceVariants.filter((v) => keys.includes(String(v.key)));

  function toggleSize(key) {
    const k = String(key);
    const next = keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k];
    onUpdate('variantKeys', next.length ? next : undefined);
    // Drop per-size stock rows for a size no longer offered, so an unticked size
    // cannot leave a stale packet mapping behind.
    if (next.length) {
      const kept = links.filter((l) => next.includes(String(l.variantKey)));
      if (kept.length !== links.length) onUpdate('variantLinks', kept.length ? kept : undefined);
    }
  }

  function setLink(variantKey, patch) {
    const k = String(variantKey);
    const existing = links.find((l) => String(l.variantKey) === k);
    const merged = { variantKey: k, unit: 'piece', quantity: 1, ...existing, ...patch };
    const next = existing
      ? links.map((l) => (String(l.variantKey) === k ? merged : l))
      : [...links, merged];
    // A row with no ingredient is not a mapping — drop it rather than storing a
    // half-filled entry that would deduct nothing and look configured.
    const cleaned = next.filter((l) => l.ingredientId);
    onUpdate('variantLinks', cleaned.length ? cleaned : undefined);
  }

  const linkFor = (key) => links.find((l) => String(l.variantKey) === String(key));

  return (
    <div style={{ margin: '2px 0 10px 0', padding: '8px 10px', background: '#f8fafc', borderRadius: '8px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
        <span style={{ fontSize: '11px', fontWeight: '800', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
          Sizes
        </span>
        {priceVariants.map((v) => {
          const on = keys.includes(String(v.key));
          return (
            <button
              key={v.key}
              type="button"
              aria-pressed={on}
              onClick={() => toggleSize(v.key)}
              style={on ? chipOn : chipBase}
            >
              {v.label || v.key}
            </button>
          );
        })}
        <span style={{ fontSize: '11px', color: '#94a3b8' }}>
          {allSizes ? 'offered in every size' : `only in ${scoped.length} of ${priceVariants.length}`}
        </span>
      </div>

      {!allSizes && ingredients.length > 0 && (
        <div style={{ marginTop: '8px' }}>
          <div style={{ fontSize: '11px', fontWeight: '800', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '4px' }}>
            Stock drawn per size
          </div>
          {scoped.map((v) => {
            const l = linkFor(v.key) || {};
            return (
              <div key={v.key} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '12px', color: '#475569', minWidth: '64px' }}>{v.label || v.key}</span>
                <select
                  aria-label={`Stock for ${v.label || v.key}`}
                  value={l.ingredientId || ''}
                  onChange={(e) => setLink(v.key, { ingredientId: e.target.value || undefined })}
                  style={{ ...smallInput, maxWidth: '190px', flex: 1 }}
                >
                  <option value="">— no stock —</option>
                  {ingredients.map((ing) => (
                    <option key={ing._id} value={ing._id}>{ing.name}</option>
                  ))}
                </select>
                <input
                  aria-label={`Quantity for ${v.label || v.key}`}
                  type="number"
                  min="0"
                  step="any"
                  value={l.quantity ?? ''}
                  placeholder="1"
                  onChange={(e) => setLink(v.key, { quantity: e.target.value === '' ? undefined : Number(e.target.value) })}
                  style={{ ...smallInput, width: '62px' }}
                />
                <input
                  aria-label={`Unit for ${v.label || v.key}`}
                  type="text"
                  value={l.unit ?? ''}
                  placeholder="piece"
                  onChange={(e) => setLink(v.key, { unit: e.target.value || undefined })}
                  style={{ ...smallInput, width: '68px' }}
                />
              </div>
            );
          })}
          <p style={{ fontSize: '11px', color: '#94a3b8', margin: '4px 0 0' }}>
            A size left on “no stock” deducts nothing — it will never quietly draw
            down another size’s packet.
          </p>
        </div>
      )}
    </div>
  );
}
