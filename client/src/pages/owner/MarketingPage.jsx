import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import { IconNotifications } from '../../components/icons/index.jsx';
import { useAuthStore } from '../../store/authStore.js';

const TITLE_MAX = 100;
const BODY_MAX = 200;

export default function MarketingPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const pwaBase = import.meta.env.VITE_CUSTOMER_PWA_URL || (typeof window !== 'undefined' ? window.location.origin : '');
  const defaultTargetUrl = restaurantId && pwaBase ? `${pwaBase.replace(/\/$/, '')}/r/${restaurantId}` : '';
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [segment, setSegment] = useState('all');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  const handleSend = (e) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) {
      setMessage({ type: 'error', text: 'Title is required' });
      return;
    }
    setMessage({ type: '', text: '' });
    setSending(true);
    axios
      .post('/restaurants/me/send-marketing-push', {
        title: t.slice(0, TITLE_MAX),
        body: body.trim().slice(0, BODY_MAX) || undefined,
        targetUrl: targetUrl.trim() || undefined,
        segment: segment || 'all',
      })
      .then(() => {
        setMessage({ type: 'success', text: 'Notification sent to subscribers.' });
        setTitle('');
        setBody('');
      })
      .catch((err) => {
        const status = err.response?.status;
        const msg = err.response?.data?.error || err.message || 'Failed to send';
        if (status === 503) {
          setMessage({ type: 'error', text: 'Push notifications are not configured. Contact support to enable them.' });
        } else {
          setMessage({ type: 'error', text: msg });
        }
      })
      .finally(() => setSending(false));
  };

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader
        title="Marketing"
        subtitle="Send a push notification to customers who added your menu to their home screen and allowed notifications."
        icon={<IconNotifications />}
      />
      <Card className="max-w-xl">
        <form onSubmit={handleSend} className="space-y-4">
          {message.text && (
            <Alert variant={message.type === 'error' ? 'error' : 'success'}>
              <span className="flex items-center justify-between gap-2">
                {message.text}
                <button
                  type="button"
                  onClick={() => setMessage({ type: '', text: '' })}
                  className="shrink-0 font-medium underline focus:outline-none"
                >
                  Dismiss
                </button>
              </span>
            </Alert>
          )}
          <div>
            <label htmlFor="marketing-title" className="mb-1 block text-sm font-medium text-gray-700">
              Title <span className="text-red-500">*</span>
            </label>
            <input
              id="marketing-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={TITLE_MAX}
              placeholder="e.g. New weekend specials"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              disabled={sending}
            />
            <p className="mt-1 text-xs text-gray-500">{title.length}/{TITLE_MAX}</p>
          </div>
          <div>
            <label htmlFor="marketing-body" className="mb-1 block text-sm font-medium text-gray-700">
              Body (optional)
            </label>
            <textarea
              id="marketing-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={BODY_MAX}
              rows={3}
              placeholder="e.g. 20% off on desserts this Saturday."
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              disabled={sending}
            />
            <p className="mt-1 text-xs text-gray-500">{body.length}/{BODY_MAX}</p>
          </div>
          <div>
            <label htmlFor="marketing-target-url" className="mb-1 block text-sm font-medium text-gray-700">
              Link when notification is clicked (optional)
            </label>
            <input
              id="marketing-target-url"
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder={defaultTargetUrl || 'e.g. https://yoursite.com/r/your-restaurant-id'}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              disabled={sending}
            />
            <p className="mt-1 text-xs text-gray-500">Leave empty to use your menu page.</p>
          </div>
          <div>
            <label htmlFor="marketing-segment" className="mb-1 block text-sm font-medium text-gray-700">
              Audience
            </label>
            <select
              id="marketing-segment"
              value={segment}
              onChange={(e) => setSegment(e.target.value)}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-900 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              disabled={sending}
            >
              <option value="all">All subscribers</option>
              <option value="active_7d">Active (ordered in last 7 days)</option>
              <option value="inactive_30d">Inactive (no order in 30+ days)</option>
              <option value="veg_only">Vegetarian only</option>
              <option value="high_value">High value (5+ orders)</option>
            </select>
          </div>
          <Button type="submit" disabled={sending}>
            {sending ? 'Sending…' : 'Send notification'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
