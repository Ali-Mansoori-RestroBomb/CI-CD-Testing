import { Fragment, useState, useEffect, useCallback, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import StaffAccessEditor from '../../components/owner/StaffAccessEditor.jsx';
import StaffEditForm from '../../components/owner/StaffEditForm.jsx';
import StaffTransferForm from '../../components/owner/StaffTransferForm.jsx';
import { listTransferTargets } from '../../api/staff.js';
import { listOpsAwards } from '../../api/ops.js';
import CustomRoleManager from '../../components/owner/CustomRoleManager.jsx';
import ModuleAccessPicker from '../../components/owner/ModuleAccessPicker.jsx';
import { permissionsForRole } from '../../config/roleMatrix.js';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { deactivateStaff, reactivateStaff } from '../../api/sessions.js';

/** Icon: a rosette, marking somebody who holds a recorded award. */
function IconAward() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <circle cx="12" cy="9" r="5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 13.5L7.5 21l4.5-2.5L16.5 21 15 13.5" />
    </svg>
  );
}

/**
 * Awards on a staff row.
 *
 * Says nothing about the employee having been told, because they have not
 * been — the recognition is deliberately silent, and copy implying otherwise
 * would make the record a lie the first time somebody read it back.
 */
function StaffAwards({ awards }) {
  if (!awards?.length) return null;
  const latest = awards[0];
  const period = latest.periodFrom === latest.periodTo
    ? latest.periodFrom
    : `${latest.periodFrom} to ${latest.periodTo}`;
  return (
    <span
      data-testid="staff-awards"
      title={`${period}${latest.reason ? ` — ${latest.reason}` : ''}`}
      className="ml-2 inline-flex items-center gap-1 rounded-full bg-success-50 px-2 py-0.5 align-middle text-xs font-medium text-success-700"
    >
      <IconAward />
      {awards.length === 1 ? 'Awarded' : `Awarded ×${awards.length}`}
    </span>
  );
}

