import { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * Searchable combobox for an ingredient's STOCK unit.
 *
 * Why the list is ranked rather than flat: only `kg`, `litre` and `piece`
 * convert. `familyOf` in utils/unitConvert.js finds a family by its BASE name
 * only, so a `g`-based ingredient has no family at all — `entryUnitOptions`
 * collapses to `['g']`, and `toBaseQuantity` falls through to factor 1. A
 * recipe line written in kg would then be counted as grams, silently, with
 * nothing but a console warning. Offering `g` as an equal-looking choice is
 * therefore a trap, so it sits under a heading that says what it costs.
 *
 * Free text stays allowed on purpose. Migrated outlets already hold units the
 * converter never knew — Sip & Kush carries `dozen` — and a picker that
 * refused to show them would make those rows uneditable.
 */

const CONVERTING = [
  { unit: 'kg', hint: 'weight — enter in g or kg', aliases: ['kilogram', 'kilograms', 'kgs', 'weight'] },
  { unit: 'litre', hint: 'volume — enter in ml or litre', aliases: ['l', 'ltr', 'liter', 'liters', 'litres', 'volume'] },
  { unit: 'piece', hint: 'count — each one is a unit', aliases: ['pc', 'pcs', 'nos', 'each', 'count', 'number'] },
];

const AS_IS = [
  { unit: 'g', aliases: ['gram', 'grams', 'gm'] },
  { unit: 'ml', aliases: ['millilitre', 'milliliter'] },
  { unit: 'dozen', aliases: ['doz'] },
  { unit: 'packet', aliases: ['pkt', 'pack'] },
  { unit: 'bottle', aliases: ['btl'] },
  { unit: 'box', aliases: [] },
  { unit: 'bag', aliases: [] },
  { unit: 'can', aliases: [] },
  { unit: 'tin', aliases: [] },
  { unit: 'jar', aliases: [] },
  { unit: 'tray', aliases: [] },
  { unit: 'crate', aliases: [] },
  { unit: 'sachet', aliases: [] },
  { unit: 'bunch', aliases: [] },
  { unit: 'roll', aliases: [] },
];

const CONVERTING_UNITS = CONVERTING.map((o) => o.unit);
export const convertsAutomatically = (u) => CONVERTING_UNITS.includes(String(u || '').trim().toLowerCase());

function match(option, q) {
  if (!q) return true;
  return option.unit.toLowerCase().includes(q) || option.aliases.some((a) => a.includes(q));
}

export default function UnitPicker({ id, value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const wrapRef = useRef(null);
  const listId = useId();

  // The typed text filters; the SELECTED value is what shows when closed. Two
  // states rather than one so opening the list never blanks a saved unit.
  const q = query.trim().toLowerCase();
  const groups = useMemo(() => {
    const a = CONVERTING.filter((o) => match(o, q));
    const b = AS_IS.filter((o) => match(o, q));
    return [
      { label: 'Converts automatically', options: a },
      { label: 'Counted as its own unit', options: b },
    ].filter((g) => g.options.length > 0);
  }, [q]);

  const flat = useMemo(() => groups.flatMap((g) => g.options), [groups]);
  const custom = q && !flat.some((o) => o.unit.toLowerCase() === q) ? q : '';

  useEffect(() => { setActive(0); }, [q]);

  useEffect(() => {
    if (!open) return undefined;
    const onDocClick = (e) => { if (!wrapRef.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const choices = custom ? [...flat, { unit: custom, custom: true }] : flat;

  function commit(unit) {
    onChange(unit);
    setQuery('');
    setOpen(false);
  }

  function onKeyDown(e) {
    if (e.key === 'Escape' && open) {
      // SheetShell listens for Escape on `document` and closes the whole sheet.
      // React's handlers run at the root container, below document, so stopping
      // here means Escape shuts the list first and the sheet only on a second press.
      e.stopPropagation();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { setOpen(true); return; }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => (choices.length ? (i + step + choices.length) % choices.length : 0));
      return;
    }
    if (e.key === 'Enter' && open) {
      e.preventDefault();
      const pick = choices[active];
      if (pick) commit(pick.unit);
      return;
    }
    if (e.key === 'Tab') setOpen(false);
  }

  const shown = open ? query : (value || '');

  return (
    <div ref={wrapRef} className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && choices[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={shown}
        placeholder={open ? (value || 'Search units') : 'Search units'}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 pr-8 text-sm outline-none focus:border-slate-400"
      />
      <span className="pointer-events-none absolute right-3 top-[calc(50%+2px)] -translate-y-1/2 text-slate-400" aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M2.5 4.5 6 8l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-20 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {choices.length === 0 && (
            <li className="px-3 py-2 text-xs text-slate-500">No unit matches “{query}”.</li>
          )}
          {groups.map((g) => (
            <li key={g.label}>
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{g.label}</p>
              <ul role="none">
                {g.options.map((o) => {
                  const i = choices.findIndex((c) => c.unit === o.unit);
                  return (
                    <li
                      key={o.unit}
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={value === o.unit}
                      data-testid={`unit-option-${o.unit}`}
                      onMouseEnter={() => setActive(i)}
                      onMouseDown={(e) => { e.preventDefault(); commit(o.unit); }}
                      className={`flex cursor-pointer items-baseline justify-between gap-2 px-3 py-2 text-sm ${i === active ? 'bg-slate-100' : ''}`}
                    >
                      <span className={value === o.unit ? 'font-semibold text-slate-900' : 'text-slate-800'}>{o.unit}</span>
                      {o.hint && <span className="truncate text-[11px] text-slate-500">{o.hint}</span>}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
          {custom && (
            <li
              id={`${listId}-${choices.length - 1}`}
              role="option"
              aria-selected={false}
              data-testid="unit-option-custom"
              onMouseEnter={() => setActive(choices.length - 1)}
              onMouseDown={(e) => { e.preventDefault(); commit(custom); }}
              className={`cursor-pointer px-3 py-2 text-sm ${active === choices.length - 1 ? 'bg-slate-100' : ''}`}
            >
              Use “{custom}” — counted as its own unit
            </li>
          )}
        </ul>
      )}

      {value && !convertsAutomatically(value) && (
        <p data-testid="unit-no-convert" className="mt-1 text-[11px] text-amber-700">
          Recipes must use “{value}” too — this unit does not convert.
        </p>
      )}
    </div>
  );
}
