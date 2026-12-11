// client/src/pages/superadmin/RestaurantDetailPage.jsx
import { useState, useEffect, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import api from '../../api/axiosInstance.js';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Button from '../../components/ui/Button.jsx';
import DynoIntegrationPanel from '../../components/superadmin/DynoIntegrationPanel.jsx';
import FlagsCard from './FlagsCard.jsx';
import MenuImportTab from './menuExtraction/MenuImportTab.jsx';
import ResetOwnerPasswordButton from './quickCreate/ResetOwnerPasswordButton.jsx';

const TABS = ['Overview', 'Timeline', 'Dashboard', 'Notes', 'Menu import'];

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatCurrency(n) {
  if (n == null) return '—';
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

function StatusBadge({ restaurant }) {
  const r = restaurant;
  let label, color;
  if (r.isTestStore) { label = 'Test'; color = 'bg-gray-100 text-gray-600'; }
  else if (r.isSuspended) { label = 'Suspended'; color = 'bg-red-50 text-red-700'; }
  else if (r.paymentStatus === 'overdue') { label = 'Overdue'; color = 'bg-amber-50 text-amber-700'; }
  else if (r.plan?.isActive) { label = 'Active'; color = 'bg-green-50 text-green-700'; }
  else if (r.plan?.trialEndsAt) { label = 'Trial'; color = 'bg-blue-50 text-blue-700'; }
  else { label = 'Inactive'; color = 'bg-gray-100 text-gray-500'; }
  return <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${color}`}>{label}</span>;
}

function OverviewTab({ detail, onRefetch }) {
  const { restaurant, stats } = detail;
  const r = restaurant;
  const plan = r.plan || {};
  const owner = r.owner || {};

  const handleFlagToggle = async (flag, value) => {
    try {
      await api.patch(`/superadmin/restaurants/${r._id}`, { flags: { [flag]: value } });
      onRefetch();
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to update flag');
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {/* Restaurant Info */}
      <div className="space-y-4">
        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Restaurant Info</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Name</dt><dd className="font-medium text-gray-800">{r.name}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Segment</dt><dd className="text-gray-800">{r.segment || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">City</dt><dd className="text-gray-800">{r.city || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Slug</dt><dd className="font-mono text-xs text-gray-600">{r.slug || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Created</dt><dd className="text-gray-800">{formatDate(r.createdAt)}</dd></div>
          </dl>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Owner</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Name</dt><dd className="text-gray-800">{owner.name || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Email</dt><dd className="text-gray-800">{owner.email || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Phone</dt><dd className="text-gray-800">{owner.phone || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Last Login</dt><dd className="text-gray-800">{formatDate(r.ownerLastLoginAt)}</dd></div>
          </dl>
          <div className="mt-3">
            <ResetOwnerPasswordButton restaurantId={r._id} />
          </div>
        </div>
      </div>

      {/* Stats + Plan */}
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.totalOrders}</p>
            <p className="text-xs text-gray-400">Orders</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{formatCurrency(stats.totalRevenue)}</p>
            <p className="text-xs text-gray-400">Revenue</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.menuItems}</p>
            <p className="text-xs text-gray-400">Menu Items</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.tables}</p>
            <p className="text-xs text-gray-400">Tables</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.staff}</p>
            <p className="text-xs text-gray-400">Staff</p>
          </div>
          <div className="rounded-xl border border-gray-100 bg-white p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{stats.complaints}</p>
            <p className="text-xs text-gray-400">Complaints</p>
          </div>
        </div>

        <div className="rounded-xl border border-gray-100 bg-white p-5">
          <h3 className="mb-3 text-sm font-semibold text-gray-700">Plan</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex justify-between"><dt className="text-gray-400">Tier</dt><dd className="font-medium text-gray-800 capitalize">{plan.tier || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Billing</dt><dd className="text-gray-800 capitalize">{plan.billingInterval || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-gray-400">Status</dt><dd>{plan.isActive ? 'Active' : 'Inactive'}</dd></div>
            {plan.trialEndsAt && <div className="flex justify-between"><dt className="text-gray-400">Trial Ends</dt><dd className="text-gray-800">{formatDate(plan.trialEndsAt)}</dd></div>}
            {plan.currentPeriodEndsAt && <div className="flex justify-between"><dt className="text-gray-400">Period Ends</dt><dd className="text-gray-800">{formatDate(plan.currentPeriodEndsAt)}</dd></div>}
            {plan.customLabel && <div className="flex justify-between"><dt className="text-gray-400">Label</dt><dd className="text-gray-800">{plan.customLabel}</dd></div>}
            {plan.customMonthlyPrice != null && <div className="flex justify-between"><dt className="text-gray-400">Price</dt><dd className="text-gray-800">{formatCurrency(plan.customMonthlyPrice)}/mo</dd></div>}
          </dl>
        </div>
        <DynoIntegrationPanel restaurant={r} onUpdated={onRefetch} />
        <FlagsCard restaurant={r} onToggle={handleFlagToggle} />
      </div>
    </div>
  );
}

function TimelineTab({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/superadmin/restaurants/${restaurantId}/timeline`)
      .then((r) => setItems(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) return <div className="py-8 text-center text-gray-400">Loading...</div>;
  if (items.length === 0) return <div className="py-8 text-center text-gray-300">No activity yet</div>;

  return (
    <div className="space-y-1">
      {items.map((item, i) => (
        <div key={i} className="flex gap-4 rounded-lg px-4 py-3 hover:bg-gray-50">
          <div className="mt-1 h-2 w-2 flex-shrink-0 rounded-full bg-gray-300" />
          <div className="flex-1 min-w-0">
            <p className="text-sm text-gray-800">{item.description}</p>
            <p className="mt-0.5 text-xs text-gray-400">
              {item.adminName && `${item.adminName} · `}
              {formatDate(item.timestamp)}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

function DashboardTab({ detail }) {
  const { recentOrders } = detail;
  return (
    <div>
      <h3 className="mb-3 text-sm font-semibold text-gray-700">Recent Orders</h3>
      {recentOrders?.length > 0 ? (
        <div className="rounded-xl border border-gray-100 bg-white overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                {['Order #', 'Status', 'Total', 'Date'].map((h) => (
                  <th key={h} className="px-4 py-2 text-left text-xs font-medium uppercase text-gray-400">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {recentOrders.map((o) => (
                <tr key={o._id}>
                  <td className="px-4 py-2 font-mono text-xs text-gray-700">{o.orderNumber}</td>
                  <td className="px-4 py-2">
                    <span className={`text-xs font-medium capitalize ${
                      o.status === 'served' || o.status === 'delivered' ? 'text-green-600' :
                      o.status === 'preparing' ? 'text-amber-600' : 'text-gray-500'
                    }`}>{o.status}</span>
                  </td>
                  <td className="px-4 py-2 text-xs tabular-nums text-gray-700">{formatCurrency(o.total)}</td>
                  <td className="px-4 py-2 text-xs text-gray-400">{formatDate(o.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="py-8 text-center text-xs text-gray-300">No orders yet</p>
      )}
    </div>
  );
}

function NotesTab({ restaurantId }) {
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchNotes = () => {
    api.get(`/superadmin/restaurants/${restaurantId}/notes`)
      .then((r) => setNotes(r.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchNotes(); }, [restaurantId]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSaving(true);
    try {
      await api.post(`/superadmin/restaurants/${restaurantId}/notes`, { body });
      setBody('');
      fetchNotes();
    } catch { /* ignore */ }
    finally { setSaving(false); }
  };

  return (
    <div>
      <form onSubmit={handleAdd} className="mb-4 flex gap-3">
        <input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Add an internal note..."
          className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
          required
        />
        <Button type="submit" variant="primary" size="sm" loading={saving} disabled={saving}>
          Add Note
        </Button>
      </form>
      {loading ? (
        <p className="py-8 text-center text-gray-400">Loading...</p>
      ) : notes.length === 0 ? (
        <p className="py-8 text-center text-xs text-gray-300">No notes yet</p>
      ) : (
        <div className="space-y-2">
          {notes.map((n, i) => (
            <div key={i} className="rounded-lg border border-gray-100 bg-white p-4">
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{n.body}</p>
              <p className="mt-2 text-xs text-gray-400">
                {n.addedByName} · {formatDate(n.timestamp)}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function RestaurantDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(0);

  const fetchDetail = useCallback(() => {
    setLoading(true);
    return api.get(`/superadmin/restaurants/${id}/detail`)
      .then((r) => setDetail(r.data))
      .catch(() => setError('Failed to load restaurant'))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => { fetchDetail(); }, [fetchDetail]);

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-gray-200 border-t-gray-900" />
      </div>
    );
  }
  if (error) return <Alert variant="error" className="m-8">{error}</Alert>;
  if (!detail) return null;

  const r = detail.restaurant;

  return (
    <div className="space-y-6 p-6 lg:p-8">
      {/* Header */}
      <div>
        <button
          onClick={() => navigate('/superadmin/restaurants')}
          className="mb-3 flex items-center gap-1 text-xs text-gray-400 transition hover:text-gray-600"
        >
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" />
          </svg>
          Back to Restaurants
        </button>
        <div className="flex items-center gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold tracking-tight text-gray-900">{r.name}</h1>
              <StatusBadge restaurant={r} />
              <HealthBadge score={r.healthScore} />
            </div>
            <p className="mt-0.5 text-sm text-gray-400">
              {r.segment && <span className="capitalize">{r.segment}</span>}
              {r.city && <span> · {r.city}</span>}
              {r.owner?.email && <span> · {r.owner.email}</span>}
            </p>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 border-b border-gray-200">
        {TABS.map((t, i) => (
          <button
            key={t}
            onClick={() => setTab(i)}
            className={`px-4 py-2.5 text-sm font-medium transition ${
              tab === i
                ? 'border-b-2 border-gray-900 text-gray-900'
                : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      {tab === 0 && <OverviewTab detail={detail} onRefetch={fetchDetail} />}
      {tab === 1 && <TimelineTab restaurantId={id} />}
      {tab === 2 && <DashboardTab detail={detail} />}
      {tab === 3 && <NotesTab restaurantId={id} />}
      {tab === 4 && <MenuImportTab restaurantId={id} />}
    </div>
  );
}
