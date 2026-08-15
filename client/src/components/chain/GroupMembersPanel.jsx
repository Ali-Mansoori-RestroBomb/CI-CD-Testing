import { Fragment, useCallback, useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import GroupMemberEditor from './GroupMemberEditor.jsx';
import MemberHistory from './MemberHistory.jsx';
import { accessAreas, canApproveExpenses, branchLabels } from './accessSummary.js';

/**
 * The chain's executives.
 *
 * ── Light only, deliberately ────────────────────────────────────────────────
 * This file used to carry `dark:` variants, inherited from GroupsPage. Tailwind
 * here has no `darkMode` key, so it defaults to `media` — those variants fire
 * from the visitor's OS setting. Both shells (GroupLayout, SuperadminLayout)
 * are hard light, so on a dark-mode machine the panel rendered white text on
 * white and a black header bar inside a light page. Matching the shell is the
 * fix; a real dark mode would have to start at the shell, not one table.
 *
 * Palette matches GroupLayout: gray-* surfaces, primary-* accent.
 *
 * @param basePath where the member routes live. Superadmin scopes by group id
 *   in the URL; the chain console takes it from the token, so its base is just
 *   '/group'. One component, two mounts — a second copy would drift.
 */

function IconUsers(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9.5" cy="7" r="3.5" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.5a4 4 0 0 1 0 7" />
    </svg>
  );
}

function IconClock(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}

