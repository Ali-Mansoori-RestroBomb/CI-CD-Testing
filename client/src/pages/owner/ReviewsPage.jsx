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
import Input from '../../components/ui/Input.jsx';
import { IconReviews } from '../../components/icons/index.jsx';

export default function ReviewsPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [reviews, setReviews] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [replyId, setReplyId] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const fetchReviews = () => {
    if (!restaurantId) return;
    const params = statusFilter ? { status: statusFilter } : {};
    axios
      .get(`/restaurants/${restaurantId}/reviews`, { params })
      .then(({ data }) => setReviews(data))
      .catch(() => setError('Failed to load reviews'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    setLoading(true);
    fetchReviews();
  }, [restaurantId, statusFilter]);

  const handleStatus = (reviewId, status) => {
    axios
      .patch(`/restaurants/${restaurantId}/reviews/${reviewId}`, { status })
      .then(() => fetchReviews())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const statusBadgeVariant = (s) => (s === 'approved' ? 'success' : s === 'hidden' ? 'neutral' : 'warning');

  const handleReply = (reviewId) => {
    if (!replyText.trim()) return;
    axios
      .patch(`/restaurants/${restaurantId}/reviews/${reviewId}`, {
        ownerReply: replyText.trim(),
      })
      .then(() => {
        setReplyId(null);
        setReplyText('');
        fetchReviews();
      })
      .catch((err) => setError(err.response?.data?.error || 'Reply failed'));
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Reviews" description="Manage customer reviews and replies." />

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
          <option value="pending">Pending</option>
          <option value="approved">Approved</option>
          <option value="hidden">Hidden</option>
        </select>
      </div>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : reviews.length === 0 ? (
        <EmptyState
          icon={<IconReviews />}
          title="No reviews yet"
          description="Customer reviews will appear here."
        />
      ) : (
        <div className="space-y-4">
          {reviews.map((r) => (
            <Card key={r._id} hover>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-gray-900">
                    Order #{r.orderId?.orderNumber ?? r.orderId}
                  </span>
                  <span className="text-sm text-gray-500">{r.customerName || 'Anonymous'}</span>
                  <Badge variant={statusBadgeVariant(r.status)}>{r.status}</Badge>
                </div>
              </div>
              {r.dishRatings?.length > 0 && (
                <ul className="mt-3 space-y-1 text-sm text-gray-700">
                  {r.dishRatings.map((d, i) => (
                    <li key={i}>
                      {d.menuItemName}: ★{d.stars}
                      {d.comment && ` — ${d.comment}`}
                    </li>
                  ))}
                </ul>
              )}
              {r.deliveryRating && (
                <p className="mt-2 text-sm text-gray-600">
                  Delivery: speed ★{r.deliveryRating.speed}, packaging ★{r.deliveryRating.packaging},
                  rider ★{r.deliveryRating.riderBehaviour}
                  {r.deliveryRating.comment && ` — ${r.deliveryRating.comment}`}
                </p>
              )}
              {r.ownerReply && (
                <div className="mt-3 rounded-lg bg-surface-50 border border-gray-100 p-3 text-sm text-gray-700">
                  <span className="font-medium">Your reply:</span> {r.ownerReply}
                </div>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {r.status === 'pending' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => handleStatus(r._id, 'approved')}>
                      Approve
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => handleStatus(r._id, 'hidden')}>
                      Hide
                    </Button>
                  </>
                )}
                {replyId === r._id ? (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <Input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Your reply"
                      className="flex-1 min-w-[200px]"
                    />
                    <Button size="sm" onClick={() => handleReply(r._id)}>Send</Button>
                    <Button size="sm" variant="secondary" onClick={() => setReplyId(null)}>Cancel</Button>
                  </div>
                ) : (
                  <Button size="sm" variant="secondary" onClick={() => setReplyId(r._id)}>Reply</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