export default function StaffPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const [awardsByStaff, setAwardsByStaff] = useState({});
  const restaurantId = user?.restaurantId;
  const canAddSupervisor = restaurant && hasPlanFeature(restaurant, 'delivery');

  /**
   * Recorded recognitions, grouped by person.
   *
   * The award is SILENT to the employee by design, so the record is the only
   * place it exists — and a record only findable by opening Operations, then
   * Report, then guessing the right date range is very nearly write-only.
   * This is where somebody actually looks a person up.
   *
   * Gated on flags.ops: the route 404s for a store without Operations, and a
   * console error on every visit to Team would be noise.
   */
  useEffect(() => {
    if (!restaurantId || !restaurant?.flags?.ops) return;
    listOpsAwards(restaurantId)               // no range = every award on record
      .then((d) => {
        const by = {};
        for (const a of d?.awards || []) {
          const k = String(a.staffId);
          (by[k] = by[k] || []).push(a);
        }
        setAwardsByStaff(by);
      })
      .catch(() => setAwardsByStaff({}));
  }, [restaurantId, restaurant?.flags?.ops]);
  const canAddCaptain = restaurant && hasPlanFeature(restaurant, 'roomService');
  const canAddAccountant = restaurant && hasPlanFeature(restaurant, 'pnl');
  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [addEmail, setAddEmail] = useState('');
  const [addPhone, setAddPhone] = useState('');
  const [addPassword, setAddPassword] = useState('');
  const [addName, setAddName] = useState('');
  const [addRole, setAddRole] = useState('manager');
  const [addLoading, setAddLoading] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  // Which member's module access is open for editing (#28).
  const [accessId, setAccessId] = useState(null);
  // Which member is open for editing (name / role / password).
  const [editId, setEditId] = useState(null);
  // Owner-built role presets, offered alongside the built-in roles (#28).
  const [customRoles, setCustomRoles] = useState([]);
  // Access for the member being added. Seeded from the chosen role, editable
  // before they exist — otherwise a new hire is over-privileged until someone
  // remembers to go back and trim them.
  const [addAccess, setAddAccess] = useState(() => permissionsForRole('manager'));
  const [togglingId, setTogglingId] = useState(null);

  const fetchStaff = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/staff`)
      .then(({ data }) => setStaff(data))
      .catch(() => setError('Failed to load staff'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    fetchStaff();
  }, [fetchStaff]);

  const fetchCustomRoles = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/custom-roles`)
      .then(({ data }) => setCustomRoles(Array.isArray(data) ? data : []))
      // A restaurant with no presets is the normal case, and a failure here
      // must not stop the Team page loading.
      .catch(() => {});
  }, [restaurantId]);
  useEffect(() => { fetchCustomRoles(); }, [fetchCustomRoles]);

  // Sibling branches this member could be moved to. A restaurant outside a
  // chain gets an empty list, and Transfer never appears — there is nowhere to
  // move anyone to. Owner-only endpoint, so managers are not asked.
  const [branches, setBranches] = useState([]);
  const [transferId, setTransferId] = useState(null);
  useEffect(() => {
    if (!restaurantId || user?.role !== 'owner') return;
    listTransferTargets(restaurantId)
      .then(({ data }) => setBranches(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [restaurantId, user?.role]);

  const sameAccess = (a, b) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

  const roleOptions = useMemo(() => {
    const base = [
      { value: 'manager', label: 'Manager' },
      ...(canAddSupervisor ? [{ value: 'supervisor', label: 'Supervisor' }] : []),
      { value: 'kitchen', label: 'Kitchen' },
      { value: 'cashier', label: 'Cashier' },
      ...(canAddCaptain ? [{ value: 'captain', label: 'Captain', title: 'Manages room service approval queue' }] : []),
      ...(canAddAccountant ? [{ value: 'accountant', label: 'Accountant', title: 'Views financial reports (P&L, GST, expenses)' }] : []),
    ];
    return user?.role === 'owner' ? base : base.filter((o) => o.value !== 'manager' && o.value !== 'accountant');
  }, [user?.role, canAddSupervisor, canAddCaptain, canAddAccountant]);

  useEffect(() => {
    if (addRole.startsWith('custom:')) return;
    if (roleOptions.length && !roleOptions.some((o) => o.value === addRole)) {
      setAddRole(roleOptions[0].value);
    }
  }, [roleOptions, addRole]);

  const handleAdd = (e) => {
    e.preventDefault();
    if (!restaurantId) return;
    setError('');
    setAddLoading(true);
    axios
      .post(`/restaurants/${restaurantId}/staff`, {
        email: addEmail.trim() || undefined,
        phone: addPhone.trim() || undefined,
        password: addPassword,
        name: addName.trim() || undefined,
        // A preset supplies the base role server-side, so only one is sent.
        ...(addRole.startsWith('custom:')
          ? { customRoleId: addRole.slice(7) }
          : {
              role: addRole,
              // Only sent when it differs from the role, so an untouched form
              // creates an ordinary member with no override at all.
              ...(sameAccess(addAccess, permissionsForRole(addRole))
                ? {}
                : { permissions: addAccess }),
            }),
      })
      .then(() => {
        setAddEmail('');
        setAddPhone('');
        setAddPassword('');
        setAddName('');
        setAddRole('manager');
        setAddAccess(permissionsForRole('manager'));
        setAddOpen(false);
        fetchStaff();
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to add staff'))
      .finally(() => setAddLoading(false));
  };

  const handleDelete = (staffId) => {
    if (!restaurantId || !window.confirm('Remove this team member?')) return;
    setDeleteId(staffId);
    axios
      .delete(`/restaurants/${restaurantId}/staff/${staffId}`)
      .then(() => fetchStaff())
      .catch((err) => setError(err.response?.data?.error || 'Failed to remove'))
      .finally(() => setDeleteId(null));
  };

  const handleToggleActive = async (s) => {
    const action = s.isActive !== false ? 'deactivate' : 'reactivate';
    const confirmMsg = s.isActive !== false
      ? `Deactivate ${s.name || s.email}? They will be signed out of all devices and cannot log in until reactivated.`
      : `Reactivate ${s.name || s.email}? They will be able to log in again.`;
    if (!window.confirm(confirmMsg)) return;
    setTogglingId(s._id);
    try {
      if (s.isActive !== false) {
        await deactivateStaff(s._id, restaurantId);
      } else {
        await reactivateStaff(s._id, restaurantId);
      }
      fetchStaff();
    } catch {
      setError(`Failed to ${action} staff. Try again.`);
    } finally {
      setTogglingId(null);
    }
  };

  // A lookup rather than a ternary chain: the old chain had no arm for
  // accountant or custom, so both fell through and were listed as "Kitchen".
  const ROLE_LABELS = {
    manager: 'Manager',
    supervisor: 'Supervisor',
    cashier: 'Cashier',
    captain: 'Captain',
    kitchen: 'Kitchen',
    accountant: 'Accountant',
    custom: 'Custom role',
  };
  const roleLabel = (r) => ROLE_LABELS[r] || r || '—';

  // Deactivate / reactivate and the Access panel are all owner-only on the
  // server. Rendering them for a manager only ever produced a 403.
  const isOwner = user?.role === 'owner';

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Team"
        description="Manage managers, supervisors, kitchen, and cashiers. Owners can create any role; managers can create all roles except another manager."
      />
      {error && (
        <Alert variant="error" className="mb-4" onDismiss={() => setError('')}>
          {error}
        </Alert>
      )}
      <div className="mb-4">
        <Button variant="secondary" onClick={() => setAddOpen((v) => !v)}>
          {addOpen ? 'Cancel' : 'Add staff'}
        </Button>
      </div>
      {addOpen && (
        <form onSubmit={handleAdd} className="mb-6 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="mb-3 text-lg font-semibold text-gray-900">New staff member</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {/* Either identity is enough. Most floor staff have a phone and no
                email, and demanding one only made owners invent addresses. */}
            <Input
              type="tel"
              label="Phone"
              value={addPhone}
              onChange={(e) => setAddPhone(e.target.value)}
              inputMode="numeric"
              placeholder="9876543210"
            />
            <Input
              type="email"
              label="Email"
              value={addEmail}
              onChange={(e) => setAddEmail(e.target.value)}
              placeholder="staff@example.com (optional)"
            />
            <Input
              type="password"
              label="Password"
              value={addPassword}
              onChange={(e) => setAddPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
              placeholder="At least 8 characters"
            />
            <Input
              label="Name (optional)"
              value={addName}
              onChange={(e) => setAddName(e.target.value)}
              placeholder="Full name"
            />
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Role</label>
              <select
                value={addRole}
                onChange={(e) => {
                  const v = e.target.value;
                  setAddRole(v);
                  // Reseed from the new role; keeping the old ticks would carry
                  // access across a role the owner just moved away from.
                  if (!v.startsWith('custom:')) setAddAccess(permissionsForRole(v));
                }}
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900"
                title={roleOptions.find((o) => o.value === addRole)?.title}
              >
                <optgroup label="Built-in roles">
                  {roleOptions.map((opt) => (
                    <option key={opt.value} value={opt.value} title={opt.title}>
                      {opt.label}
                    </option>
                  ))}
                </optgroup>
                {customRoles.length > 0 && (
                  <optgroup label="Custom roles">
                    {customRoles.map((r) => (
                      <option key={r._id} value={`custom:${r._id}`}>{r.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>
              {addRole === 'captain' && (
                <p className="mt-1 text-xs text-gray-500">Manages room service approval queue.</p>
              )}
            </div>
          </div>
          {!addRole.startsWith('custom:') && (
            <div className="mt-3">
              <p className="mb-1 text-sm font-medium text-gray-700">
                Access {sameAccess(addAccess, permissionsForRole(addRole))
                  ? `— standard for ${addRole}`
                  : '— customised for this person'}
              </p>
              <ModuleAccessPicker value={addAccess} onChange={setAddAccess} />
            </div>
          )}
          <Button type="submit" variant="primary" loading={addLoading} className="mt-3">
            Add
          </Button>
        </form>
      )}
      {loading ? (
        <Skeleton className="h-64 w-full rounded-xl" />
      ) : staff.length === 0 ? (
        <p className="rounded-xl border border-gray-200 bg-white p-6 text-gray-500">No staff yet. Add someone above.</p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">Name</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">Email</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">Role</th>
                <th className="px-4 py-3 text-left text-sm font-semibold text-gray-900">Status</th>
                <th className="px-4 py-3 text-right text-sm font-semibold text-gray-900">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 bg-white">
              {staff.map((s) => (
                <Fragment key={s._id}>
                <tr>
                  <td className="px-4 py-3 text-sm text-gray-900">
                    {s.name || '—'}
                    <StaffAwards awards={awardsByStaff[String(s._id)]} />
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600">
                    {s.phone && <span className="block">{s.phone}</span>}
                    {s.email && <span className="block text-xs text-gray-400">{s.email}</span>}
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-600">{roleLabel(s.role)}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full font-medium ${
                      s.isActive !== false
                        ? 'bg-green-50 text-green-700'
                        : 'bg-gray-100 text-gray-500'
                    }`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${s.isActive !== false ? 'bg-green-500' : 'bg-gray-400'}`} />
                      {s.isActive !== false ? 'Active' : 'Deactivated'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right space-x-2">
                    {isOwner && (
                      <button
                        onClick={() => handleToggleActive(s)}
                        disabled={togglingId === s._id}
                        className={`text-xs ${
                          s.isActive !== false ? 'text-orange-500' : 'text-blue-500'
                        } hover:underline disabled:opacity-40`}
                      >
                        {togglingId === s._id
                          ? 'Updating...'
                          : s.isActive !== false ? 'Deactivate' : 'Reactivate'}
                      </button>
                    )}
                    {/* A manager may not edit or remove a manager or an
                        accountant — the server refuses, so the button should
                        not be there to press. */}
                    {(isOwner || !['manager', 'accountant'].includes(s.role)) && (
                      <>
                        <button
                          onClick={() => { setEditId(editId === s._id ? null : s._id); setAccessId(null); setTransferId(null); }}
                          className="text-xs text-blue-600 hover:underline"
                        >
                          Edit
                        </button>
                        {/* Only where there is somewhere to move them to. */}
                        {branches.length > 0 && (
                          <button
                            onClick={() => { setTransferId(transferId === s._id ? null : s._id); setEditId(null); setAccessId(null); }}
                            className="text-xs text-blue-600 hover:underline"
                          >
                            Transfer
                          </button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          loading={deleteId === s._id}
                          onClick={() => handleDelete(s._id)}
                        >
                          Remove
                        </Button>
                      </>
                    )}
                    {isOwner && (
                      <button
                        onClick={() => { setAccessId(accessId === s._id ? null : s._id); setEditId(null); }}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        {(s.permissions || []).length > 0 ? `Access (${s.permissions.length})` : 'Access'}
                      </button>
                    )}
                  </td>
                </tr>
                {/* Directly beneath the member's own row (#28). Rendered after
                    the whole list instead, it opened at the foot of the table —
                    off-screen on a long team, which reads as nothing happening. */}
                {editId === s._id && (
                  <tr>
                    <td colSpan={5} className="px-4 py-3">
                      <StaffEditForm
                        restaurantId={restaurantId}
                        member={s}
                        roleOptions={roleOptions}
                        customRoles={customRoles}
                        onSaved={() => { setEditId(null); fetchStaff(); }}
                        onCancel={() => setEditId(null)}
                      />
                    </td>
                  </tr>
                )}
                {transferId === s._id && (
                  <tr>
                    <td colSpan={5} className="px-4 py-3">
                      <StaffTransferForm
                        restaurantId={restaurantId}
                        member={s}
                        branches={branches}
                        onDone={(branch) => {
                          setTransferId(null);
                          setError('');
                          fetchStaff();
                          window.alert(`${s.name || s.email} now works at ${branch.name}.`);
                        }}
                        onCancel={() => setTransferId(null)}
                      />
                    </td>
                  </tr>
                )}
                {accessId === s._id && (
                  <tr>
                    <td colSpan={5} className="px-4 py-3">
                      <StaffAccessEditor
                        restaurantId={restaurantId}
                        member={s}
                        onSaved={() => { setAccessId(null); fetchStaff(); }}
                        onCancel={() => setAccessId(null)}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Owner-built role presets (#28). Owner only — a manager who could edit a
          preset could widen their own access through it, which is why the write
          endpoints are owner-gated too. */}
      {user?.role === 'owner' && (
        <div className="mt-6">
          <CustomRoleManager
            restaurantId={restaurantId}
            roleOptions={roleOptions}
            onChanged={() => { fetchCustomRoles(); fetchStaff(); }}
          />
        </div>
      )}
    </div>
  );
}
