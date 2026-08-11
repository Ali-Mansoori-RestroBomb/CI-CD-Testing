import { Fragment, useCallback, useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import GroupMemberEditor from './GroupMemberEditor.jsx';
import MemberHistory from './MemberHistory.jsx';
import { accessAreas, canApproveExpenses, branchLabels } from './accessSummary.js';

/** Shared so a 'safe' and a 'destructive' action are never the same weight. */
const ACTION_BTN =
  'inline-flex min-h-[36px] items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium ' +
  'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 cursor-pointer';

function Chip({ children, tone = 'neutral', title }) {
  const tones = {
    neutral: 'bg-neutral-500/10 text-neutral-600 dark:text-neutral-300',
    strong: 'bg-orange-500/10 text-orange-700 dark:text-orange-400',
    money: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    view: 'bg-neutral-500/10 text-neutral-500',
  };
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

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
  // Distinct from "loaded and empty". Without it, the moment before the fetch
  // returns renders identically to "you have no executives", which is a
  // different and much more alarming statement.
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`${root}/members`);
      setMembers(data.members || []);
    } catch {
      setError('Could not load chain members.');
    } finally {
      setLoading(false);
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

      {error && (
        <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-400">
          {error}
        </p>
      )}

      {loading ? (
        // Reserves the row height so the table does not jump when data lands.
        <div className="rounded-lg border border-neutral-200 p-4 dark:border-neutral-800" aria-busy="true" aria-label="Loading chain team">
          {[0, 1, 2].map((i) => (
            <div key={i} className="mb-3 flex items-center gap-3 last:mb-0">
              <div className="h-9 w-9 animate-pulse rounded-full bg-neutral-200 dark:bg-neutral-800" />
              <div className="flex-1 space-y-1.5">
                <div className="h-3 w-40 animate-pulse rounded bg-neutral-200 dark:bg-neutral-800" />
                <div className="h-2.5 w-64 animate-pulse rounded bg-neutral-100 dark:bg-neutral-800/60" />
              </div>
            </div>
          ))}
        </div>
      ) : members.length === 0 ? (
        /* An empty state that says what this is FOR and offers the next step,
           rather than confirming the absence and stopping there. */
        <div className="rounded-lg border border-dashed border-neutral-300 px-6 py-10 text-center dark:border-neutral-700">
          <IconUsers className="mx-auto h-8 w-8 text-neutral-300 dark:text-neutral-600" />
          <p className="mt-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">No executives yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-neutral-500">
            Give your CFO, CMO or operations lead their own sign-in, with access to only the parts of
            the chain they need. You stay the only person who can add or remove them.
          </p>
          <button
            type="button"
            onClick={() => setEditing('new')}
            className="mt-4 inline-flex min-h-[40px] cursor-pointer items-center rounded-md bg-orange-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2"
          >
            Add your first executive
          </button>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
            <thead className="bg-neutral-50 dark:bg-neutral-800/50">
              <tr>
                <th scope="col" className="px-4 py-2 text-left font-medium text-neutral-500">Person</th>
                {/* Was a COUNT of branches, which answered nothing. This screen
                    exists to say who can do what; it should say it. */}
                <th scope="col" className="px-4 py-2 text-left font-medium text-neutral-500">Can access</th>
                <th scope="col" className="px-4 py-2 text-left font-medium text-neutral-500">Branches</th>
                <th scope="col" className="px-4 py-2 text-left font-medium text-neutral-500">Status</th>
                <th scope="col" className="px-4 py-2 text-right font-medium text-neutral-500">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {members.map((m) => (
                <Fragment key={m._id}>
                <tr className={m.isActive ? '' : 'opacity-60'}>
                  {/* Name, title and sign-in in one cell: they are one identity,
                      and three columns of thin text scanned worse than one block. */}
                  <td className="px-4 py-3 align-top">
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">
                      {m.name || <span className="text-neutral-400">Unnamed</span>}
                      {m.title && <span className="ml-2 text-xs font-normal text-neutral-500">{m.title}</span>}
                    </div>
                    <div className="mt-0.5 text-xs text-neutral-500">{m.email || m.phone}</div>
                  </td>

                  <td className="px-4 py-3 align-top">
                    {(() => {
                      const areas = accessAreas(m.permissions);
                      if (!areas.length) return <span className="text-xs text-neutral-400">Nothing yet</span>;
                      return (
                        <div className="flex max-w-xs flex-wrap gap-1">
                          {areas.map((a) => (
                            <Chip key={a.key} tone={a.full ? 'strong' : 'neutral'} title={a.full ? `Full ${a.label}` : `Part of ${a.label}`}>
                              {a.label}{!a.full && <span aria-hidden="true">·</span>}
                            </Chip>
                          ))}
                          {/* Called out by name because it is the one chain power
                              that moves money. A colour alone would not say it. */}
                          {canApproveExpenses(m.permissions) && <Chip tone="money">Approves expenses</Chip>}
                        </div>
                      );
                    })()}
                  </td>

                  <td className="px-4 py-3 align-top">
                    {(() => {
                      const bl = branchLabels(m.branches, branches);
                      if (!bl.length) return <span className="text-xs text-neutral-400">None</span>;
                      return (
                        <div className="flex max-w-[14rem] flex-wrap gap-1">
                          {bl.map((b) => (
                            <Chip key={b.id} tone={b.viewOnly ? 'view' : 'neutral'} title={b.viewOnly ? 'View only' : 'Full access'}>
                              {b.name}{b.viewOnly && ' · view'}
                            </Chip>
                          ))}
                        </div>
                      );
                    })()}
                  </td>

                  <td className="px-4 py-3 align-top">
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
                  <td className="px-4 py-3 align-top text-right">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditing(m)}
                        aria-label={`Edit access for ${m.name || m.email}`}
                        className={`${ACTION_BTN} text-orange-600 hover:bg-orange-500/10 focus-visible:ring-orange-500`}
                      >
                        Edit
                      </button>

                      {isChainConsole && (
                        <button
                          type="button"
                          onClick={() => setHistoryFor((id) => (id === m._id ? null : m._id))}
                          aria-expanded={historyFor === m._id}
                          aria-label={`${historyFor === m._id ? 'Hide' : 'Show'} history for ${m.name || m.email}`}
                          className={`${ACTION_BTN} text-neutral-500 hover:bg-neutral-500/10 hover:text-neutral-700 focus-visible:ring-neutral-400 dark:hover:text-neutral-200`}
                        >
                          <IconClock className="h-3.5 w-3.5" aria-hidden="true" />
                          History
                        </button>
                      )}

                      {/* Destructive actions sit behind a divider, not inline with
                          the safe ones. Same weight for Edit and Deactivate is how
                          somebody removes their CFO by reflex. */}
                      <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-200 dark:bg-neutral-700" />

                      {m.isActive ? (
                        <button
                          type="button"
                          onClick={() => setConfirming(m._id)}
                          aria-label={`Deactivate ${m.name || m.email}`}
                          className={`${ACTION_BTN} text-red-600 hover:bg-red-500/10 focus-visible:ring-red-500`}
                        >
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => reactivate(m._id)}
                          aria-label={`Reactivate ${m.name || m.email}`}
                          className={`${ACTION_BTN} border border-neutral-300 text-neutral-700 hover:bg-neutral-50 focus-visible:ring-neutral-400 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800`}
                        >
                          Reactivate
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                {confirming === m._id && (
                  <tr>
                    <td colSpan={5} className="border-l-2 border-red-500 bg-red-50 px-4 py-3 dark:bg-red-500/10">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {/* Says WHO, and what actually happens. "Confirm / Cancel"
                            with no subject is how the wrong person gets removed. */}
                        <p className="text-sm text-red-800 dark:text-red-300">
                          Deactivate <strong>{m.name || m.email}</strong>? They will be signed out of every
                          device immediately and will not be able to sign back in. Their history is kept, and
                          you can reactivate them at any time.
                        </p>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirming(null)}
                            className={`${ACTION_BTN} border border-neutral-300 text-neutral-700 hover:bg-white focus-visible:ring-neutral-400 dark:border-neutral-600 dark:text-neutral-200`}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => deactivate(m._id)}
                            className={`${ACTION_BTN} bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500`}
                          >
                            Yes, deactivate
                          </button>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
                {historyFor === m._id && (
                  <tr>
                    <td colSpan={5} className="bg-neutral-50 px-4 py-3 dark:bg-neutral-900/40">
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
