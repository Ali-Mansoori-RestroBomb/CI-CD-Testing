import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';

export default function DecisionTreeView({ restaurantId, onCategoriesSelected, onSkip }) {
  const [tree, setTree] = useState([]);
  const [currentNodeId, setCurrentNodeId] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/ordering-flow`);
        if (res.data?.mode === 'guided' && res.data.decisionTree?.length) {
          setTree(res.data.decisionTree);
          setCurrentNodeId(res.data.decisionTree[0].id);
        } else {
          onSkip?.();
        }
      } catch {
        onSkip?.();
      } finally {
        setLoading(false);
      }
    })();
  }, [restaurantId, onSkip]);

  const nodeMap = Object.fromEntries(tree.map((n) => [n.id, n]));
  const currentNode = currentNodeId ? nodeMap[currentNodeId] : null;

  const handleOption = useCallback(
    (opt) => {
      if (restaurantId && currentNodeId) {
        api
          .post(`/public/restaurants/${restaurantId}/tree-analytics`, {
            events: [{
              nodeId: currentNodeId,
              selectedLabel: opt.label,
              optionLabel: opt.label,
              timestamp: new Date().toISOString(),
            }],
          })
          .catch(() => {});
      }
      if (opt.nextNodeId && nodeMap[opt.nextNodeId]) {
        setHistory((h) => [...h, currentNodeId]);
        setCurrentNodeId(opt.nextNodeId);
      } else if (opt.categories?.length > 0) {
        onCategoriesSelected(opt.categories);
      }
    },
    [currentNodeId, nodeMap, onCategoriesSelected, restaurantId]
  );

  const goBack = () => {
    if (history.length > 0) {
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setCurrentNodeId(prev);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-gray-400">Loading...</p>
      </div>
    );
  }

  if (!currentNode) return null;

  return (
    <div className="flex min-h-[50vh] flex-col items-center justify-center px-4 py-8">
      <h2 className="text-xl font-bold text-gray-800 text-center mb-6">{currentNode.question}</h2>

      <div className="w-full max-w-sm space-y-3">
        {currentNode.options.map((opt, i) => (
          <button
            key={i}
            onClick={() => handleOption(opt)}
            className="w-full rounded-2xl border-2 border-gray-200 bg-white px-5 py-4 text-left text-base font-medium text-gray-700 shadow-sm hover:border-primary-400 hover:bg-primary-50 transition"
          >
            {opt.label}
          </button>
        ))}
      </div>

      <div className="mt-6 flex gap-4">
        {history.length > 0 && (
          <button onClick={goBack} className="text-sm text-gray-500 hover:underline">
            ← Back
          </button>
        )}
        <button onClick={onSkip} className="text-sm text-primary-600 hover:underline">
          Show full menu
        </button>
      </div>
    </div>
  );
}