function IconPlus(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

/** Initials, so a list of people reads as people. */
function Avatar({ name, email, muted }) {
  const source = (name || email || '?').trim();
  const initials = source.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
        muted ? 'bg-gray-100 text-gray-400' : 'bg-primary-50 text-primary-700'
      }`}
    >
      {initials}
    </span>
  );
}

/**
 * One granted area.
 *
 * `full` is a solid chip, partial is outlined. The earlier version appended a
 * bare "·" to mean partial, which read as a typo rather than a distinction —
 * and leaned on colour alone, which rule §1 `color-not-only` forbids.
 */
function AreaChip({ label, full }) {
  return full ? (
    <span className="inline-flex items-center rounded-md bg-primary-50 px-2 py-1 text-xs font-medium text-primary-700">
      {label}
    </span>
  ) : (
    <span
      title={`Part of ${label}`}
      className="inline-flex items-center rounded-md border border-dashed border-gray-300 px-2 py-1 text-xs font-medium text-gray-600"
    >
      {label} <span className="ml-1 font-normal text-gray-400">part</span>
    </span>
  );
}

const BTN =
  'inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium ' +
  'transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2';

export default function GroupMembersPanel({ groupId, branches = [], basePath, presets }) {
  const root = basePath || `/superadmin/groups/${groupId}`;
  // The history route exists only on the chain console — /group/history is
  // owner-only and 403s a superadmin token. Rendering the button on the admin
  // console would ship a control that cannot work.
  const isChainConsole = root === '/group';
  const [members, setMembers] = useState([]);
  const [editing, setEditing] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const [error, setError] = useState('');
  // Distinct from "loaded and empty" — otherwise the moment before the fetch
  // returns reads as "you have no executives", a different and more alarming
  // statement.
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const { data } = await axios.get(`${root}/members`);
      setMembers(data.members || []);
    } catch {
      setError('Could not load your team.');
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
      setError('Could not deactivate that person.');
    }
  };

  const reactivate = async (id) => {
    try {
      await axios.post(`${root}/members/${id}/reactivate`);
      load();
    } catch {
      setError('Could not reactivate that person.');
    }
  };

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-gray-700">
          <IconUsers className="h-4 w-4 text-gray-400" />
          Chain team
          {!loading && members.length > 0 && (
            <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
              {members.length}
            </span>
          )}
        </h2>
        {(!loading && members.length > 0) && (
          <button
            type="button"
            onClick={() => setEditing('new')}
            className={`${BTN} bg-primary-600 text-white hover:bg-primary-700 focus-visible:ring-primary-500`}
          >
            <IconPlus className="h-4 w-4" aria-hidden="true" />
            Add member
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {loading ? (
        <div className="space-y-px overflow-hidden rounded-lg border border-gray-200 bg-gray-100" aria-busy="true" aria-label="Loading team">
          {[0, 1].map((i) => (
            <div key={i} className="flex items-center gap-3 bg-white px-4 py-4">
              <div className="h-9 w-9 animate-pulse rounded-full bg-gray-200" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-40 animate-pulse rounded bg-gray-200" />
                <div className="h-2.5 w-56 animate-pulse rounded bg-gray-100" />
              </div>
            </div>
          ))}
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-300 bg-white px-6 py-12 text-center">
          <IconUsers className="mx-auto h-9 w-9 text-gray-300" />
          <p className="mt-3 text-base font-semibold text-gray-900">No one on your team yet</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-gray-500">
            Give your CFO, CMO or operations lead their own sign-in, with access to only the parts of the
            chain they need. You stay the only person who can add or remove them.
          </p>
          <button
            type="button"
            onClick={() => setEditing('new')}
            className={`${BTN} mt-5 bg-primary-600 px-4 text-white hover:bg-primary-700 focus-visible:ring-primary-500`}
          >
            <IconPlus className="h-4 w-4" aria-hidden="true" />
            Add your first person
          </button>
        </div>
      ) : (
        <ul className="space-y-px overflow-hidden rounded-lg border border-gray-200 bg-gray-100">
          {members.map((m) => {
            const areas = accessAreas(m.permissions);
            const bl = branchLabels(m.branches, branches);
            const open = historyFor === m._id;
            return (
              <Fragment key={m._id}>
                <li className="bg-white">
                  <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:gap-4">
                    <Avatar name={m.name} email={m.email} muted={!m.isActive} />

                    {/* Identity */}
                    <div className="min-w-0 sm:w-56 sm:shrink-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={`font-semibold ${m.isActive ? 'text-gray-900' : 'text-gray-500'}`}>
                          {m.name || 'Unnamed'}
                        </span>
                        {m.title && (
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-gray-600">
                            {m.title}
                          </span>
                        )}
                        {!m.isActive && (
                          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-500">
                            Deactivated
                          </span>
                        )}
                      </div>
                      <p className="mt-1 truncate text-sm text-gray-500" title={m.email || m.phone}>
                        {m.email || m.phone}
                      </p>
                    </div>

                    {/* What they can actually do — the question this screen exists to answer. */}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {areas.length === 0 ? (
                          <span className="text-sm text-gray-400">No access yet</span>
                        ) : (
                          areas.map((a) => <AreaChip key={a.key} label={a.label} full={a.full} />)
                        )}
                        {canApproveExpenses(m.permissions) && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800 ring-1 ring-inset ring-amber-200">
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-3 w-3" aria-hidden="true">
                              <path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            Approves expenses
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-gray-500">
                        <span className="font-medium text-gray-600">Branches:</span>{' '}
                        {bl.length === 0 ? (
                          <span className="text-gray-400">none — chain console only</span>
                        ) : (
                          bl.map((b, i) => (
                            <span key={b.id}>
                              {i > 0 && ', '}
                              <span className="text-gray-700">{b.name}</span>
                              {b.viewOnly && <span className="text-gray-400"> (view)</span>}
                            </span>
                          ))
                        )}
                      </p>
                    </div>

                    {/* Actions — safe on the left, destructive fenced off on the right. */}
                    <div className="flex shrink-0 items-center gap-1 sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setEditing(m)}
                        aria-label={`Edit access for ${m.name || m.email}`}
                        className={`${BTN} text-primary-700 hover:bg-primary-50 focus-visible:ring-primary-500`}
                      >
                        Edit
                      </button>
                      {isChainConsole && (
                        <button
                          type="button"
                          onClick={() => setHistoryFor((id) => (id === m._id ? null : m._id))}
                          aria-expanded={open}
                          aria-label={`${open ? 'Hide' : 'Show'} history for ${m.name || m.email}`}
                          className={`${BTN} text-gray-600 hover:bg-gray-100 focus-visible:ring-gray-400`}
                        >
                          <IconClock className="h-3.5 w-3.5" aria-hidden="true" />
                          History
                        </button>
                      )}
                      <span aria-hidden="true" className="mx-1 h-5 w-px bg-gray-200" />
                      {m.isActive ? (
                        <button
                          type="button"
                          onClick={() => setConfirming(m._id)}
                          aria-label={`Deactivate ${m.name || m.email}`}
                          className={`${BTN} text-red-700 hover:bg-red-50 focus-visible:ring-red-500`}
                        >
                          Deactivate
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => reactivate(m._id)}
                          aria-label={`Reactivate ${m.name || m.email}`}
                          className={`${BTN} border border-gray-300 text-gray-700 hover:bg-gray-50 focus-visible:ring-gray-400`}
                        >
                          Reactivate
                        </button>
                      )}
                    </div>
                  </div>

                  {confirming === m._id && (
                    <div className="border-t border-red-200 bg-red-50 px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        {/* Names the person and states the consequence. "Confirm /
                            Cancel" with no subject is how the wrong person goes. */}
                        <p className="text-sm text-red-800">
                          Deactivate <strong>{m.name || m.email}</strong>? They are signed out of every device
                          immediately and cannot sign back in. Their history is kept and you can reactivate
                          them any time.
                        </p>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirming(null)}
                            className={`${BTN} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 focus-visible:ring-gray-400`}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => deactivate(m._id)}
                            className={`${BTN} bg-red-600 text-white hover:bg-red-700 focus-visible:ring-red-500`}
                          >
                            Yes, deactivate
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {open && (
                    <div className="border-t border-gray-200 bg-gray-50 px-4 py-3">
                      <MemberHistory memberId={m._id} branches={branches} />
                    </div>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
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
    </section>
  );
}
