import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupMe, getGroupSummary, enterBranchApi } from '../../api/group.js';
import { useAuthStore } from '../../store/authStore.js';
import BranchCard from '../../components/group/BranchCard.jsx';
import ChangePasswordCard from '../../components/group/ChangePasswordCard.jsx';

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

function layoutKey() {
  const groupId = useAuthStore.getState().user?.groupId || 'anon';
  return `rb_group_layout_${groupId}`;
}

function loadLayout() {
  try {
    return JSON.parse(localStorage.getItem(layoutKey()) || '{}');
  } catch {
    return {};
  }
}

export default function GroupHome() {
  const navigate = useNavigate();
  const [me, setMe] = useState(null);
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [layout, setLayout] = useState(loadLayout);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([getGroupMe(), getGroupSummary()])
      .then(([meRes, summaryRes]) => {
        if (cancelled) return;
        setMe(meRes);
        setSummary(summaryRes);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.response?.data?.error || e?.message || 'Failed to load group data');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const sortBy = layout.sortBy || 'sales';
  const hidden = layout.hidden || [];

  const saveLayout = (next) => {
    const merged = { ...layout, ...next };
    setLayout(merged);
    try {
      localStorage.setItem(layoutKey(), JSON.stringify(merged));
    } catch {
      /* ignore */
    }
  };

  const toggleHidden = (restaurantId) => {
    const set = new Set(hidden);
    if (set.has(restaurantId)) set.delete(restaurantId);
    else set.add(restaurantId);
    saveLayout({ hidden: Array.from(set) });
  };

  const branches = useMemo(() => {
    const list = summary?.branches || [];
    const cmp = {
      sales: (a, b) => (b.sales || 0) - (a.sales || 0),
      orders: (a, b) => (b.orders || 0) - (a.orders || 0),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sortBy];
    return [...list].sort(cmp);
  }, [summary, sortBy]);

  const visibleBranches = branches.filter((b) => !hidden.includes(b.restaurantId));

  const open = async (b) => {
    try {
      const r = await enterBranchApi(b.restaurantId);
      const groupId = useAuthStore.getState().user?.groupId;
      useAuthStore.getState().enterBranchSession({
        user: { role: r.role || 'owner', restaurantId: r.restaurantId, actingAs: 'group', access: r.access, groupId, modulePerms: r.modulePerms || [] },
        restaurantId: r.restaurantId,
        name: r.branchName || b.name,
        access: r.access,
      });
      navigate('/dashboard');
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Failed to enter branch');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-orange-500" />
      </div>
    );
  }

  if (error) {
    return <div className="p-6 text-sm text-red-600">{error}</div>;
  }

  const t = summary?.totals || { sales: 0, orders: 0, avgOrderValue: 0, branchCount: 0 };
  const chainName = me?.group?.name || 'Your group';

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <h1 className="text-xl font-bold text-gray-900">{chainName}</h1>
      <p className="mb-4 text-sm text-gray-500">Today across {t.branchCount} branches</p>

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          ['Sales', money(t.sales)],
          ['Orders', t.orders],
          ['Branches', t.branchCount],
          ['Avg / order', money(t.avgOrderValue)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border border-gray-100 bg-white p-4">
            <p className="text-xs text-gray-500">{k}</p>
            <p className="mt-1 text-lg font-bold text-gray-900">{v}</p>
          </div>
        ))}
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-gray-500">Sort by</span>
        {['sales', 'orders', 'name'].map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => saveLayout({ sortBy: s })}
            className={`rounded-md px-2 py-1 text-xs font-semibold capitalize ${
              sortBy === s ? 'bg-primary-600 text-white' : 'text-gray-600 hover:bg-gray-100'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {branches.length > 1 ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-500">Show/hide</span>
          {branches.map((b) => (
            <button
              key={b.restaurantId}
              type="button"
              aria-label={`Toggle visibility for ${b.name}`}
              onClick={() => toggleHidden(b.restaurantId)}
              className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                hidden.includes(b.restaurantId)
                  ? 'border-gray-200 text-gray-400 line-through'
                  : 'border-gray-300 text-gray-700'
              }`}
            >
              {b.name}
            </button>
          ))}
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        {visibleBranches.map((b) => (
          <BranchCard key={b.restaurantId} branch={b} onOpen={() => open(b)} />
        ))}
      </div>

      {visibleBranches.length === 0 ? (
        <p className="mt-4 text-sm text-gray-400">No branches to show.</p>
      ) : null}

      <div className="mt-6 max-w-md">
        <ChangePasswordCard />
      </div>
    </div>
  );
}
