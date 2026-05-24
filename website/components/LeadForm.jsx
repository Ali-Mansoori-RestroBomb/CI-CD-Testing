'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import { useSegment, SEGMENTS } from '../context/SegmentContext';

/** API base for lead form. Must be set at build time for production (NEXT_PUBLIC_API_URL). */
function getApiBase() {
  if (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '');
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'restrobomb.com' || host === 'www.restrobomb.com') {
      return 'https://app.restrobomb.com/api/v1';
    }
  }
  return 'http://localhost:5000/api/v1';
}

const SEGMENT_OPTIONS = [
  { value: 'qsr', label: 'QSR / Cafe' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'hotel', label: 'Hotel' },
  { value: 'cloud_kitchen', label: 'Cloud Kitchen' },
  { value: 'other', label: 'Other' },
];

export default function LeadForm() {
  const { segment } = useSegment();
  const [form, setForm] = useState({
    name: '',
    restaurantName: '',
    city: '',
    email: '',
    phone: '',
    tableCount: '',
    segment: segment === SEGMENTS.QSR ? 'qsr' : 'restaurant',
  });

  useEffect(() => {
    setForm((prev) => ({
      ...prev,
      segment: segment === SEGMENTS.QSR ? 'qsr' : 'restaurant',
    }));
  }, [segment]);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key) => (e) => setForm((p) => ({ ...p, [key]: e.target.value }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch(`${getApiBase()}/public/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name.trim() || undefined,
          restaurantName: form.restaurantName.trim() || undefined,
          city: form.city.trim() || undefined,
          email: form.email.trim() || undefined,
          phone: form.phone.trim() || undefined,
          tableCount: form.tableCount ? Number(form.tableCount) : undefined,
          segment: form.segment || undefined,
          source: 'website_v2',
        }),
      });

      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Something went wrong');
      }

      setSubmitted(true);
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'w-full rounded-xl border border-surface-border bg-surface-raised px-4 py-3.5 text-text-primary placeholder-text-tertiary outline-none transition-all focus:border-primary-500 focus:bg-surface-elevated focus:ring-1 focus:ring-primary-500/50';

  return (
    <section id="lead-form" className="relative bg-surface-base py-24 md:py-32 overflow-hidden">
      <div className="relative mx-auto max-w-2xl px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-500">
            Get started
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-text-primary md:text-5xl">
            Turn your café into a smarter ordering experience
          </h2>
          <p className="mx-auto mb-12 max-w-lg text-center text-text-tertiary">
            Serve customers faster, increase order value, and run smoother operations with RestroBomb.
          </p>
        </ScrollReveal>

        <AnimatePresence mode="wait">
          {submitted ? (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center py-12"
            >
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-green-500/10">
                <motion.svg
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.6, delay: 0.2 }}
                  className="h-10 w-10 text-green-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={2.5}
                >
                  <motion.path
                    initial={{ pathLength: 0 }}
                    animate={{ pathLength: 1 }}
                    transition={{ duration: 0.6, delay: 0.2 }}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M4.5 12.75l6 6 9-13.5"
                  />
                </motion.svg>
              </div>
              <h3 className="mb-2 text-2xl font-bold text-text-primary">We&apos;ll be in touch!</h3>
              <p className="text-text-tertiary">
                Thanks for your interest. Our team will reach out within 24 hours.
              </p>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              onSubmit={handleSubmit}
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-5"
            >
              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/20 px-4 py-3 text-sm text-red-400">
                  {error}
                </div>
              )}

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    Your name
                  </label>
                  <input
                    type="text"
                    value={form.name}
                    onChange={set('name')}
                    className={inputClass}
                    placeholder="John Doe"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    Restaurant name
                  </label>
                  <input
                    type="text"
                    value={form.restaurantName}
                    onChange={set('restaurantName')}
                    className={inputClass}
                    placeholder="The Grand Kitchen"
                  />
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    Email
                  </label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={set('email')}
                    className={inputClass}
                    placeholder="you@restaurant.com"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    Phone
                  </label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={set('phone')}
                    className={inputClass}
                    placeholder="+91 98765 43210"
                  />
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    City
                  </label>
                  <input
                    type="text"
                    value={form.city}
                    onChange={set('city')}
                    className={inputClass}
                    placeholder="Mumbai"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                    Number of tables / spots
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={form.tableCount}
                    onChange={set('tableCount')}
                    className={inputClass}
                    placeholder="e.g. 10"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-sm font-medium text-text-secondary">
                  I am a
                </label>
                <select
                  value={form.segment}
                  onChange={(e) => setForm((p) => ({ ...p, segment: e.target.value }))}
                  className={inputClass}
                >
                  {SEGMENT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value} className="bg-surface-base text-text-primary">
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <motion.button
                type="submit"
                disabled={loading}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                className="w-full rounded-xl bg-primary-600 py-4 text-lg font-semibold text-text-primary transition-colors hover:bg-primary-700 disabled:opacity-50 cursor-pointer"
              >
                {loading ? (
                  <span className="flex items-center justify-center gap-2">
                    <svg className="h-5 w-5 animate-spin" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Submitting...
                  </span>
                ) : (
                  'Book a Demo'
                )}
              </motion.button>

              <p className="text-center text-xs text-text-tertiary">
                No credit card required. 5-minute demo. We&apos;ll reach out within 24 hours.
              </p>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
