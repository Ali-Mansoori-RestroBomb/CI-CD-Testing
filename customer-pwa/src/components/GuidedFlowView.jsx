import { useState, useEffect, useCallback } from 'react';
import { api } from '@/api.js';
import GuidedFlowLevel from './GuidedFlowLevel.jsx';

export default function GuidedFlowView({
  restaurantId,
  onAddToCart,
  onSkip,
  onDetailOpen,
  showAiChat,
  planFeatures,
}) {
  const [flowData, setFlowData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [currentNodeId, setCurrentNodeId] = useState(null);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const res = await api.get(`/public/restaurants/${restaurantId}/ordering-flow`);
        const d = res.data;
        if (
          d?.enabled === true &&
          Array.isArray(d.nodes) &&
          d.nodes.length > 0
        ) {
          setFlowData(d);
        } else {
          onSkip?.();
        }
      } catch {
        onSkip?.();
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onSkip often inline; stable tree fetch by restaurantId only
  }, [restaurantId]);

  const nodeMap = flowData
    ? new Map(flowData.nodes.map((n) => [n.id, n]))
    : new Map();

  const currentNode = currentNodeId ? nodeMap.get(currentNodeId) : null;

  const displayNode = currentNode || (flowData ? { children: flowData.rootChildren } : null);

  const handleNavigate = useCallback(
    (nodeId) => {
      if (restaurantId) {
        const targetNode = nodeMap.get(nodeId);
        api
          .post(`/public/restaurants/${restaurantId}/tree-analytics`, {
            events: [{
              nodeId: currentNodeId || 'root',
              selectedLabel: targetNode?.label || nodeId,
              timestamp: new Date().toISOString(),
            }],
          })
          .catch(() => {});
      }
      setHistory((h) => [...h, currentNodeId]);
      setCurrentNodeId(nodeId);
    },
    [currentNodeId, restaurantId, nodeMap]
  );

  const goBack = () => {
    if (history.length > 0) {
      const prev = history[history.length - 1];
      setHistory((h) => h.slice(0, -1));
      setCurrentNodeId(prev);
    }
  };

  const handleAddItem = useCallback(
    (item) => {
      onAddToCart?.(item, 1);
    },
    [onAddToCart]
  );

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  if (!flowData) return null;

  const isRoot = currentNodeId === null;

  return (
    <div className="flex min-h-[60vh] flex-col">
      {!isRoot && (
        <div className="flex items-center gap-3 px-4 pb-2 pt-4">
          <button
            type="button"
            onClick={goBack}
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 hover:bg-gray-100"
          >
            ← Back
          </button>
          {currentNode && (
            <h2 className="text-lg font-bold text-gray-800">{currentNode.label}</h2>
          )}
        </div>
      )}

      {isRoot && (
        <div className="px-4 pb-2 pt-6">
          <h2 className="text-xl font-bold text-gray-800">What are you looking for?</h2>
        </div>
      )}

      <div className="flex-1">
        <GuidedFlowLevel
          node={displayNode}
          nodes={flowData.nodes}
          onNavigate={handleNavigate}
          onAddToCart={handleAddItem}
          onDetailOpen={onDetailOpen}
        />
      </div>

      <div className="sticky bottom-0 border-t border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center justify-center gap-4">
          {planFeatures?.mood && showAiChat && (
            <button
              type="button"
              onClick={showAiChat}
              className="text-sm font-medium text-primary-600 hover:underline"
            >
              Don&apos;t know? Ask me
            </button>
          )}
          <button
            type="button"
            onClick={onSkip}
            className="text-sm font-medium text-gray-500 hover:underline"
          >
            Browse full menu
          </button>
        </div>
      </div>
    </div>
  );
}
