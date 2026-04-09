import { useState, useRef, useEffect, useCallback } from 'react';

export default function BrainSectionPanel({ active, loadFn, children }) {
  const loaded = useRef(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const fetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await loadFn();
      setData(result);
      loaded.current = true;
    } catch (err) {
      setError(err?.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, [loadFn]);

  useEffect(() => {
    if (active && !loaded.current && !loading) {
      fetch();
    }
  }, [active, fetch, loading]);

  const refetch = useCallback(() => {
    loaded.current = false;
    setData(null);
    fetch();
  }, [fetch]);

  if (!active) return null;

  if (loading) {
    return (
      <div className="space-y-4 p-6">
        <div className="h-5 w-1/3 animate-pulse rounded bg-gray-200" />
        <div className="h-4 w-full animate-pulse rounded bg-gray-200" />
        <div className="h-4 w-2/3 animate-pulse rounded bg-gray-200" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-6 text-center">
        <p className="mb-3 text-sm text-red-800">{error}</p>
        <button
          type="button"
          onClick={refetch}
          className="inline-flex items-center rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700"
        >
          Retry
        </button>
      </div>
    );
  }

  return children({ data, loading, error, refetch });
}
