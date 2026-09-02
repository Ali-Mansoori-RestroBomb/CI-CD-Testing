import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { getGroupMe, enterBranchApi } from '../../api/group.js';

export default function BranchSwitcher() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState(null);
  const rootRef = useRef(null);

  useEffect(() => {
    const onOutside = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const toggleOpen = async () => {
    if (!open && !branches) {
      try {
        const data = await getGroupMe();
        setBranches(data.branches || []);
      } catch {
        setBranches([]);
      }
    }
    setOpen((o) => !o);
  };

  const onPick = async (b) => {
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
    } catch {
      // enter-branch failed — leave the user on the switcher, dropdown still shown
    } finally {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={toggleOpen}
        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-100"
      >
        Switch branch
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 w-56 rounded-md border border-gray-200 bg-white py-1 shadow-lg">
          {branches && branches.length === 0 && (
            <div className="px-3 py-2 text-xs text-gray-500">No branches</div>
          )}
          {branches?.map((b) => (
            <button
              key={b.restaurantId}
              type="button"
              onClick={() => onPick(b)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm text-gray-800 hover:bg-gray-50"
            >
              <span>{b.name}</span>
              {b.access === 'view' && (
                <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">View</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
