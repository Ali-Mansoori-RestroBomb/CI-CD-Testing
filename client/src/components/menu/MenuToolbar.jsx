import { useState, useRef, useEffect } from 'react';
import Button from '../ui/Button.jsx';

export default function MenuToolbar({
  filters, onFilterChange, categories, onAdd, onImport, onDownloadTemplate,
  onBulkVariants, canImportCsv, onExpandAll, onCollapseAll,
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef(null);
  useEffect(() => {
    if (!moreOpen) return undefined;
    const close = (e) => { if (moreRef.current && !moreRef.current.contains(e.target)) setMoreOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setMoreOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [moreOpen]);

  const selectCls = 'rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:ring-2 focus:ring-primary-500';

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div ref={moreRef} className="relative">
          <Button variant="secondary" size="sm" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
            More
            <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor" aria-hidden="true"><path d="M5.5 7.5L10 12l4.5-4.5z" /></svg>
          </Button>
          {moreOpen && (
            <div role="menu" className="absolute left-0 z-20 mt-1 w-56 rounded-lg border border-gray-200 bg-white shadow-dropdown">
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); onDownloadTemplate(); }}>Download CSV template</button>
              {canImportCsv && (
                <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                  onClick={() => { setMoreOpen(false); onImport(); }}>Import CSV</button>
              )}
              <button role="menuitem" type="button" className="block w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50"
                onClick={() => { setMoreOpen(false); onBulkVariants(); }}>Apply variants to category</button>
            </div>
          )}
        </div>
        <Button onClick={onAdd}>Add item</Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Search name or description..."
          value={filters.search}
          onChange={(e) => onFilterChange('search', e.target.value)}
          className={`${selectCls} w-full min-w-0 sm:w-auto sm:min-w-[200px] sm:flex-1`}
        />
        <select value={filters.category} onChange={(e) => onFilterChange('category', e.target.value)} className={`${selectCls} w-full min-w-0 max-w-full sm:w-auto`}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={filters.availability} onChange={(e) => onFilterChange('availability', e.target.value)} className={`${selectCls} min-w-0 flex-1 sm:flex-none`}>
          <option value="">All</option>
          <option value="true">Available</option>
          <option value="false">Unavailable</option>
        </select>
        <select value={filters.veg} onChange={(e) => onFilterChange('veg', e.target.value)} className={`${selectCls} min-w-0 flex-1 sm:flex-none`}>
          <option value="">All</option>
          <option value="true">Veg</option>
          <option value="false">Non-veg</option>
        </select>
        <div className="flex w-full justify-end gap-1 sm:ml-auto sm:w-auto">
          <Button variant="ghost" size="sm" onClick={onExpandAll}>Expand all</Button>
          <Button variant="ghost" size="sm" onClick={onCollapseAll}>Collapse all</Button>
        </div>
      </div>
    </div>
  );
}
