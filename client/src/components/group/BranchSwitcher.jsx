import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { getGroupMe, enterBranchApi } from '../../api/group.js';

/**
 * Every branch the signed-in chain identity can enter.
 *
 * The chain owner gets the whole group. A chain member is narrowed to the
 * branches on their own grant — /group/me returns the whole chain for both,
 * and offering a member a branch they cannot enter only ends in a silent 403.
 * Exported for tests.
 */
export function switchableBranches(data) {
  const all = data?.branches || [];
  const scope = data?.member?.branches;
  if (!Array.isArray(scope)) return all;
  const allowed = new Set(scope.map(String));
  return all.filter((b) => allowed.has(String(b.restaurantId)));
}

export default function BranchSwitcher({ onOpenChange }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  // The banner raises its own stacking level while this list is open — see
  // GroupBanner. Without that, the Ask bar (same z-20, later in the DOM)
  // painted over the top of the list and the chain owner saw only the last
  // two outlets (9T-10).
  useEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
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
        setBranches(switchableBranches(data));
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
        <div className="absolute right-0 z-50 mt-1 max-h-[60vh] w-56 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-lg">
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
