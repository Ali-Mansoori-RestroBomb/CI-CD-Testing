import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

// 16 well-separated presets for quick picking. For menus with more categories
// (or a specific brand colour), each row also has a "custom" picker (any hex).
const PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#ca8a04',
  '#22c55e', '#10b981', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6366f1', '#8b5cf6', '#a855f7',
  '#ec4899', '#f43f5e', '#78716c', '#64748b',
];

export default function CategoryColorsSettings({ settings = {}, onSave }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [categories, setCategories] = useState([]);
  const [colors, setColors] = useState(() => settings.categoryColors ?? {});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/menu/categories`)
      .then((res) => {
        setCategories(Array.isArray(res.data) ? res.data : (res.data?.categories ?? []));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]);

  const pickColor = (category, hex) => {
    const next = { ...colors, [category]: hex };
    setColors(next);
    setSaving(true);
    const result = onSave({ categoryColors: next });
    const done = () => setSaving(false);
    if (result && typeof result.finally === 'function') {
      result.finally(done);
    } else {
      done();
    }
  };

  if (loading) {
    return <p className="text-sm text-gray-500">Loading categories...</p>;
  }

  if (categories.length === 0) {
    return <p className="text-sm text-gray-500">No categories found. Add categories to your menu first.</p>;
  }

  return (
    <div className="space-y-4">
      {categories.map((cat) => {
        const selected = colors[cat];
        const isCustom = selected && !PALETTE.includes(selected);
        return (
          <div key={cat} className="flex items-start gap-3">
            <span className="w-40 shrink-0 text-sm font-medium text-gray-800 pt-1.5">{cat}</span>
            <div className="flex flex-wrap items-center gap-2">
              {PALETTE.map((hex) => {
                const isSelected = selected === hex;
                return (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`pick color ${hex} for ${cat}`}
                    disabled={saving}
                    onClick={() => pickColor(cat, hex)}
                    style={{ backgroundColor: hex }}
                    className={[
                      'h-7 w-7 rounded-full transition-all disabled:opacity-50',
                      isSelected
                        ? 'ring-2 ring-offset-1 ring-gray-900 scale-110'
                        : 'hover:scale-110',
                    ].join(' ')}
                  />
                );
              })}

              {/* Custom colour — any hex, for menus with more categories than presets */}
              <label
                title="Custom colour"
                className={[
                  'relative h-7 w-7 rounded-full flex items-center justify-center transition-all cursor-pointer',
                  isCustom
                    ? 'ring-2 ring-offset-1 ring-gray-900 scale-110'
                    : 'border-2 border-dashed border-gray-300 text-gray-400 hover:scale-110',
                  saving ? 'opacity-50 pointer-events-none' : '',
                ].join(' ')}
                style={isCustom ? { backgroundColor: selected } : undefined}
              >
                <input
                  type="color"
                  aria-label={`custom color for ${cat}`}
                  value={isCustom ? selected : '#000000'}
                  disabled={saving}
                  onChange={(e) => pickColor(cat, e.target.value)}
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
                {!isCustom && (
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                )}
              </label>
            </div>
          </div>
        );
      })}
    </div>
  );
}
