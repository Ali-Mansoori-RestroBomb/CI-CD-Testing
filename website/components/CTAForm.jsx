'use client';
import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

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

export default function CTAForm() {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!phone.trim()) {
      setError('Please enter your phone number.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await fetch(`${getApiBase()}/public/leads`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim() || undefined,
          phone: phone.trim() || undefined,
          source: 'website_v3_cta',
        }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || 'Something went wrong');
      }
      setSubmitted(true);
    } catch (err) {
      setError(err.message || 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  };

  const inputClass =
    'flex-1 rounded-[14px] border border-white/[0.08] bg-white/5 px-5 py-4 text-sm text-white outline-none transition-colors focus:border-primary-600/40 placeholder:text-white/20';

  return (
    <section id="lead-form" className="relative bg-[#0a0a0a] py-40 px-6 text-center overflow-hidden">
      {/* Subtle glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-[radial-gradient(circle,rgba(234,88,12,0.06),transparent_60%)] pointer-events-none" />

      <div className="relative z-10">
        <h2 className="text-[clamp(36px,5.5vw,64px)] font-bold tracking-[-2px] text-white mb-3.5">
          See it live.
          <br />
          15 minutes.
        </h2>
        <p className="text-base text-white/30 mb-12">
          No commitment. No card. Just a demo at your restaurant.
        </p>

        <AnimatePresence mode="wait">
          {submitted ? (
            <motion.div
              key="done"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center"
            >
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-green-500/10">
                <svg className="h-8 w-8 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
              </div>
              <p className="text-xl font-semibold text-white mb-1">We&apos;ll be in touch!</p>
              <p className="text-sm text-white/40">Our team will reach out within 24 hours.</p>
            </motion.div>
          ) : (
            <motion.form
              key="form"
              onSubmit={handleSubmit}
              className="flex flex-col sm:flex-row gap-2 max-w-[520px] mx-auto"
            >
              <input
                type="text"
                placeholder="Your name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={inputClass}
              />
              <input
                type="tel"
                placeholder="Phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className={inputClass}
              />
              <button
                type="submit"
                disabled={loading}
                className="shrink-0 rounded-[14px] bg-primary-600 px-7 py-4 text-sm font-semibold text-white shadow-[0_0_30px_rgba(234,88,12,0.2)] transition-all hover:scale-[1.03] disabled:opacity-50"
              >
                {loading ? 'Sending...' : 'Book Demo'}
              </button>
            </motion.form>
          )}
        </AnimatePresence>

        {error && (
          <p className="mt-4 text-sm text-red-400">{error}</p>
        )}
      </div>
    </section>
  );
}
