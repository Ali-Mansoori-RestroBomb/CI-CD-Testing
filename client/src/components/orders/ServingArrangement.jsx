import { useState, useMemo } from 'react';

const COURSE_LABELS = {
  1: 'Serve First',
  2: 'Serve Next',
  3: 'Main Course',
  4: 'Serve Later',
  5: 'Serve Last',
};

function cartKey(item) {
  return `${item.menuItemId}-${item.variantKey ?? ''}`;
}

export default function ServingArrangement({ cart, menuItems, courseOverrides, onCourseChange }) {
  const [movingItem, setMovingItem] = useState(null);
  const [togetherMode, setTogetherMode] = useState(false);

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
    if (next) onCourseChange({});
  };

  return (
    <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-medium text-gray-700">Serving arrangement</p>
        <button
          type="button"
          onClick={handleToggleTogether}
          className={`rounded px-2 py-1 text-xs font-medium ${
            togetherMode ? 'bg-indigo-600 text-white' : 'border border-indigo-300 bg-white text-indigo-700'
          }`}
        >
          {togetherMode ? 'All together ✓' : 'Bring all together'}
        </button>
      </div>

      <div className="space-y-2">
        {sortedCourses.map((course) => (
          <div key={course} className="rounded border border-gray-200 bg-white p-2">
            <p className="mb-1 text-xs font-semibold text-gray-500 uppercase">
              {COURSE_LABELS[course] || `Course ${course}`}
            </p>
            {grouped[course].map((item) => {
              const isOverridden = courseOverrides[item._cartKey] != null;
              return (
                <button
                  key={item._cartKey}
                  type="button"
                  onClick={() => setMovingItem(movingItem?._cartKey === item._cartKey ? null : item)}
                  className={`mb-1 flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm ${
                    movingItem?._cartKey === item._cartKey
                      ? 'bg-indigo-100 ring-1 ring-indigo-400'
                      : 'bg-gray-50 hover:bg-gray-100'
                  }`}
                >
                  <span className="text-gray-900">
                    {item.name}
                    {item.variantLabel ? ` (${item.variantLabel})` : ''}
                    {item.quantity > 1 ? ` ×${item.quantity}` : ''}
                  </span>
                  {isOverridden && !togetherMode && (
                    <span className="text-[10px] text-indigo-600">moved</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      {movingItem && !togetherMode && (
        <div className="mt-2 rounded border border-indigo-200 bg-indigo-50 p-2">
          <p className="mb-1 text-xs text-indigo-800">Move "{movingItem.name}" to:</p>
          <div className="flex flex-wrap gap-1">
            {availableCourses
              .filter((c) => c !== movingItem._effectiveCourse)
              .map((course) => (
                <button
                  key={course}
                  type="button"
                  onClick={() => handleMoveTo(course)}
                  className="rounded border border-indigo-300 bg-white px-2 py-1 text-xs text-indigo-700 hover:bg-indigo-100"
                >
                  {COURSE_LABELS[course]}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
