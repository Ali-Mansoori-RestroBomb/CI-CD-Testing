import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

function elapsed(createdAt) {
  if (!createdAt) return '—';
  const ms = Date.now() - new Date(createdAt).getTime();
  const hours = Math.floor(ms / (60 * 60 * 1000));
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h ago`;
  if (hours > 0) return `${hours}h ago`;
  const mins = Math.floor(ms / 60000);
  return `${mins}m ago`;
}

export default function ComplaintsQueue() {
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notesId, setNotesId] = useState(null);
  const [notesText, setNotesText] = useState('');

  const fetchComplaints = () => {
    axios
      .get('/superadmin/complaints')
      .then(({ data }) => setComplaints(data))
      .catch(() => setError('Failed to load complaints'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchComplaints();
  }, []);

  const handleSaveNotes = (complaintId) => {
    axios
      .patch(`/superadmin/complaints/${complaintId}`, { adminNotes: notesText })
      .then(() => {
        setNotesId(null);
        setNotesText('');
        fetchComplaints();
      })
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Complaints queue</h1>
      <p className="mb-6 text-sm text-gray-500">Escalated and auto-flagged complaints.</p>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {loading ? (
        <p className="text-gray-500">Loading…</p>
      ) : complaints.length === 0 ? (
        <Card>
          <p className="text-gray-500">No escalated or flagged complaints.</p>
        </Card>
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-gray-600">
                  <th className="pb-2 pr-4">Restaurant</th>
                  <th className="pb-2 pr-4">Order</th>
                  <th className="pb-2 pr-4">Category</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2 pr-4">Elapsed</th>
                  <th className="pb-2 pr-4">Photos</th>
                  <th className="pb-2 pr-4">Admin notes</th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((c) => (
                  <tr key={c._id} className="border-b border-gray-100">
                    <td className="py-3 pr-4 font-medium text-gray-900">
                      {c.restaurantId?.name ?? c.restaurantId ?? '—'}
                    </td>
                    <td className="py-3 pr-4">
                      #{c.orderId?.orderNumber ?? c.orderId ?? '—'}
                    </td>
                    <td className="py-3 pr-4 capitalize text-gray-700">
                      {c.category?.replace(/_/g, ' ')}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="rounded bg-gray-100 px-2 py-0.5 capitalize">
                        {c.status}
                      </span>
                      {c.autoFlagged && (
                        <span className="ml-1 rounded bg-amber-100 px-2 py-0.5 text-amber-800">
                          Flagged
                        </span>
                      )}
                      {c.pattern && (
                        <span className="ml-1 rounded bg-red-100 px-2 py-0.5 text-red-800" title="Same category 3+ in 7 days">
                          Pattern
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-4 text-gray-600">{elapsed(c.createdAt)}</td>
                    <td className="py-3 pr-4">
                      {c.photos?.length > 0 ? (
                        <a href={c.photos[0]} target="_blank" rel="noopener noreferrer" className="text-primary-600">
                          {c.photos.length} photo(s)
                        </a>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {notesId === c._id ? (
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={notesText}
                            onChange={(e) => setNotesText(e.target.value)}
                            placeholder="Notes"
                            className="min-w-[120px] rounded border border-gray-300 px-2 py-1 text-sm"
                          />
                          <Button onClick={() => handleSaveNotes(c._id)}>Save</Button>
                          <Button variant="secondary" onClick={() => setNotesId(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          className="text-xs"
                          onClick={() => {
                            setNotesId(c._id);
                            setNotesText(c.adminNotes || '');
                          }}
                        >
                          {c.adminNotes ? 'Edit notes' : 'Add notes'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
