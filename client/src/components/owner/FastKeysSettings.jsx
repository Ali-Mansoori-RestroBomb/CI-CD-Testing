import { useState } from 'react';

export default function FastKeysSettings({ settings = {}, menuItems = [], onSave }) {
  const [fastKeys, setFastKeys] = useState(() => settings.fastKeys ?? {});
  const [saving, setSaving] = useState(false);

  const setKey = (itemId, key) => {
    setFastKeys((prev) => {
      const next = { ...prev };
      if (key) {
        next[itemId] = key;
      } else {
        delete next[itemId];
      }
      return next;
    });
  };

  const clearKey = (itemId) => {
    setFastKeys((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ fastKeys });
    } finally {
      setSaving(false);
    }
  };

  if (menuItems.length === 0) {
    return <p className="text-sm text-gray-500">No menu items found.</p>;
  }

  return (
    <div className="space-y-4">
      <p className="text-xs text-gray-500">
        Assign a single keyboard key (1–9, a–z) to each item. Press that key in Fast POS to instantly add it to the cart.
      </p>

      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
              <th className="pb-2 pr-4 font-medium">Item</th>
              <th className="pb-2 pr-4 font-medium">Key</th>
              <th className="pb-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {menuItems.map((item) => {
              const currentKey = fastKeys[item._id] ?? '';
              return (
                <tr key={item._id} className="border-b border-gray-100">
                  <td className="py-2 pr-4 text-gray-800">{item.name}</td>
                  <td className="py-2 pr-4">
                    <input
                      type="text"
                      maxLength={1}
                      value={currentKey}
                      aria-label="Keyboard shortcut"
                      placeholder="—"
                      onChange={(e) => {
                        const v = e.target.value.slice(-1).toLowerCase();
                        setKey(item._id, v);
                      }}
                      className="h-9 w-12 rounded border border-gray-200 text-center text-sm font-mono text-gray-800 uppercase focus:outline-none focus:ring-2 focus:ring-orange-400"
                    />
                  </td>
                  <td className="py-2">
                    {currentKey && (
                      <button
                        type="button"
                        onClick={() => clearKey(item._id)}
                        aria-label={`Clear shortcut for ${item.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:text-red-500 focus:outline-none focus:ring-2 focus:ring-red-400"
                      >
                        <svg
                          xmlns="http://www.w3.org/2000/svg"
                          width="14"
                          height="14"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="min-h-[44px] rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
