import { useState, useMemo } from 'react';

const COURSE_LABELS = {
  1: 'Serve First',
  2: 'Serve Next',
  3: 'Main Course',
  4: 'Serve Later',
  5: 'Serve Last',
};

const COURSE_EMOJI = {
  1: '1️⃣',
  2: '2️⃣',
  3: '🍛',
  4: '4️⃣',
  5: '5️⃣',
};

function cartKey(item) {
  return `${item.menuItemId}-${item.variantKey ?? ''}`;
}

export default function ServingArrangement({ cart, menuItems, courseOverrides, onCourseChange }) {
  const [movingItem, setMovingItem] = useState(null);
  const [togetherMode, setTogetherMode] = useState(false);

  // Build grouped items by their effective courseOrder
  const grouped = useMemo(() => {
    const groups = {};
    for (const item of cart) {
      const key = cartKey(item);
      const menuItem = menuItems.find(
        (m) => (m._id?.toString?.() ?? m._id) === (item.menuItemId?.toString?.() ?? item.menuItemId)
      );
      const defaultCourse = menuItem?.courseOrder ?? 3;
      const effectiveCourse = togetherMode ? 1 : (courseOverrides[key] ?? defaultCourse);
      if (!groups[effectiveCourse]) groups[effectiveCourse] = [];
      groups[effectiveCourse].push({ ...item, _cartKey: key, _defaultCourse: defaultCourse, _effectiveCourse: effectiveCourse });
    }
    return groups;
  }, [cart, menuItems, courseOverrides, togetherMode]);

  const sortedCourses = useMemo(
    () => Object.keys(grouped).map(Number).sort((a, b) => a - b),
    [grouped]
  );

  // Only show if 2+ distinct course types exist (before overrides)
  const distinctDefaultCourses = useMemo(() => {
    const set = new Set();
    for (const item of cart) {
      const menuItem = menuItems.find(
        (m) => (m._id?.toString?.() ?? m._id) === (item.menuItemId?.toString?.() ?? item.menuItemId)
      );
      set.add(menuItem?.courseOrder ?? 3);
    }
    return set.size;
  }, [cart, menuItems]);

  if (distinctDefaultCourses < 2) return null;

  const availableCourses = [1, 2, 3, 4, 5];

  const handleMoveTo = (course) => {
    if (!movingItem) return;
    const key = movingItem._cartKey;
    if (course === movingItem._defaultCourse) {
      // Reset to default — remove override
      const next = { ...courseOverrides };
      delete next[key];
      onCourseChange(next);
    } else {
      onCourseChange({ ...courseOverrides, [key]: course });
    }
    setMovingItem(null);
  };

  const handleToggleTogether = () => {
    const next = !togetherMode;
    setTogetherMode(next);
    if (next) {
      // Clear all overrides — everything goes to course 1
      onCourseChange({});
    }
  };

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-gray-800">Serving arrangement</h2>
          <p className="text-xs text-gray-500">Tap an item to change when it arrives</p>
        </div>
        <button
          type="button"
          onClick={handleToggleTogether}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            togetherMode
              ? 'bg-indigo-600 text-white'
              : 'border border-indigo-300 bg-white text-indigo-700'
          }`}
        >
          {togetherMode ? 'All together ✓' : 'Bring all together'}
        </button>
      </div>

      <div className="space-y-3">
        {sortedCourses.map((course) => (
          <div key={course} className="rounded-lg border border-gray-200 bg-white p-3">
            <p className="mb-2 text-xs font-semibold text-gray-500 uppercase tracking-wide">
              {COURSE_EMOJI[course]} {COURSE_LABELS[course] || `Course ${course}`}
            </p>
            <div className="space-y-1.5">
              {grouped[course].map((item) => {
                const isOverridden = courseOverrides[item._cartKey] != null;
                return (
                  <button
                    key={item._cartKey}
                    type="button"
                    onClick={() => setMovingItem(movingItem?._cartKey === item._cartKey ? null : item)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                      movingItem?._cartKey === item._cartKey
                        ? 'bg-indigo-100 ring-2 ring-indigo-400'
                        : 'bg-gray-50 hover:bg-gray-100'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <span className="font-medium text-gray-900">
                        {item.name}
                        {item.variantLabel ? ` (${item.variantLabel})` : ''}
                      </span>
                      {item.quantity > 1 && (
                        <span className="text-xs text-gray-500">×{item.quantity}</span>
                      )}
                    </span>
                    {isOverridden && !togetherMode && (
                      <span className="text-[10px] font-medium text-indigo-600">moved</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Move-to bottom sheet */}
      {movingItem && !togetherMode && (
        <div className="mt-3 rounded-lg border border-indigo-200 bg-indigo-50 p-3">
          <p className="mb-2 text-xs font-medium text-indigo-800">
            Move "{movingItem.name}" to:
          </p>
          <div className="flex flex-wrap gap-2">
            {availableCourses
              .filter((c) => c !== movingItem._effectiveCourse)
              .map((course) => (
                <button
                  key={course}
                  type="button"
                  onClick={() => handleMoveTo(course)}
                  className="rounded-full border border-indigo-300 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 active:scale-95"
                >
                  {COURSE_EMOJI[course]} {COURSE_LABELS[course]}
                </button>
              ))}
          </div>
          <button
            type="button"
            onClick={() => setMovingItem(null)}
            className="mt-2 text-xs text-gray-500 hover:text-gray-700"
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
