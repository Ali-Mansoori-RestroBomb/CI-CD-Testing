import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { resolveSlug } from '../api.js';

export default function SlugResolverPage() {
  const { slug } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug?.trim()) {
      setError('Invalid link');
      return;
    }
    resolveSlug(slug.trim())
      .then(({ restaurantId }) => {
        navigate(`/r/${restaurantId}/online/menu`, { replace: true });
      })
      .catch((err) => {
        const msg = err.response?.data?.error || err.message || 'Restaurant not found';
        setError(msg);
      });
  }, [slug, navigate]);

  if (error) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-4">
        <p className="text-center text-gray-700">{error}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gray-50 px-4">
      <p className="text-gray-500">Loading…</p>
    </div>
  );
}
