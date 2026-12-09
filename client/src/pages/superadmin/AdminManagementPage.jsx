import { useState, useEffect, useRef } from 'react';
import api from '../../api/axiosInstance.js';
import Alert from '../../components/ui/Alert.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';

const ROLE_META = {
  root: {
    label: 'Root',
    color: 'bg-red-900 text-red-100',
    dot: 'bg-red-500',
    desc: 'Full platform access',
  },
  support: {
    label: 'Support',
    color: 'bg-sky-900 text-sky-100',
    dot: 'bg-sky-400',
    desc: 'Complaints & restaurants',
  },
  sales: {
    label: 'Sales',
    color: 'bg-emerald-900 text-emerald-100',
    dot: 'bg-emerald-400',
    desc: 'Leads & onboarding',
  },
};

export const PERMISSIONS = [
  { key: 'dashboard', label: 'Dashboard', desc: 'View superadmin dashboard' },
  { key: 'leads', label: 'Leads & Pipeline', desc: 'Manage leads, pipeline, follow-ups' },
  { key: 'restaurants', label: 'Restaurants', desc: 'View and manage restaurants' },
  { key: 'complaints', label: 'Complaints', desc: 'View and manage complaints' },
  { key: 'alerts', label: 'Alerts', desc: 'View and dismiss alerts' },
  { key: 'support_queue', label: 'Support Queue', desc: 'Access support tickets' },
  { key: 'payments', label: 'Payments', desc: 'Record and manage payments' },
  { key: 'revenue', label: 'Revenue', desc: 'View revenue reports' },
  { key: 'finder_analytics', label: 'Finder Insights', desc: 'View finder analytics and demand data' },
  { key: 'platform_health', label: 'Platform Health', desc: 'System health, aggregator health, WhatsApp' },
  { key: 'audit_log', label: 'Audit Log', desc: 'View the admin audit trail' },
  { key: 'business_metrics', label: 'Business Metrics', desc: 'Platform-wide usage and revenue metrics' },
  { key: 'onboarding', label: 'Quick onboarding', desc: 'Quick-create stores; QR PDFs and menu-from-photos for stores they created' },
  { key: 'support_chat', label: 'Support chat', desc: 'Claim and answer restaurant support chats' },
  { key: 'admin_management', label: 'Admin Management', desc: 'Create and manage admins' },
  { key: 'content', label: 'Website — write', desc: 'Edit blog posts and page SEO, and submit them for review' },
  { key: 'content_publish', label: 'Website — publish', desc: 'Approve, publish, unpublish and roll back the site' },
];

const ROLE_PRESETS = {
  support: ['dashboard', 'restaurants', 'complaints', 'alerts', 'support_queue'],
  sales: ['dashboard', 'leads', 'restaurants', 'onboarding'],
};

function AdminAvatar({ name, role, isActive }) {
  const initials = (name || '?')
    .split(' ')
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
  const meta = ROLE_META[role] || ROLE_META.support;
  return (
    <div className="relative">
      <div
        className={`flex h-10 w-10 items-center justify-center rounded-lg text-xs font-bold tracking-wide ${meta.color} transition-opacity ${!isActive ? 'opacity-40' : ''}`}
      >
        {initials}
      </div>
      <span
        className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-white ${isActive ? meta.dot : 'bg-gray-300'}`}
        title={isActive ? 'Active' : 'Inactive'}
      />
    </div>
  );
}

function RoleBadge({ role }) {
  const meta = ROLE_META[role] || ROLE_META.support;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${meta.color}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function TimeSince({ date }) {
  if (!date) return <span className="text-gray-300">Never</span>;
  const d = new Date(date);
  const now = new Date();
  const diffMs = now - d;
  const diffMin = Math.floor(diffMs / 60000);
  const diffHrs = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHrs / 24);

  let label;
  if (diffMin < 1) label = 'Just now';
  else if (diffMin < 60) label = `${diffMin}m ago`;
  else if (diffHrs < 24) label = `${diffHrs}h ago`;
  else if (diffDays < 7) label = `${diffDays}d ago`;
  else label = d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

  return (
    <span className="text-gray-400" title={d.toLocaleString('en-IN')}>
      {label}
    </span>
  );
}

function StatCard({ label, value, accent }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wider text-gray-400">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${accent || 'text-gray-900'}`}>{value}</p>
    </div>
  );
}

