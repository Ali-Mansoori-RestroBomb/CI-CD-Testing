import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore.js';
import { resumeGroupApi } from '../../api/group.js';
import BranchSwitcher from './BranchSwitcher.jsx';

export default function GroupBanner() {
  const navigate = useNavigate();
  const activeBranch = useAuthStore((s) => s.activeBranch);
  if (!activeBranch) return null;

  const onBack = async () => {
    try {
      const { user } = await resumeGroupApi();
      useAuthStore.getState().backToGroup(user);
    } finally {
      navigate('/group');
    }
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-primary-50 px-4 py-2 text-sm">
      <span className="text-primary-800">
        Viewing <span className="font-semibold">{activeBranch.name}</span> · Group account
        {activeBranch.access === 'view' && (
          <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
            View only
          </span>
        )}
      </span>
      <div className="flex items-center gap-2">
        <BranchSwitcher />
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-100"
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
