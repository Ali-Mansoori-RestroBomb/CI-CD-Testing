import { useEffect, useState, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import {
  listGroups,
  createGroup,
  getGroup,
  attachBranch,
  updateBranchAccess,
  detachBranch,
  resetGroupPassword,
} from '../../api/group.js';
import GroupMembersPanel from '../../components/superadmin/GroupMembersPanel.jsx';

/* ─── Icons (inline SVG, no emoji) ─────────────────────────────────── */

function IconPlus(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function IconClose(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function IconBuilding(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 21h18M6 21V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v16M9 8h1M9 12h1M9 16h1M14 8h1M14 12h1M14 16h1" />
    </svg>
  );
}

function IconKey(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="8" cy="15" r="4" />
      <path d="M10.5 12.5 19 4M17 6l2 2M14.5 8.5l2 2" />
    </svg>
  );
}

function IconTrash(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2m-9 0 1 14a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1l1-14" />
    </svg>
  );
}

function IconSearch(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

/* ─── New Chain Modal ──────────────────────────────────────────────── */

function NewChainModal({ onClose, onCreated }) {
  const [form, setForm] = useState({ name: '', ownerName: '', ownerEmail: '', ownerPhone: '', password: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await createGroup(form);
      onCreated();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to create chain');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-sm p-4" onClick={onClose}>
      <div
        className="w-full max-w-md rounded-lg bg-white dark:bg-neutral-900 shadow-xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">New chain</h2>
          <button type="button" onClick={onClose} className="text-neutral-400 hover:text-neutral-600">
            <IconClose className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Chain name</label>
            <input
              required
              value={form.name}
              onChange={set('name')}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Owner name</label>
            <input
              required
              value={form.ownerName}
              onChange={set('ownerName')}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Owner email</label>
            <input
              required
              type="email"
              value={form.ownerEmail}
              onChange={set('ownerEmail')}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Owner phone</label>
            <input
              required
              value={form.ownerPhone}
              onChange={set('ownerPhone')}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Password</label>
            <input
              required
              type="password"
              minLength={8}
              value={form.password}
              onChange={set('password')}
              className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
            />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-3 py-2 text-sm rounded-md border border-neutral-300 dark:border-neutral-700">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-3 py-2 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50"
            >
              {saving ? 'Creating…' : 'Create chain'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ─── Attach Branch control ────────────────────────────────────────── */

function AttachBranchControl({ groupId, onAttached }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(null);
  const [access, setAccess] = useState('full');
  const [error, setError] = useState('');
  const [attaching, setAttaching] = useState(false);

  useEffect(() => {
    if (!search.trim()) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timeout = setTimeout(() => {
      axios
        .get('/superadmin/restaurants', { params: { search } })
        .then(({ data }) => {
          if (!cancelled) setResults(Array.isArray(data) ? data : data?.restaurants || []);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [search]);

  const submit = async () => {
    if (!selected) return;
    setError('');
    setAttaching(true);
    try {
      await attachBranch(groupId, { restaurantId: selected._id, access });
      setSearch('');
      setResults([]);
      setSelected(null);
      onAttached();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to attach branch');
    } finally {
      setAttaching(false);
    }
  };

  return (
    <div className="rounded-md border border-neutral-200 dark:border-neutral-800 p-3 space-y-2">
      <div className="relative">
        <IconSearch className="absolute left-2.5 top-2.5 h-4 w-4 text-neutral-400" />
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSelected(null);
          }}
          placeholder="Search restaurants to attach…"
          className="w-full rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent pl-8 pr-3 py-2 text-sm"
        />
      </div>
      {loading && <p className="text-xs text-neutral-400">Searching…</p>}
      {!selected && results.length > 0 && (
        <ul className="max-h-40 overflow-auto divide-y divide-neutral-100 dark:divide-neutral-800 border border-neutral-100 dark:border-neutral-800 rounded-md">
          {results.map((r) => (
            <li key={r._id}>
              <button
                type="button"
                onClick={() => {
                  setSelected(r);
                  setResults([]);
                }}
                className="w-full text-left px-3 py-2 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-800"
              >
                {r.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{selected.name}</span>
          <select
            value={access}
            onChange={(e) => setAccess(e.target.value)}
            className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-sm"
          >
            <option value="full">Full</option>
            <option value="view">View</option>
          </select>
          <button
            type="button"
            onClick={submit}
            disabled={attaching}
            className="px-3 py-1.5 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50"
          >
            {attaching ? 'Attaching…' : 'Attach'}
          </button>
          <button type="button" onClick={() => setSelected(null)} className="text-sm text-neutral-500">
            Change
          </button>
        </div>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

/* ─── Group Detail Drawer ──────────────────────────────────────────── */

function GroupDetail({ groupId, onClose, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [resetPassword, setResetPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetOk, setResetOk] = useState(false);

  const refresh = useCallback(() => {
    getGroup(groupId)
      .then(setDetail)
      .catch(() => setError('Failed to load chain details'));
  }, [groupId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleAccessChange = async (rid, access) => {
    setError('');
    try {
      await updateBranchAccess(groupId, rid, access);
      refresh();
      onChanged();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to update access');
    }
  };

  const handleDetach = async (rid) => {
    setError('');
    try {
      await detachBranch(groupId, rid);
      refresh();
      onChanged();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to detach branch');
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    setResetError('');
    setResetOk(false);
    setResetting(true);
    try {
      await resetGroupPassword(groupId, resetPassword);
      setResetPassword('');
      setResetOk(true);
    } catch (err) {
      setResetError(err?.response?.data?.error || 'Failed to reset password');
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-end bg-black/30 backdrop-blur-sm" onClick={onClose}>
      <div
        className="w-full max-w-lg h-full bg-white dark:bg-neutral-900 shadow-xl overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            {detail ? detail.name : 'Loading…'}
          </h2>
          <button type="button" onClick={onClose} className="text-neutral-400 hover:text-neutral-600">
            <IconClose className="h-5 w-5" />
          </button>
        </div>

        {error && <p className="text-sm text-red-600 mb-3">{error}</p>}

        {detail && (
          <>
            <div className="mb-6 rounded-md border border-neutral-200 dark:border-neutral-800 p-3 text-sm">
              <p className="text-neutral-500">Owner</p>
              <p className="font-medium">{detail.owner?.name}</p>
              <p className="text-neutral-500">{detail.owner?.email}</p>
              <p className="text-neutral-500">{detail.owner?.phone}</p>
            </div>

            <h3 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-2 flex items-center gap-1.5">
              <IconBuilding className="h-4 w-4" /> Branches ({detail.branches?.length || 0})
            </h3>
            <ul className="space-y-2 mb-4">
              {(detail.branches || []).map((b) => (
                <li
                  key={b.restaurantId}
                  className="flex items-center justify-between rounded-md border border-neutral-200 dark:border-neutral-800 px-3 py-2"
                >
                  <div>
                    <p className="text-sm font-medium">{b.name}</p>
                    {b.city && <p className="text-xs text-neutral-500">{b.city}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={b.access}
                      onChange={(e) => handleAccessChange(b.restaurantId, e.target.value)}
                      className="rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-2 py-1 text-sm"
                    >
                      <option value="full">Full</option>
                      <option value="view">View</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleDetach(b.restaurantId)}
                      className="text-red-500 hover:text-red-600"
                      title="Detach branch"
                    >
                      <IconTrash className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
              {(!detail.branches || detail.branches.length === 0) && (
                <li className="text-sm text-neutral-400">No branches attached yet.</li>
              )}
            </ul>

            <AttachBranchControl groupId={groupId} onAttached={() => { refresh(); onChanged(); }} />

            <div className="mt-6">
              <h3 className="text-sm font-semibold text-neutral-700 dark:text-neutral-300 mb-2 flex items-center gap-1.5">
                <IconKey className="h-4 w-4" /> Reset owner password
              </h3>
              <form onSubmit={handleResetPassword} className="flex items-center gap-2">
                <input
                  type="password"
                  minLength={8}
                  required
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                  placeholder="New password"
                  className="flex-1 rounded-md border border-neutral-300 dark:border-neutral-700 bg-transparent px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  disabled={resetting}
                  className="px-3 py-2 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600 disabled:opacity-50"
                >
                  {resetting ? 'Resetting…' : 'Reset'}
                </button>
              </form>
              {resetError && <p className="text-sm text-red-600 mt-1">{resetError}</p>}
              {resetOk && <p className="text-sm text-green-600 mt-1">Password reset.</p>}
            </div>

            <GroupMembersPanel groupId={groupId} branches={detail.branches || []} />
          </>
        )}
      </div>
    </div>
  );
}

/* ─── Main Page ─────────────────────────────────────────────────────── */

export default function GroupsPage() {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState(null);

  const refresh = useCallback(() => {
    setLoading(true);
    listGroups()
      .then((data) => setGroups(data?.groups || []))
      .catch(() => setError('Failed to load chains'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Chains</h1>
        <button
          type="button"
          onClick={() => setShowNewModal(true)}
          className="flex items-center gap-1.5 px-3 py-2 text-sm rounded-md bg-orange-500 text-white hover:bg-orange-600"
        >
          <IconPlus className="h-4 w-4" /> New chain
        </button>
      </div>

      {error && <p className="text-sm text-red-600 mb-3">{error}</p>}
      {loading && <p className="text-sm text-neutral-400">Loading…</p>}

      {!loading && groups.length === 0 && (
        <p className="text-sm text-neutral-400">No chains yet.</p>
      )}

      {!loading && groups.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="min-w-full divide-y divide-neutral-200 dark:divide-neutral-800 text-sm">
            <thead className="bg-neutral-50 dark:bg-neutral-800/50">
              <tr>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Name</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Owner email</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Branches</th>
                <th className="px-4 py-2 text-left font-medium text-neutral-500">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {groups.map((g) => (
                <tr
                  key={g.id}
                  onClick={() => setSelectedGroupId(g.id)}
                  className="cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
                >
                  <td className="px-4 py-2 font-medium text-neutral-900 dark:text-neutral-100">{g.name}</td>
                  <td className="px-4 py-2 text-neutral-500">{g.ownerEmail}</td>
                  <td className="px-4 py-2 text-neutral-500">{g.branchCount}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex px-2 py-0.5 rounded-full text-xs ${
                        g.isActive
                          ? 'bg-green-500/10 text-green-600'
                          : 'bg-neutral-500/10 text-neutral-500'
                      }`}
                    >
                      {g.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showNewModal && (
        <NewChainModal
          onClose={() => setShowNewModal(false)}
          onCreated={() => {
            setShowNewModal(false);
            refresh();
          }}
        />
      )}

      {selectedGroupId && (
        <GroupDetail
          groupId={selectedGroupId}
          onClose={() => setSelectedGroupId(null)}
          onChanged={refresh}
        />
      )}
    </div>
  );
}
