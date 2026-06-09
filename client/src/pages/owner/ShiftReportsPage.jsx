import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import StatCard from '../../components/ui/StatCard.jsx';

export default function ShiftReportsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;

  if (restaurant && !hasPlanFeature(restaurant, 'shiftReports')) {
    return (
      <div>
        <PageHeader title="Shift Reports (Z-Report)" subtitle="Close shifts and review daily summaries" />
        <Alert variant="info">Shift Reports are available on Growth plans and above. Please upgrade to access this feature.</Alert>
      </div>
    );
  }
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showClose, setShowClose] = useState(false);
  const [openingFloat, setOpeningFloat] = useState('');
  const [actualCash, setActualCash] = useState('');
  const [notes, setNotes] = useState('');
  const [closing, setClosing] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [detail, setDetail] = useState(null);

  const fetchReports = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    axios.get(`/restaurants/${restaurantId}/shifts`)
      .then(({ data }) => setReports(data.reports || []))
      .catch(() => setError('Failed to load shift reports'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchReports(); }, [fetchReports]);

  const handleCloseShift = () => {
    setClosing(true);
    setError('');
    axios.post(`/restaurants/${restaurantId}/shifts/close`, {
      openingFloat: openingFloat !== '' ? Number(openingFloat) : undefined,
      actualCash: actualCash !== '' ? Number(actualCash) : undefined,
      notes: notes.trim() || undefined,
    }).then(() => {
      setShowClose(false);
      setOpeningFloat('');
      setActualCash('');
      setNotes('');
      fetchReports();
    }).catch((err) => setError(err.response?.data?.error || 'Close shift failed'))
      .finally(() => setClosing(false));
  };

  const viewDetail = (id) => {
    setDetailId(id);
    axios.get(`/restaurants/${restaurantId}/shifts/${id}`)
      .then(({ data }) => setDetail(data))
      .catch(() => setError('Failed to load details'));
  };

  if (loading) return <div className="p-6"><Skeleton className="h-40" /></div>;

  return (
    <div>
      <PageHeader title="Shift Reports (Z-Report)" subtitle="Close shifts and review daily summaries" />
      {error && <Alert variant="danger" className="mb-4">{error}</Alert>}

      <div className="mb-6 flex justify-end">
        <Button onClick={() => setShowClose(!showClose)}>{showClose ? 'Cancel' : 'Close Current Shift'}</Button>
      </div>

      {showClose && (
        <Card title="Close Shift" className="mb-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Opening float (₹)</label>
              <Input type="number" min={0} value={openingFloat} onChange={(e) => setOpeningFloat(e.target.value)} placeholder="Cash in the drawer at open (default 0)" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Actual Cash in Drawer (₹)</label>
              <Input type="number" min={0} value={actualCash} onChange={(e) => setActualCash(e.target.value)} placeholder="Leave blank to match expected" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Any notes about the shift..." />
            </div>
          </div>
          <div className="mt-4 flex justify-end">
            <Button onClick={handleCloseShift} loading={closing}>Close Shift &amp; Generate Report</Button>
          </div>
        </Card>
      )}

      {detail && (
        <Card title={`Shift Report — ${new Date(detail.closedAt).toLocaleString('en-IN')}`} className="mb-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-4">
            <StatCard label="Total Orders" value={detail.totalOrders} />
            <StatCard label="Revenue" value={`₹${(detail.totalRevenue || 0).toLocaleString()}`} />
            <StatCard label="Cancelled" value={detail.cancelledOrders} />
            <StatCard label="Cancelled Amount" value={`₹${(detail.cancelledAmount || 0).toLocaleString()}`} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash Expected</p>
              <p className="text-lg font-semibold">₹{(detail.paymentSummary?.cash?.expected || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash Actual</p>
              <p className="text-lg font-semibold">₹{(detail.paymentSummary?.cash?.actual || 0).toLocaleString()}</p>
            </div>
            <div className={`rounded-lg border p-3 ${(detail.paymentSummary?.cash?.variance || 0) < 0 ? 'border-red-200 bg-red-50' : ''}`}>
              <p className="text-xs text-gray-500">Cash Variance</p>
              <p className={`text-lg font-semibold ${(detail.paymentSummary?.cash?.variance || 0) < 0 ? 'text-red-600' : 'text-green-600'}`}>
                ₹{(detail.paymentSummary?.cash?.variance || 0).toLocaleString()}
              </p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Card / UPI / Online</p>
              <p className="text-lg font-semibold">
                ₹{(detail.paymentSummary?.card?.total || 0).toLocaleString()} / ₹{(detail.paymentSummary?.upi?.total || 0).toLocaleString()} / ₹{(detail.paymentSummary?.online?.total || 0).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Opening float</p>
              <p className="text-base font-semibold">₹{(detail.openingFloat || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash expenses</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.expenses || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash withdrawals</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.withdrawals || 0).toLocaleString()}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-gray-500">Cash deposits</p>
              <p className="text-base font-semibold">₹{(detail.paymentSummary?.cash?.payIns || 0).toLocaleString()}</p>
            </div>
          </div>
          {detail.notes && <p className="mt-3 text-sm text-gray-500">Notes: {detail.notes}</p>}
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => { setDetailId(null); setDetail(null); }}>Close</Button>
          </div>
        </Card>
      )}

      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b border-gray-200 bg-gray-50">
              <th className="px-4 py-3 text-left font-medium text-gray-600">Date</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Closed By</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Orders</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Revenue</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Cash Variance</th>
              <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
            </tr></thead>
            <tbody>
              {reports.map((r) => (
                <tr key={r._id} className="border-b border-gray-100 hover:bg-gray-50/50">
                  <td className="px-4 py-3 text-gray-700">{new Date(r.closedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td className="px-4 py-3 text-gray-600">{r.closedByName || '—'}</td>
                  <td className="px-4 py-3">{r.totalOrders}</td>
                  <td className="px-4 py-3 font-medium">₹{(r.totalRevenue || 0).toLocaleString()}</td>
                  <td className={`px-4 py-3 font-medium ${(r.paymentSummary?.cash?.variance || 0) < 0 ? 'text-red-600' : ''}`}>
                    ₹{(r.paymentSummary?.cash?.variance || 0).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <Button variant="secondary" size="sm" onClick={() => viewDetail(r._id)}>View</Button>
                  </td>
                </tr>
              ))}
              {reports.length === 0 && <tr><td colSpan={6} className="px-4 py-8 text-center text-gray-400">No shift reports yet. Close your first shift to generate a Z-Report.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
