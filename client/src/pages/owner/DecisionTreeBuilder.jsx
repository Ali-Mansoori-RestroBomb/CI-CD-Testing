import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import { hasPlanFeature } from '../../config/plans.js';

const emptyNode = () => ({
  id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  question: '',
  options: [
    { label: '', nextNodeId: null, categories: [] },
    { label: '', nextNodeId: null, categories: [] },
  ],
});

export default function DecisionTreeBuilder() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [restaurant, setRestaurant] = useState(null);
  const [gateLoading, setGateLoading] = useState(true);
  const [mode, setMode] = useState('direct');
  const [tree, setTree] = useState([emptyNode()]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const fetchData = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const [flowRes, catRes] = await Promise.all([
        axios.get('/restaurants/me/ordering-flow'),
        axios.get(`/restaurants/${restaurantId}/menu/categories`).catch(() => ({ data: [] })),
      ]);
      const flow = flowRes.data;
      if (flow.mode) setMode(flow.mode);
      if (flow.decisionTree?.length) setTree(flow.decisionTree);
      setCategories(Array.isArray(catRes.data) ? catRes.data : []);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    setGateLoading(true);
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setGateLoading(false));
  }, []);

  useEffect(() => {
    if (restaurant && hasPlanFeature(restaurant, 'decisionTree')) {
      fetchData();
    } else if (restaurant) {
      setLoading(false);
    }
  }, [restaurant, fetchData]);

  const updateNode = (nodeIdx, field, value) => {
    setTree((prev) => prev.map((n, i) => i === nodeIdx ? { ...n, [field]: value } : n));
  };

  const updateOption = (nodeIdx, optIdx, field, value) => {
    setTree((prev) => prev.map((n, i) => {
      if (i !== nodeIdx) return n;
      const options = n.options.map((o, j) => j === optIdx ? { ...o, [field]: value } : o);
      return { ...n, options };
    }));
  };

  const addOption = (nodeIdx) => {
    setTree((prev) => prev.map((n, i) => {
      if (i !== nodeIdx) return n;
      return { ...n, options: [...n.options, { label: '', nextNodeId: null, categories: [] }] };
    }));
  };

  const removeOption = (nodeIdx, optIdx) => {
    setTree((prev) => prev.map((n, i) => {
      if (i !== nodeIdx) return n;
      return { ...n, options: n.options.filter((_, j) => j !== optIdx) };
    }));
  };

  const addNode = () => setTree((prev) => [...prev, emptyNode()]);

  const removeNode = (nodeIdx) => {
    const nodeId = tree[nodeIdx]?.id;
    setTree((prev) => {
      const filtered = prev.filter((_, i) => i !== nodeIdx);
      return filtered.map((n) => ({
        ...n,
        options: n.options.map((o) => o.nextNodeId === nodeId ? { ...o, nextNodeId: null } : o),
      }));
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await axios.put('/restaurants/me/ordering-flow', {
        mode,
        decisionTree: mode === 'guided' ? tree : undefined,
      });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const getDepth = (nodeId, visited = new Set()) => {
    if (!nodeId || visited.has(nodeId)) return 0;
    visited.add(nodeId);
    const node = tree.find((n) => n.id === nodeId);
    if (!node) return 0;
    let max = 0;
    for (const opt of node.options) {
      if (opt.nextNodeId) max = Math.max(max, 1 + getDepth(opt.nextNodeId, visited));
    }
    return max;
  };
  const treeDepth = tree.length > 0 ? getDepth(tree[0]?.id) : 0;

  if (gateLoading) return <div className="p-8 text-gray-500">Loading…</div>;

  if (restaurant && !hasPlanFeature(restaurant, 'decisionTree')) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <PageHeader title="Ordering Flow" description="Direct menu or guided decision tree for customers." />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade your plan to customize the guided ordering flow.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade.</p>
        </Card>
      </div>
    );
  }

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  return (
    <div className="mx-auto max-w-4xl p-6">
      <PageHeader title="Ordering Flow" description="Choose direct menu or guided decision tree" />

      <div className="mt-6 flex gap-4">
        <button
          onClick={() => setMode('direct')}
          className={`rounded-xl px-6 py-3 text-sm font-semibold transition ${mode === 'direct' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}
        >
          Direct Menu
        </button>
        <button
          onClick={() => setMode('guided')}
          className={`rounded-xl px-6 py-3 text-sm font-semibold transition ${mode === 'guided' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}
        >
          Guided Flow
        </button>
      </div>

      {mode === 'guided' && (
        <div className="mt-6 space-y-6">
          {treeDepth > 3 && (
            <p className="text-sm text-yellow-600 font-medium">Tip: Fewer steps = faster orders. Current depth: {treeDepth}</p>
          )}
          {tree.map((node, nodeIdx) => (
            <div key={node.id} className="rounded-xl border bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <span className="text-xs font-mono text-gray-400">Q{nodeIdx + 1}</span>
                {nodeIdx > 0 && (
                  <button onClick={() => removeNode(nodeIdx)} className="text-xs text-red-500 hover:underline">Remove</button>
                )}
              </div>
              <input
                placeholder="Question (e.g. What are you in the mood for?)"
                value={node.question}
                onChange={(e) => updateNode(nodeIdx, 'question', e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm mb-4"
              />
              <div className="space-y-3">
                {node.options.map((opt, optIdx) => (
                  <div key={optIdx} className="flex flex-wrap items-center gap-3 rounded-lg bg-gray-50 p-3">
                    <input
                      placeholder="Option label"
                      value={opt.label}
                      onChange={(e) => updateOption(nodeIdx, optIdx, 'label', e.target.value)}
                      className="flex-1 min-w-[200px] rounded border px-2 py-1.5 text-sm"
                    />
                    <select
                      value={opt.nextNodeId || ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        updateOption(nodeIdx, optIdx, 'nextNodeId', val);
                        if (val) updateOption(nodeIdx, optIdx, 'categories', []);
                      }}
                      className="rounded border px-2 py-1.5 text-sm"
                    >
                      <option value="">→ Show categories</option>
                      {tree.filter((n) => n.id !== node.id).map((n, i) => (
                        <option key={n.id} value={n.id}>→ Q{tree.indexOf(n) + 1}: {n.question || '(empty)'}</option>
                      ))}
                    </select>
                    {!opt.nextNodeId && (
                      <select
                        multiple
                        value={opt.categories || []}
                        onChange={(e) => updateOption(nodeIdx, optIdx, 'categories',
                          [...e.target.selectedOptions].map((o) => o.value))}
                        className="min-h-[60px] rounded border px-2 py-1 text-sm"
                      >
                        {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    )}
                    {node.options.length > 2 && (
                      <button onClick={() => removeOption(nodeIdx, optIdx)} className="text-xs text-red-500">×</button>
                    )}
                  </div>
                ))}
              </div>
              <button onClick={() => addOption(nodeIdx)} className="mt-2 text-xs text-primary-600 hover:underline">+ Add option</button>
            </div>
          ))}
          <button onClick={addNode} className="text-sm font-medium text-primary-600 hover:underline">+ Add question</button>
        </div>
      )}

      {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
      {saved && <p className="mt-4 text-sm text-green-600">Saved successfully!</p>}

      <div className="mt-6">
        <button
          onClick={handleSave}
          disabled={saving}
          className="rounded-xl bg-primary-600 px-8 py-3 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Flow'}
        </button>
      </div>
    </div>
  );
}
