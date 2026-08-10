import { Fragment, useCallback, useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import GroupMemberEditor from './GroupMemberEditor.jsx';
import MemberHistory from './MemberHistory.jsx';

function IconUsers(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function IconClock(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}

/**
 * The chain's executives, on the superadmin group detail.
 *
 * Deactivating asks for confirmation INLINE rather than through
 * window.confirm: a browser dialog blocks every subsequent event, which
 * wedges automated checks and is easy to dismiss by reflex.
 *
 * @param basePath where the member routes live. Superadmin scopes by group id
 *   in the URL; the chain console takes it from the token, so its base is just
 *   '/group'. One component, two mounts — a second copy would drift.
 */
export default function GroupMembersPanel({ groupId, branches = [], basePath, presets }) {
  const root = basePath || `/superadmin/groups/${groupId}`;
  // The history route exists only on the chain console — /group/history is
  // owner-only and 403s a superadmin token. Rendering the button on the admin
  // console would ship a control that cannot work; a superadmin history view
  // would need its own route, which is not in this slice.
  const isChainConsole = root === '/group';
  const [members, setMembers] = useState([]);
  const [editing, setEditing] = useState(null);   // member object, or 'new'
  const [confirming, setConfirming] = useState(null); // member _id
  const [historyFor, setHistoryFor] = useState(null); // member _id whose history row is open
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`${root}/members`);
      setMembers(data.members || []);
    } catch {
      setError('Could not load chain members.');
    }
  }, [root]);

  useEffect(() => { load(); }, [load]);

  const deactivate = async (id) => {
    try {
      await axios.delete(`${root}/members/${id}`);
      setConfirming(null);
      load();
    } catch {
      setError('Could not deactivate that member.');
    }
  };

  const reactivate = async (id) => {
    try {
      await axios.post(`${root}/members/${id}/reactivate`);
      load();
    } catch {
      setError('Could not reactivate that member.');
    }
  };

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 flex items-center gap-1.5">
          <IconUsers className="h-4 w-4" /> Chain team ({members.length})
        </h3>
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="px-3 py-1.5 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600"
        >
          Add member
        </button>
      </div>

      {error && <p className="text-sm text-red-600 mb-2">{error}</p>}

      {members.length === 0 ? (
        <p className="text-sm text-neutral-400">No chain executives yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
            <thead className="bg-neutral-50 dark:bg-neutral-800/50">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Name</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Title</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Sign-in</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Branches</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Status</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {members.map((m) => (
                <Fragment key={m._id}>
                <tr>
                  <td className="px-4 py-2 font-medium text-neutral-900 dark:text-neutral-100">{m.name}</td>
                  <td className="px-4 py-2 text-neutral-500">{m.title}</td>
                  <td className="px-4 py-2 text-neutral-500">{m.email || m.phone}</td>
                  <td className="px-4 py-2 text-neutral-500">{(m.branches || []).length}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-xs ${
                        m.isActive
                          ? 'bg-green-500/10 text-green-600'
                          : 'bg-neutral-500/10 text-neutral-500'
                      }`}
                    >
                      {m.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => setEditing(m)}
                      className="text-sm text-orange-600 hover:text-orange-700 mr-3"
                    >
                      Edit
                    </button>
                    {isChainConsole && (
                    <button
                      type="button"
                      onClick={() => setHistoryFor((id) => (id === m._id ? null : m._id))}
                      className="text-sm text-neutral-500 hover:text-neutral-700 mr-3 inline-flex items-center gap-1"
                    >
                      <IconClock className="h-3.5 w-3.5" />
                      {historyFor === m._id ? 'Hide history' : 'History'}
                    </button>
                    )}
                    {confirming === m._id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => deactivate(m._id)}
                          className="text-sm text-red-500 hover:text-red-600 mr-2"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className="text-sm text-neutral-500"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      m.isActive && (
                        <button
                          type="button"
                          onClick={() => setConfirming(m._id)}
                          className="text-sm text-red-500 hover:text-red-600"
                        >
                          Deactivate
                        </button>
                      )
                    )}
                    {!m.isActive && (
                      <button
                        type="button"
                        onClick={() => reactivate(m._id)}
                        className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                      >
                        Reactivate
                      </button>
                    )}
                  </td>
                </tr>
                {historyFor === m._id && (
                  <tr>
                    <td colSpan={6} className="bg-neutral-50 px-4 py-3 dark:bg-neutral-900/40">
                      <MemberHistory memberId={m._id} branches={branches} />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <GroupMemberEditor
          groupId={groupId}
          branches={branches}
          member={editing === 'new' ? null : editing}
          onSaved={() => { setEditing(null); load(); }}
          onCancel={() => setEditing(null)}
          basePath={basePath}
          presets={presets}
        />
      )}
    </div>
  );
}
