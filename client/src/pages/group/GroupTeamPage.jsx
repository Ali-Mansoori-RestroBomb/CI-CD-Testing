import { useEffect, useState } from 'react';

import GroupMembersPanel from '../../components/chain/GroupMembersPanel.jsx';
import ChangePasswordCard from '../../components/group/ChangePasswordCard.jsx';
import { getGroupTeamMeta } from '../../api/group.js';

/**
 * The chain owner's Team screen.
 *
 * Renders the same panel superadmin uses, pointed at /group instead. The
 * routes behind it are owner-only and ungrantable, so an executive who somehow
 * reaches this URL gets an empty panel and a 403 from every call — the nav
 * item is hidden from them in the first place.
 */
export default function GroupTeamPage() {
  const [branches, setBranches] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    getGroupTeamMeta()
      .then((d) => setBranches(d.branches || []))
      .catch(() => setError('Could not load your chain details.'));
  }, []);

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <header className="mb-4">
        <h1 className="text-lg font-semibold text-gray-900">Team</h1>
        <p className="text-sm text-gray-500">
          The people who can sign in to your chain console. Only you can add or remove them.
        </p>
      </header>
      {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <GroupMembersPanel basePath="/group" branches={branches} />
      <div className="mt-6">
        <ChangePasswordCard />
      </div>
    </div>
  );
}
