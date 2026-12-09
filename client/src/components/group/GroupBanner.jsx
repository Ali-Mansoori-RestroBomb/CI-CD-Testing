import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { resumeGroupApi } from '../../api/group.js';
import BranchSwitcher from './BranchSwitcher.jsx';

export default function GroupBanner() {
  const navigate = useNavigate();
  const activeBranch = useAuthStore((s) => s.activeBranch);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  // z-20 is the same level as the Ask bar that renders right after this
  // banner, and equal z-index resolves by DOM order — so the Ask bar covered
  // the top of the branch list (9T-10). Lift the banner only while the list
  // is open: a permanent z-30+ would paint it over the fixed z-30 mobile app
  // bar as the page scrolls.
  const [switcherOpen, setSwitcherOpen] = useState(false);
  if (!activeBranch) return null;

  const onBack = async () => {
    setBusy(true); setErr('');
    try {
      const { user } = await resumeGroupApi();
      useAuthStore.getState().backToGroup(user);
      navigate('/group'); // only navigate on success — otherwise the group guard bounces to /login
    } catch (e) {
      setErr('Couldn’t return to the group. Try again.');
      setBusy(false);
    }
  };

  return (
    <div className={`sticky top-0 ${switcherOpen ? 'z-40' : 'z-20'} flex flex-wrap items-center justify-between gap-2 border-b border-primary-100 bg-primary-50 px-4 py-2 text-sm`}>
      <span className="text-primary-800">
        Viewing <span className="font-semibold">{activeBranch.name}</span> · Group account
        {activeBranch.access === 'view' && (
          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
            View only
          </span>
        )}
      </span>
      <div className="flex items-center gap-2">
        {err && <span className="text-xs font-medium text-danger-600">{err}</span>}
        <BranchSwitcher onOpenChange={setSwitcherOpen} />
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-100 disabled:opacity-50"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
          </svg>
          Back to group
        </button>
      </div>
    </div>
  );
}
