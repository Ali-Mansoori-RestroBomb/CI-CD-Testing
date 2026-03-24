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
  restaurantName,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <div className="h-10 w-10 animate-spin rounded-full border-3 border-primary-600 border-t-transparent" />
        <p className="text-sm text-gray-400">Loading menu...</p>
      </div>
    );
  }

  if (!flowData) return null;

  const isRoot = currentNodeId === null;
  const isLeaf = currentNode?.items != null;

  // Build breadcrumb trail
  const breadcrumb = [];
  if (!isRoot) {
    for (const hId of history) {
      if (hId) {
        const n = nodeMap.get(hId);
        if (n) breadcrumb.push({ id: hId, label: n.label });
      }
    }
    if (currentNode) breadcrumb.push({ id: currentNodeId, label: currentNode.label });
  }

  return (
    <div className="flex min-h-[60vh] flex-col pb-14">
      {/* Header */}
      {isRoot ? (
        <div className="px-4 pb-1 pt-6">
          <p className="text-sm font-medium text-primary-600 mb-1">
            {restaurantName || 'Our Menu'}
          </p>
          <h2 className="text-2xl font-extrabold text-gray-900">
            What are you craving?
          </h2>
          <p className="mt-1 text-sm text-gray-400">
            Tap a category to explore
          </p>
        </div>
      ) : (
        <div className="px-4 pb-1 pt-4">
          {/* Breadcrumb */}
          <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-2 flex-wrap">
            <button
              type="button"
              onClick={() => { setCurrentNodeId(null); setHistory([]); }}
              className="hover:text-primary-600 transition"
            >
              Home
            </button>
            {breadcrumb.map((b, i) => (
              <span key={b.id} className="flex items-center gap-1.5">
                <span>/</span>
                {i < breadcrumb.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentNodeId(b.id);
                      setHistory((h) => h.slice(0, h.indexOf(b.id) + 1));
                    }}
                    className="hover:text-primary-600 transition"
                  >
                    {b.label}
                  </button>
                ) : (
                  <span className="font-semibold text-gray-700">{b.label}</span>
                )}
              </span>
            ))}
          </div>

          {/* Back + title */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={goBack}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 text-gray-600 hover:bg-gray-200 transition shrink-0"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h2 className="text-xl font-extrabold text-gray-900">
              {currentNode?.label}
            </h2>
          </div>
        </div>
      )}

      {/* Level content */}
      <div className="flex-1 mt-2">
        <GuidedFlowLevel
          node={displayNode}
          nodes={flowData.nodes}
          onNavigate={handleNavigate}
          onAddToCart={handleAddItem}
          onDetailOpen={onDetailOpen}
        />
      </div>

      {/* Bottom actions */}
      <div className="sticky bottom-14 z-10 border-t border-gray-100 bg-white/95 backdrop-blur-sm px-4 py-2.5">
        <div className="flex items-center justify-center gap-3">
          {planFeatures?.mood && showAiChat && (
            <button
              type="button"
              onClick={showAiChat}
              className="flex items-center gap-1.5 rounded-full bg-primary-50 px-4 py-2 text-sm font-semibold text-primary-700 transition hover:bg-primary-100"
            >
              <span className="text-base">💬</span>
              Not sure? Ask me
            </button>
          )}
          <button
            type="button"
            onClick={onSkip}
            className="flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-600 transition hover:bg-gray-50"
          >
            <span className="text-base">📋</span>
            Full menu
          </button>
        </div>
      </div>
    </div>
  );
}
