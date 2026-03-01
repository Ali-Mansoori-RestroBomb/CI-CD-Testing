import { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { getPublicMenu } from '@/api.js';

export default function MenuPreviewPage() {
  const { restaurantId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!restaurantId) {
      setLoading(false);
      setError('Invalid link');
      return;
    }
    getPublicMenu(restaurantId)
      .then(setData)
      .catch((err) => setError(err.response?.data?.error || err.message || 'Failed to load menu'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md text-center text-gray-500">Loading menu…</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-6 text-center">
          <p className="text-gray-700">{error || 'Menu not available'}</p>
          <Link to={`/w/${restaurantId}`} className="mt-4 inline-block text-sm font-medium text-primary-600 hover:underline">
            Back to waitlist
          </Link>
        </div>
      </div>
    );
  }

  const categories = [...new Set((data.items || []).map((i) => i.category).filter(Boolean))].sort();
  const itemsByCategory = categories.reduce((acc, cat) => {
    acc[cat] = (data.items || []).filter((i) => i.category === cat);
    return acc;
  }, {});

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-6 pb-12">
      <div className="mx-auto max-w-md">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-semibold text-gray-900">{data.restaurantName || 'Menu'}</h1>
          <Link to={`/w/${restaurantId}`} className="text-sm font-medium text-primary-600 hover:underline">
            Back to waitlist
          </Link>
        </div>
        <p className="mb-4 text-sm text-gray-500">Browse the menu while you wait. Order when your table is ready.</p>
        <div className="space-y-6">
          {categories.length === 0 ? (
            <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-gray-500">No menu items.</p>
          ) : (
            categories.map((cat) => (
              <section key={cat} className="rounded-xl border border-gray-200 bg-white p-4">
                <h2 className="mb-3 text-base font-semibold text-gray-900">{cat}</h2>
                <ul className="space-y-2">
                  {(itemsByCategory[cat] || []).map((item) => (
                    <li key={item._id} className="flex justify-between gap-2 text-sm">
                      <span className="text-gray-800">{item.name}</span>
                      <span className="shrink-0 text-gray-600">
                        {typeof item.price === 'number' ? `₹${item.price}` : '—'}
                      </span>
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
