import { useEffect, useState } from 'react';

import MemberHistory from '../../components/chain/MemberHistory.jsx';
import { getGroupTeamMeta } from '../../api/group.js';

/**
 * The chain-wide history: every access change and every approval, across
 * every executive. Owner-only, same as Team — the record of who holds power
 * belongs to the person who grants it.
 *
 * `branches` is fetched here (not inside MemberHistory) purely to label money
 * rows with a branch name instead of a bare id; MemberHistory's only network
 * dependency stays `GET /group/history`.
 */
export default function GroupHistoryPage() {
  const [branches, setBranches] = useState([]);

  useEffect(() => {
    getGroupTeamMeta()
      .then((d) => setBranches(d?.branches || []))
      .catch(() => {});
  }, []);

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <header className="mb-4">
        <h1 className="text-lg font-semibold text-gray-900">History</h1>
        <p className="text-sm text-gray-500">
          Every change to who can sign in, and every approval they made.
        </p>
      </header>
      <MemberHistory branches={branches} />
    </div>
  );
}
