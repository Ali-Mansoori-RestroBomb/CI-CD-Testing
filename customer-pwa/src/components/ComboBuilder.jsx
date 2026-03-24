import { useState, useEffect, useMemo } from 'react';
import { api } from '@/api.js';

export default function ComboBuilder({ template, restaurantId, onAddToCart, onClose }) {
  const [currentStep, setCurrentStep] = useState(0);
  const [selections, setSelections] = useState({});
  const [stepItems, setStepItems] = useState({});
  const [loading, setLoading] = useState(true);

  const steps = template?.steps || [];

  useEffect(() => {
    if (!restaurantId || steps.length === 0) return;
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/menu`);
        const allItems = res.data?.items || res.data || [];
        const byCategory = {};
        for (const step of steps) {
          byCategory[step.category] = allItems.filter(
            (i) => i.category === step.category && i.isAvailable !== false
          );
        }
        setStepItems(byCategory);
      } catch {
        /* ignore */
      } finally {
        setLoading(false);
      }
    })();
  }, [restaurantId, steps]);

  const step = steps[currentStep];
  const items = step ? (stepItems[step.category] || []) : [];
  const selected = selections[currentStep] || [];
  const maxPicks = step?.maxPicks || 1;

  const toggleItem = (item) => {
    setSelections((prev) => {
      const cur = prev[currentStep] || [];
      const exists = cur.find((s) => s.menuItemId === item._id);
      if (exists) return { ...prev, [currentStep]: cur.filter((s) => s.menuItemId !== item._id) };
      if (cur.length >= maxPicks) {
        if (maxPicks === 1) return { ...prev, [currentStep]: [{ menuItemId: item._id, name: item.name, step: step.label }] };
        return prev;
      }
      return { ...prev, [currentStep]: [...cur, { menuItemId: item._id, name: item.name, step: step.label }] };
    });
  };

  const canProceed = (selections[currentStep] || []).length > 0;
  const isLastStep = currentStep === steps.length - 1;

  const handleNext = () => {
    if (isLastStep) {
      const allSelections = [];
      for (let i = 0; i < steps.length; i++) {
        (selections[i] || []).forEach((s) => allSelections.push(s));
      }
      onAddToCart({
        comboTemplateId: template._id,
        name: template.name,
        price: template.price,
        savings: template.savings,
        comboSelections: allSelections,
      });
      return;
    }
    setCurrentStep((i) => i + 1);
  };

  if (loading) {
    return <div className="flex h-60 items-center justify-center text-gray-400">Loading...</div>;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50">
      <div className="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-white pb-6 shadow-xl max-h-[85vh] overflow-y-auto">
        <div className="sticky top-0 z-10 bg-white border-b px-5 py-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-gray-900">{template.name}</h3>
            <button onClick={onClose} className="text-gray-400 text-sm">Close</button>
          </div>
          <div className="mt-2 flex gap-1.5">
            {steps.map((_, i) => (
              <div
                key={i}
                className={`h-1.5 flex-1 rounded-full ${
                  i < currentStep ? 'bg-green-500' : i === currentStep ? 'bg-primary-600' : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
          <p className="mt-2 text-sm text-gray-600">
            Step {currentStep + 1}/{steps.length}: {step?.label}
          </p>
        </div>

        <div className="px-5 pt-4 space-y-2">
          {items.map((item) => {
            const isSelected = selected.some((s) => s.menuItemId === item._id);
            return (
              <button
                key={item._id}
                onClick={() => toggleItem(item)}
                className={`flex w-full items-center justify-between rounded-xl border-2 px-4 py-3 text-left transition ${
                  isSelected ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:bg-gray-50'
                }`}
              >
                <div className="flex items-center gap-3">
                  <span className={`h-2.5 w-2.5 rounded-full ${item.isVeg ? 'bg-green-500' : 'bg-red-500'}`} />
                  <span className="text-sm font-medium text-gray-800">{item.name}</span>
                </div>
                {isSelected && (
                  <span className="text-primary-600 text-lg font-bold">✓</span>
                )}
              </button>
            );
          })}
          {items.length === 0 && (
            <p className="py-8 text-center text-sm text-gray-400">No items in this category</p>
          )}
        </div>

        <div className="px-5 pt-4">
          <div className="flex items-center justify-between mb-3">
            <span className="text-lg font-bold text-gray-900">₹{template.price}</span>
            {template.savings > 0 && (
              <span className="text-sm font-semibold text-green-600">Save ₹{template.savings}</span>
            )}
          </div>
          <div className="flex gap-3">
            {currentStep > 0 && (
              <button
                onClick={() => setCurrentStep((i) => i - 1)}
                className="flex-1 rounded-xl border-2 border-gray-200 py-3 text-sm font-semibold text-gray-600"
              >
                Back
              </button>
            )}
            <button
              onClick={handleNext}
              disabled={!canProceed}
              className="flex-1 rounded-xl bg-primary-600 py-3 text-sm font-bold text-white disabled:opacity-40"
            >
              {isLastStep ? 'Add to Cart' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