function EmptyState({ onAdd }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-gray-200 bg-gray-50/50 py-16">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gray-900 text-white">
        <svg width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" d="M18 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0ZM3 19.235v-.11a6.375 6.375 0 0 1 12.75 0v.109A12.318 12.318 0 0 1 9.374 21c-2.331 0-4.512-.645-6.374-1.766Z" />
        </svg>
      </div>
      <p className="mt-4 text-sm font-medium text-gray-600">No admin accounts yet</p>
      <p className="mt-1 text-xs text-gray-400">Create your first support or sales admin</p>
      <Button variant="primary" size="sm" className="mt-5" onClick={onAdd}>
        Add first admin
      </Button>
    </div>
  );
}

function ConfirmDialog({ open, title, message, confirmLabel, danger, onConfirm, onCancel }) {
  const ref = useRef(null);
  useEffect(() => {
    if (open) ref.current?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div
        ref={ref}
        tabIndex={-1}
        className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 shadow-dropdown outline-none"
      >
        <h3 className="text-base font-semibold text-gray-900">{title}</h3>
        <p className="mt-2 text-sm text-gray-500">{message}</p>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <button
            onClick={onConfirm}
            className={`rounded-lg px-4 py-1.5 text-sm font-medium text-white transition ${danger ? 'bg-red-600 hover:bg-red-700' : 'bg-gray-900 hover:bg-gray-800'}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function TempPasswordModal({ open, password, email, onClose }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-6 shadow-dropdown">
        <h3 className="text-base font-semibold text-gray-900">Password Reset</h3>
        <p className="mt-2 text-sm text-gray-500">
          New temporary password generated{email ? ` and emailed to ${email}` : ''}.
        </p>
        <div className="mt-4 rounded-lg border border-dashed border-gray-300 bg-gray-50 p-3">
          <p className="text-center font-mono text-lg font-bold tracking-widest text-gray-900">
            {password}
          </p>
        </div>
        <p className="mt-2 text-xs text-gray-400 text-center">Copy this now — it won't be shown again</p>
        <div className="mt-5 flex justify-end">
          <Button variant="primary" size="sm" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function AdminManagementPage() {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ username: '', email: '', displayName: '', role: 'support', permissions: [...ROLE_PRESETS.support] });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [tempPw, setTempPw] = useState(null);

  const fetchAdmins = () => {
    api
      .get('/superadmin/admins')
      .then((r) => setAdmins(r.data))
      .catch(() => setError('Failed to load admins'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchAdmins();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await api.post('/superadmin/admins', form);
      setShowCreate(false);
      setForm({ username: '', email: '', displayName: '', role: 'support', permissions: [...ROLE_PRESETS.support] });
      fetchAdmins();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create admin');
    } finally {
      setCreating(false);
    }
  };

  const handleDeactivate = (admin) => {
    setConfirm({
      title: `Deactivate ${admin.displayName}?`,
      message: 'They will immediately lose dashboard access. This can be reversed later.',
      confirmLabel: 'Deactivate',
      danger: true,
      onConfirm: async () => {
        setConfirm(null);
        try {
          await api.patch(`/superadmin/admins/${admin._id}/deactivate`);
          fetchAdmins();
        } catch (err) {
          setError(err.response?.data?.error || 'Failed to deactivate admin');
        }
      },
    });
  };

  const handleResetPassword = (admin) => {
    setConfirm({
      title: `Reset password for ${admin.displayName}?`,
      message: `A new temporary password will be generated${admin.email ? ` and emailed to ${admin.email}` : ''}.`,
      confirmLabel: 'Reset Password',
      danger: false,
      onConfirm: async () => {
        setConfirm(null);
        try {
          const res = await api.patch(`/superadmin/admins/${admin._id}/reset-password`);
          setTempPw({ password: res.data.tempPassword, email: admin.email });
        } catch (err) {
          setError(err.response?.data?.error || 'Failed to reset password');
        }
      },
    });
  };

  // Stats
  const activeCount = admins.filter((a) => a.isActive).length;
  const roleBreakdown = admins.reduce(
    (acc, a) => {
      if (a.isActive && acc[a.role] !== undefined) acc[a.role]++;
      return acc;
    },
    { root: 0, support: 0, sales: 0 }
  );

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
      </div>
    );
  }

  return (
    <>
      <div className="space-y-6 p-6 lg:p-8">
        {/* Header */}
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-gray-900">Team</h1>
            <p className="mt-0.5 text-sm text-gray-400">
              {activeCount} active admin{activeCount !== 1 ? 's' : ''} across {Object.values(roleBreakdown).filter(Boolean).length} role{Object.values(roleBreakdown).filter(Boolean).length !== 1 ? 's' : ''}
            </p>
          </div>
          <Button
            variant="primary"
            size="default"
            onClick={() => {
              setShowCreate(true);
              setError('');
            }}
          >
            <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            Add Admin
          </Button>
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label="Total Active" value={activeCount} />
          <StatCard label="Root" value={roleBreakdown.root} accent="text-red-700" />
          <StatCard label="Support" value={roleBreakdown.support} accent="text-sky-600" />
          <StatCard label="Sales" value={roleBreakdown.sales} accent="text-emerald-600" />
        </div>

        {/* Error banner */}
        {error && (
          <Alert variant="error" className="flex items-center justify-between">
            <span>{error}</span>
            <button
              onClick={() => setError('')}
              className="ml-4 text-red-600 hover:text-red-800"
              aria-label="Dismiss"
            >
              <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              </svg>
            </button>
          </Alert>
        )}

        {/* Create form (slide-down) */}
        {showCreate && (
          <div className="rounded-2xl border border-gray-200 bg-white p-6 shadow-card">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-gray-900">New Admin Account</h2>
                <p className="mt-0.5 text-xs text-gray-400">
                  A temporary password will be generated and emailed
                </p>
              </div>
              <button
                onClick={() => setShowCreate(false)}
                className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
                aria-label="Close"
              >
                <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Display Name"
                placeholder="Jane Smith"
                value={form.displayName}
                onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))}
                required
              />
              <Input
                label="Username"
                placeholder="jane.smith"
                value={form.username}
                onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                required
              />
              <Input
                label="Email"
                type="email"
                placeholder="jane@restrobomb.com"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                required
              />
              <div className="w-full">
                <label className="mb-1 block text-sm font-medium text-gray-700">Role</label>
                <div className="flex gap-2">
                  {['support', 'sales'].map((r) => {
                    const meta = ROLE_META[r];
                    const selected = form.role === r;
                    return (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, role: r, permissions: [...ROLE_PRESETS[r]] }))}
                        className={`flex-1 rounded-lg border-2 px-3 py-2 text-left transition ${
                          selected
                            ? 'border-gray-900 bg-gray-50'
                            : 'border-gray-200 bg-white hover:border-gray-300'
                        }`}
                      >
                        <span className="block text-sm font-semibold text-gray-900">{meta.label}</span>
                        <span className="block text-[11px] text-gray-400">{meta.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {/* Permissions grid */}
              <div className="sm:col-span-2">
                <label className="mb-2 block text-sm font-medium text-gray-700">Permissions</label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {PERMISSIONS.map((perm) => {
                    const checked = form.permissions.includes(perm.key);
                    return (
                      <label
                        key={perm.key}
                        className={`flex cursor-pointer items-start gap-2.5 rounded-xl border-2 px-3 py-2.5 transition ${
                          checked
                            ? 'border-gray-900 bg-gray-50'
                            : 'border-gray-200 bg-white hover:border-gray-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setForm((f) => ({
                              ...f,
                              permissions: checked
                                ? f.permissions.filter((p) => p !== perm.key)
                                : [...f.permissions, perm.key],
                            }));
                          }}
                          className="mt-0.5 h-4 w-4 rounded border-gray-300 text-gray-900 focus:ring-gray-900"
                        />
                        <div>
                          <span className="block text-sm font-medium text-gray-900">{perm.label}</span>
                          <span className="block text-[11px] text-gray-400">{perm.desc}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-end gap-3 sm:col-span-2">
                <Button type="submit" variant="primary" loading={creating} disabled={creating}>
                  {creating ? 'Creating...' : 'Create & Send Credentials'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setShowCreate(false)}
                >
                  Cancel
                </Button>
              </div>
            </form>
          </div>
        )}

        {/* Admin list */}
        {admins.length === 0 ? (
          <EmptyState onAdd={() => setShowCreate(true)} />
        ) : (
          <div className="rounded-2xl border border-gray-200 bg-white shadow-card overflow-hidden">
            {/* Table header */}
            <div className="hidden border-b border-gray-100 bg-gray-50/80 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-gray-400 sm:grid sm:grid-cols-12 sm:gap-4">
              <span className="col-span-4">Admin</span>
              <span className="col-span-2">Role</span>
              <span className="col-span-2">Last Login</span>
              <span className="col-span-1">Status</span>
              <span className="col-span-3 text-right">Actions</span>
            </div>

            {/* Rows */}
            <div className="divide-y divide-gray-50">
              {admins.map((admin) => (
                <div
                  key={admin._id}
                  className={`group flex flex-col gap-3 px-5 py-4 transition sm:grid sm:grid-cols-12 sm:items-center sm:gap-4 ${
                    !admin.isActive ? 'bg-gray-50/40' : 'hover:bg-gray-50/50'
                  }`}
                >
                  {/* Admin info */}
                  <div className="col-span-4 flex items-center gap-3">
                    <AdminAvatar
                      name={admin.displayName}
                      role={admin.role}
                      isActive={admin.isActive !== false}
                    />
                    <div className="min-w-0">
                      <p className={`truncate text-sm font-medium ${admin.isActive !== false ? 'text-gray-900' : 'text-gray-400'}`}>
                        {admin.displayName}
                      </p>
                      <p className="truncate text-xs text-gray-400">
                        {admin.email || admin.username}
                      </p>
                    </div>
                  </div>

                  {/* Role + Permissions */}
                  <div className="col-span-2">
                    <RoleBadge role={admin.role} />
                    {admin.role !== 'root' && admin.permissions?.length > 0 && (
                      <p className="mt-1 text-[11px] text-gray-400">{admin.permissions.length} permission{admin.permissions.length !== 1 ? 's' : ''}</p>
                    )}
                  </div>

                  {/* Last login */}
                  <div className="col-span-2 text-xs">
                    <TimeSince date={admin.lastLoginAt} />
                  </div>

                  {/* Status */}
                  <div className="col-span-1">
                    {admin.isActive !== false ? (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-green-600">
                        <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-400">
                        <span className="h-1.5 w-1.5 rounded-full bg-gray-300" />
                        Inactive
                      </span>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="col-span-3 flex justify-end gap-2">
                    {admin.role !== 'root' && admin.isActive !== false && (
                      <>
                        <button
                          onClick={() => handleResetPassword(admin)}
                          className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 transition hover:border-gray-300 hover:bg-gray-50"
                        >
                          Reset pwd
                        </button>
                        <button
                          onClick={() => handleDeactivate(admin)}
                          className="rounded-lg border border-red-100 bg-white px-3 py-1.5 text-xs font-medium text-red-600 transition hover:border-red-200 hover:bg-red-50"
                        >
                          Deactivate
                        </button>
                      </>
                    )}
                    {admin.role !== 'root' && admin.isActive === false && (
                      <span className="text-xs italic text-gray-300">Deactivated</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modals */}
      <ConfirmDialog
        open={!!confirm}
        title={confirm?.title}
        message={confirm?.message}
        confirmLabel={confirm?.confirmLabel}
        danger={confirm?.danger}
        onConfirm={confirm?.onConfirm}
        onCancel={() => setConfirm(null)}
      />
      <TempPasswordModal
        open={!!tempPw}
        password={tempPw?.password}
        email={tempPw?.email}
        onClose={() => setTempPw(null)}
      />
    </>
  );
}
