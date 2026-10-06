import { useEffect, useState } from 'react';

import GroupMembersPanel from '../../components/chain/GroupMembersPanel.jsx';
import ChangePasswordCard from '../../components/group/ChangePasswordCard.jsx';
import ChainOwnersList from '../../components/group/ChainOwnersList.jsx';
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
  // The presets come down with the branches and are handed to the editor. The
  // editor's own fallback is a superadmin-only endpoint that 403s for an owner,
  // and the failure was swallowed — picking "CFO" simply did nothing.
  const [presets, setPresets] = useState(null);
  const [owners, setOwners] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getGroupTeamMeta()
      .then((d) => { setBranches(d.branches || []); setPresets(d.presets || null); setOwners(d.owners || []); })
      .catch(() => setError('Could not load your chain details.'));
  }, []);

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <header className="mb-4">
        <h1 className="text-lg font-semibold text-gray-900">Team</h1>
        <p className="text-sm text-gray-500">
          The people who can sign in to your chain console. Owners can add or remove them.
        </p>
      </header>
      {error && <p className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <ChainOwnersList owners={owners} />
      <GroupMembersPanel basePath="/group" branches={branches} presets={presets} />
      <div className="mt-6">
        <ChangePasswordCard />
      </div>
    </div>
  );
}
