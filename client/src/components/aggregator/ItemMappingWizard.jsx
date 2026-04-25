import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';

export function MappingWizardBody({ restaurantId, vendor, onSaved, compact = false }) {
  const [rows, setRows] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [autoApply, setAutoApply] = useState(true);
  const [loadErr, setLoadErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [savedOk, setSavedOk] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setLoadErr('');
    setSavedOk(false);
    (async () => {
      try {
        const { data } = await axios.get(`/restaurants/${restaurantId}/aggregator/catalog/${vendor}`);
        if (cancelled) return;
        setCatalog(data.items || []);
        setRows(data.matches || []);
      } catch (err) {
        if (cancelled) return;
        setLoadErr(err.response?.data?.error || 'Failed to load catalog');
        setRows([]);
      }
    })();
    return () => { cancelled = true; };
  }, [restaurantId, vendor]);

  const onPick = (menuItemId, externalItemId) => {
    setRows((rs) => rs.map((r) => (r.menuItemId === menuItemId ? { ...r, externalItemId } : r)));
  };

  const save = async () => {
    setSaving(true);
    setSaveErr('');
    setSavedOk(false);
    try {
      const idKey = vendor === 'swiggy' ? 'swiggyItemId' : 'zomatoItemId';
      const updates = rows
        .filter((r) => autoApply || r.confidence !== 'manual')
        .map((r) => ({ menuItemId: r.menuItemId, [idKey]: r.externalItemId || null }));
      await axios.patch(`/restaurants/${restaurantId}/menu/bulk-external-ids`, { updates });
      setSavedOk(true);
      onSaved?.();
    } catch (err) {
      setSaveErr(err.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const mappedCount = rows ? rows.filter((r) => r.externalItemId).length : 0;
  const totalCount = rows?.length || 0;

  return (
    <div className="flex flex-col">
      {rows !== null && !loadErr && (
        <div className="px-4 py-2 text-sm text-gray-600 border-b bg-gray-50">
          <strong>{mappedCount}</strong> of <strong>{totalCount}</strong> items mapped for <span className="capitalize">{vendor}</span>
        </div>
      )}
      <div className={compact ? 'max-h-[60vh] overflow-auto' : 'overflow-auto'}>
        {rows === null && <div className="p-6 text-gray-600">Loading catalog…</div>}
        {loadErr && <div className="p-6 text-red-600">{loadErr}</div>}
        {rows && rows.length === 0 && !loadErr && (
          <div className="p-6 text-gray-600">No items to map.</div>
        )}
        {rows && rows.length > 0 && (
          <div className="p-4 space-y-1">
            {rows.map((r) => (
              <div key={r.menuItemId} className="flex items-center gap-3 py-2 border-b">
                <div className="flex-1 font-medium truncate">{r.menuItemName}</div>
                <select
                  value={r.externalItemId || ''}
                  onChange={(e) => onPick(r.menuItemId, e.target.value)}
                  className="border rounded px-2 py-1 text-sm max-w-xs"
                >
                  <option value="">— skip —</option>
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <span className={`text-xs w-14 text-right ${r.confidence === 'auto' ? 'text-green-600' : r.confidence === 'confirm' ? 'text-yellow-600' : 'text-gray-400'}`}>
                  {typeof r.score === 'number' ? `${r.score}%` : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="p-4 border-t flex items-center gap-3 bg-white">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={autoApply} onChange={(e) => setAutoApply(e.target.checked)} />
          Include auto-picked matches
        </label>
        {saveErr && <span className="text-sm text-red-600">{saveErr}</span>}
        {savedOk && <span className="text-sm text-green-600">Saved.</span>}
        <button
          onClick={save}
          disabled={saving || !rows || rows.length === 0}
          className="ml-auto px-4 py-2 bg-primary-600 text-white rounded disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save mappings'}
        </button>
      </div>
    </div>
  );
}

export default function ItemMappingWizard({ restaurantId, vendor, onClose }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-white rounded-xl max-w-3xl w-full max-h-[80vh] flex flex-col">
        <div className="p-4 border-b flex justify-between items-center">
          <h2 className="text-lg font-bold capitalize">Map items — {vendor}</h2>
          <button onClick={onClose} className="text-gray-500 text-2xl leading-none px-2">×</button>
        </div>
        <MappingWizardBody restaurantId={restaurantId} vendor={vendor} onSaved={onClose} compact />
      </div>
    </div>
  );
}
