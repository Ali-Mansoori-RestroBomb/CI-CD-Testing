import { useState, useRef, useEffect, useMemo, useCallback, Children, isValidElement } from 'react';
import { createPortal } from 'react-dom';

// A drop-in replacement for a native <select>: pass the same <option> children
// (or an `options` array) and the same `value` / `onChange` — onChange receives
// `{ target: { value, name } }` so existing handlers keep working. A search box
// appears automatically once the list is longer than `searchThreshold`. The menu
// is portalled to <body> so it never clips inside a modal/drawer with overflow.

function optionText(node) {
  if (node == null || node === false) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(optionText).join('');
  if (isValidElement(node)) return optionText(node.props.children);
  return '';
}

function parseChildren(children) {
  const out = [];
  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === 'optgroup') {
      Children.forEach(child.props.children, (o) => {
        if (isValidElement(o) && o.type === 'option') {
          out.push({ value: String(o.props.value ?? ''), label: optionText(o.props.children), disabled: !!o.props.disabled, group: child.props.label });
        }
      });
    } else if (child.type === 'option') {
      out.push({ value: String(child.props.value ?? ''), label: optionText(child.props.children), disabled: !!child.props.disabled });
    }
  });
  return out;
}

export default function SearchableSelect({
  value,
  onChange,
  options: optionsProp,
  children,
  placeholder = 'Select…',
  disabled = false,
  className = '',
  id,
  name,
  'aria-label': ariaLabel,
  searchThreshold = 6,
  searchable,
}) {
  const options = useMemo(() => (
    optionsProp
      ? optionsProp.map((o) => (typeof o === 'string' || typeof o === 'number'
        ? { value: String(o), label: String(o) }
        : { value: String(o.value ?? ''), label: o.label ?? String(o.value ?? ''), disabled: !!o.disabled, group: o.group }))
      : parseChildren(children)
  ), [optionsProp, children]);

  const showSearch = searchable != null ? searchable : options.length > searchThreshold;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(-1);
  const [rect, setRect] = useState(null);
  const btnRef = useRef(null);
  const listRef = useRef(null);
  const searchRef = useRef(null);

  const selected = options.find((o) => o.value === String(value ?? ''));
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.label.toLowerCase().includes(q));
  }, [options, query]);

  const place = useCallback(() => {
    const el = btnRef.current;
    if (el) setRect(el.getBoundingClientRect());
  }, []);

  const close = useCallback(() => { setOpen(false); setQuery(''); }, []);

  const openMenu = useCallback(() => {
    if (disabled) return;
    place();
    setOpen(true);
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === String(value ?? ''))));
  }, [disabled, place, options, value]);

  const choose = useCallback((opt) => {
    if (!opt || opt.disabled) return;
    onChange?.({ target: { value: opt.value, name } });
    close();
    btnRef.current?.focus();
  }, [onChange, name, close]);

  useEffect(() => {
    if (!open) return undefined;
    const reposition = () => place();
    const onDown = (e) => {
      if (btnRef.current?.contains(e.target) || listRef.current?.contains(e.target)) return;
      close();
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('mousedown', onDown);
    const t = setTimeout(() => { (showSearch ? searchRef.current : listRef.current)?.focus?.(); }, 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, place, close, showSearch]);

  useEffect(() => { setActive((a) => Math.max(0, Math.min(a, filtered.length - 1))); }, [filtered.length]);

  const onKeyDown = (e) => {
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openMenu(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); close(); btnRef.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(filtered.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(filtered[active]); }
  };

  const menu = open && rect ? createPortal(
    <div
      ref={listRef}
      className="z-[70] overflow-hidden rounded-lg border border-gray-200 bg-white shadow-lg"
      style={{ position: 'fixed', top: rect.bottom + 4, left: rect.left, width: rect.width, maxHeight: 340 }}
      role="listbox"
      onKeyDown={onKeyDown}
    >
      {showSearch ? (
        <div className="border-b border-gray-100 p-2">
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            onKeyDown={onKeyDown}
            placeholder="Search…"
            aria-label="Search options"
            className="w-full rounded-md border border-gray-200 px-2 py-1.5 text-sm text-gray-800 outline-none focus:border-primary-400"
          />
        </div>
      ) : null}
      <div className="max-h-64 overflow-y-auto py-1">
        {filtered.length === 0 ? (
          <div className="px-3 py-2 text-sm text-gray-400">No matches</div>
        ) : filtered.map((o, i) => {
          const isSel = o.value === String(value ?? '');
          return (
            <button
              key={`${o.value}-${i}`}
              type="button"
              role="option"
              data-value={o.value}
              aria-selected={isSel}
              disabled={o.disabled}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o)}
              className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm ${
                o.disabled ? 'cursor-not-allowed text-gray-300' : 'text-gray-800'
              } ${i === active && !o.disabled ? 'bg-primary-50' : ''}`}
            >
              <span className="truncate">{o.label || '—'}</span>
              {isSel ? (
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-primary-600" aria-hidden="true"><path d="M4 10l4 4 8-8" /></svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  ) : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        id={id}
        role="combobox"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-value={String(value ?? '')}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        className={`flex items-center justify-between gap-2 bg-white text-left ${className} ${disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
      >
        <span className={`truncate ${selected ? 'text-gray-900' : 'text-gray-400'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-gray-400" aria-hidden="true"><path d="M6 8l4 4 4-4" /></svg>
      </button>
      {menu}
    </>
  );
}
