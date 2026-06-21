import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const PALETTE = [
  '#ef4444',
  '#3b82f6',
  '#22c55e',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#14b8a6',
  '#94a3b8',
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
        return (
          <div key={cat} className="flex items-center gap-3">
            <span className="w-40 shrink-0 text-sm font-medium text-gray-800">{cat}</span>
            <div className="flex flex-wrap gap-2">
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
            </div>
          </div>
        );
      })}
    </div>
  );
}
