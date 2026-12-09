import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getGroupSummary, enterBranchApi } from '../../api/group.js';
import { useAuthStore } from '../../store/authStore.js';
import BranchCard from '../../components/group/BranchCard.jsx';

export default function GroupBranches() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    getGroupSummary()
      .then((res) => {
        if (cancelled) return;
        setSummary(res);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e?.response?.data?.error || e?.message || 'Failed to load branches');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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
      <div className="flex items-center justify-center h-64">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-orange-500" />
      </div>
    );
  }

  if (error) {
    return <div className="p-6 text-sm text-red-600">{error}</div>;
  }

  const branches = summary?.branches || [];

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <h1 className="text-xl font-bold text-gray-900">Branches</h1>
      <p className="mb-4 text-sm text-gray-500">{branches.length} branches in this group</p>

      <div className="grid gap-3 sm:grid-cols-2">
        {branches.map((b) => (
          <BranchCard key={b.restaurantId} branch={b} onOpen={() => open(b)} />
        ))}
      </div>

      {branches.length === 0 ? <p className="mt-4 text-sm text-gray-400">No branches to show.</p> : null}
    </div>
  );
}
