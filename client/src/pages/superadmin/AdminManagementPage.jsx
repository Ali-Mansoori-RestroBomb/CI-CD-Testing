import { useState, useEffect } from 'react';
import api from '../../api/axiosInstance.js';

const ROLE_LABELS = { root: 'Root', support: 'Support', sales: 'Sales' };
const ROLE_COLORS = {
  root: 'bg-red-50 text-red-700',
  support: 'bg-blue-50 text-blue-700',
  sales: 'bg-green-50 text-green-700',
};

export default function AdminManagementPage() {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ username: '', email: '', displayName: '', role: 'support' });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');

  const fetchAdmins = () => {
    api.get('/superadmin/admins')
      .then(r => setAdmins(r.data))
      .catch(() => setError('Failed to load admins'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchAdmins(); }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setCreating(true);
    setError('');
    try {
      await api.post('/superadmin/admins', form);
      setShowCreate(false);
      setForm({ username: '', email: '', displayName: '', role: 'support' });
      fetchAdmins();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to create admin');
    } finally {
      setCreating(false);
    }
  };

  const handleDeactivate = async (admin) => {
    if (!window.confirm(`Deactivate ${admin.displayName}? They will lose dashboard access.`)) return;
    try {
      await api.patch(`/superadmin/admins/${admin._id}/deactivate`);
      fetchAdmins();
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to deactivate admin');
    }
  };

  const handleResetPassword = async (admin) => {
    if (!window.confirm(`Reset password for ${admin.displayName}? A new temp password will be emailed.`)) return;
    try {
      const res = await api.patch(`/superadmin/admins/${admin._id}/reset-password`);
      alert(`New temp password: ${res.data.tempPassword}\n(Also emailed to ${admin.email})`);
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to reset password');
    }
  };

  if (loading) return <div className="p-8 text-gray-400">Loading...</div>;

  return (
    <div className="p-8 max-w-4xl">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Admin Management</h1>
          <p className="text-sm text-gray-500 mt-1">Manage support and sales admin accounts</p>
        </div>
        <button
          onClick={() => setShowCreate(true)}
          className="bg-gray-900 text-white px-4 py-2 rounded-lg text-sm font-medium"
        >
          + Add Admin
        </button>
      </div>

      {showCreate && (
        <div className="bg-white border rounded-xl p-6 mb-6 shadow-sm">
          <h2 className="font-semibold text-gray-800 mb-4">Create Admin Account</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-2 gap-4">
            <input
              placeholder="Display name"
              value={form.displayName}
              onChange={e => setForm(f => ({ ...f, displayName: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <input
              placeholder="Username"
              value={form.username}
              onChange={e => setForm(f => ({ ...f, username: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <input
              type="email"
              placeholder="Email"
              value={form.email}
              onChange={e => setForm(f => ({ ...f, email: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
              required
            />
            <select
              value={form.role}
              onChange={e => setForm(f => ({ ...f, role: e.target.value }))}
              className="border rounded-lg px-3 py-2 text-sm"
            >
              <option value="support">Support</option>
              <option value="sales">Sales</option>
            </select>
            {error && <p className="col-span-2 text-sm text-red-500">{error}</p>}
            <div className="col-span-2 flex gap-3">
              <button
                type="submit"
                disabled={creating}
                className="bg-gray-900 text-white px-4 py-2 rounded-lg text-sm disabled:opacity-40"
              >
                {creating ? 'Creating...' : 'Create & Send Password'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-sm text-gray-500 hover:underline"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="bg-white border rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              {['Name', 'Username', 'Email', 'Role', 'Last Login', 'Status', 'Actions'].map(h => (
                <th key={h} className="text-left px-4 py-3 text-xs font-medium text-gray-500 uppercase">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {admins.map(admin => (
              <tr key={admin._id} className={!admin.isActive ? 'opacity-50' : ''}>
                <td className="px-4 py-3 font-medium text-gray-800">{admin.displayName}</td>
                <td className="px-4 py-3 text-gray-500">{admin.username}</td>
                <td className="px-4 py-3 text-gray-500">{admin.email}</td>
                <td className="px-4 py-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${ROLE_COLORS[admin.role]}`}>
                    {ROLE_LABELS[admin.role]}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-400 text-xs">
                  {admin.lastLoginAt ? new Date(admin.lastLoginAt).toLocaleDateString() : 'Never'}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-xs ${admin.isActive ? 'text-green-600' : 'text-gray-400'}`}>
                    {admin.isActive ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  {admin.role !== 'root' && admin.isActive && (
                    <div className="flex gap-3">
                      <button
                        onClick={() => handleResetPassword(admin)}
                        className="text-xs text-blue-500 hover:underline"
                      >
                        Reset pwd
                      </button>
                      <button
                        onClick={() => handleDeactivate(admin)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        Deactivate
                      </button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
