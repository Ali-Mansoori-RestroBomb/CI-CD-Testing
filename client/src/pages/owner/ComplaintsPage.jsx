import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconComplaints } from '../../components/icons/index.jsx';

const FORTY_EIGHT_HOURS_MS = 48 * 60 * 60 * 1000;

function Countdown({ createdAt, status }) {
  if (status === 'escalated' || status === 'resolved') {
    return (
      <span className={status === 'escalated' ? 'text-amber-600 font-medium' : 'text-gray-500'}>
        {status === 'escalated' ? 'Escalated' : 'Resolved'}
      </span>
    );
  }
  const deadline = new Date(createdAt).getTime() + FORTY_EIGHT_HOURS_MS;
  const now = Date.now();
  const remaining = deadline - now;
  if (remaining <= 0) {
    return <span className="text-amber-600 font-medium">Resolve now (overdue)</span>;
  }
  const hours = Math.floor(remaining / (60 * 60 * 1000));
  const mins = Math.floor((remaining % (60 * 60 * 1000)) / 60000);
  return (
    <span className="text-gray-700">
      Resolve in {hours}h {mins}m
    </span>
  );
}

export default function ComplaintsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [responseId, setResponseId] = useState(null);
  const [responseText, setResponseText] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const fetchComplaints = () => {
    if (!restaurantId) return;
    const params = statusFilter ? { status: statusFilter } : {};
    axios
      .get(`/restaurants/${restaurantId}/complaints`, { params })
      .then(({ data }) => setComplaints(data))
      .catch(() => setError('Failed to load complaints'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setLoading(true);
    fetchComplaints();
  }, [restaurantId, statusFilter]);

  const handleStatus = (complaintId, status) => {
    axios
      .patch(`/restaurants/${restaurantId}/complaints/${complaintId}`, { status })
      .then(() => fetchComplaints())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const handleResponse = (complaintId) => {
    if (responseText.trim() === '') return;
    axios
      .patch(`/restaurants/${restaurantId}/complaints/${complaintId}`, {
        ownerResponse: responseText.trim(),
      })
      .then(() => {
        setResponseId(null);
        setResponseText('');
        fetchComplaints();
      })
      .catch((err) => setError(err.response?.data?.error || 'Reply failed'));
  };

  const statusVariant = (s) => (s === 'resolved' ? 'success' : s === 'escalated' ? 'danger' : s === 'investigating' ? 'info' : 'warning');

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Complaints"
        description="Resolve within 48 hours."
      />

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      <div className="mb-6 flex gap-2">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
        >
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="investigating">Investigating</option>
          <option value="resolved">Resolved</option>
          <option value="escalated">Escalated</option>
        </select>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : complaints.length === 0 ? (
        <EmptyState
          icon={<IconComplaints />}
          title="No complaints"
          description="Complaints from customers will appear here."
        />
      ) : (
        <div className="space-y-4">
          {complaints.map((c) => (
            <Card key={c._id} hover>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-gray-900">
                    Order #{c.orderId?.orderNumber ?? c.orderId}
                  </span>
                  <Badge variant="neutral">{c.category?.replace(/_/g, ' ')}</Badge>
                  <Badge variant={statusVariant(c.status)}>{c.status}</Badge>
                  {c.autoFlagged && <Badge variant="warning">Flagged</Badge>}
                </div>
                <div className="text-sm text-gray-600">
                  <Countdown createdAt={c.createdAt} status={c.status} />
                </div>
              </div>
              {c.description && (
                <p className="mt-3 text-sm text-gray-700">{c.description}</p>
              )}
              {c.photos?.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {c.photos.map((url, i) => (
                    <a
                      key={i}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block rounded-lg border border-gray-200 overflow-hidden hover:border-primary-300 transition"
                    >
                      <img
                        src={url}
                        alt=""
                        className="h-20 w-20 object-cover"
                      />
                    </a>
                  ))}
                </div>
              )}
              {c.ownerResponse && (
                <div className="mt-3 rounded-lg bg-surface-50 border border-gray-100 p-3 text-sm text-gray-700">
                  <span className="font-medium">Your response:</span> {c.ownerResponse}
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {c.status === 'open' && (
                  <Button size="sm" variant="secondary" onClick={() => handleStatus(c._id, 'investigating')}>
                    Mark Investigating
                  </Button>
                )}
                {(c.status === 'open' || c.status === 'investigating') && (
                  <Button size="sm" onClick={() => handleStatus(c._id, 'resolved')}>Resolve</Button>
                )}
                {responseId === c._id ? (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <textarea
                      value={responseText}
                      onChange={(e) => setResponseText(e.target.value)}
                      placeholder="Your response"
                      rows={2}
                      className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm min-w-[200px] focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                    />
                    <Button size="sm" onClick={() => handleResponse(c._id)}>Send</Button>
                    <Button size="sm" variant="secondary" onClick={() => setResponseId(null)}>Cancel</Button>
                  </div>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setResponseId(c._id)}>Reply</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
