import { useState } from 'react';
import { Link } from 'react-router-dom';

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

export default function LandingPage() {
  const [form, setForm] = useState({
    name: '',
    restaurantName: '',
    city: '',
    phone: '',
    email: '',
    tableCount: '',
    source: 'website',
  });
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    fetch(`${API_BASE}/public/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: form.name.trim() || undefined,
        restaurantName: form.restaurantName.trim() || undefined,
        city: form.city.trim() || undefined,
        phone: form.phone.trim() || undefined,
        email: form.email.trim() || undefined,
        tableCount: form.tableCount ? Number(form.tableCount) : undefined,
        source: form.source.trim() || undefined,
      }),
    })
      .then((res) => {
        if (!res.ok) return res.json().then((d) => Promise.reject(new Error(d.error || 'Failed')));
        return res.json();
      })
      .then(() => setSubmitted(true))
      .catch((err) => setError(err.message || 'Something went wrong'))
      .finally(() => setLoading(false));
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b border-gray-200 bg-white px-4 py-4">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <span className="text-xl font-semibold text-gray-900">RestroBomb</span>
          <div className="flex gap-3">
            <Link to="/login" className="text-sm font-medium text-gray-600 hover:text-gray-900">
              Log in
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-12">
        <section className="mb-12 text-center">
          <h1 className="mb-4 text-3xl font-bold text-gray-900 md:text-4xl">
            Table ordering and kitchen display for restaurants
          </h1>
          <p className="mb-8 text-lg text-gray-600">
            QR codes on tables. Customers order from their phone. Kitchen and owner dashboards in real time.
          </p>
        </section>

        <section className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="mb-4 text-xl font-semibold text-gray-900">Request a demo</h2>
          {submitted ? (
            <p className="text-green-700">Thanks! We’ll be in touch soon.</p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
              )}
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Your name</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="Name"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Restaurant name</label>
                <input
                  type="text"
                  value={form.restaurantName}
                  onChange={(e) => setForm((p) => ({ ...p, restaurantName: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="Restaurant name"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">City</label>
                <input
                  type="text"
                  value={form.city}
                  onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="City"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Phone</label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="Phone"
                />
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Number of tables (approx.)</label>
                <input
                  type="number"
                  min="1"
                  value={form.tableCount}
                  onChange={(e) => setForm((p) => ({ ...p, tableCount: e.target.value }))}
                  className="w-full rounded border border-gray-300 px-3 py-2"
                  placeholder="e.g. 10"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-primary-600 py-2 font-medium text-white disabled:opacity-50"
              >
                {loading ? 'Sending…' : 'Submit'}
              </button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
