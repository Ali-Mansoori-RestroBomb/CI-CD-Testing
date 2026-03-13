'use client';

import { useState, useMemo } from 'react';
import { motion } from 'framer-motion';

const SEGMENTS = {
  budget:    { label: 'Budget Cafe',      daily_customers: 150, avg_bill: 350,  staff_count: 3, staff_cost: 80,  current_pos_cost: 1500, error_rate: 8, error_cost: 80,  our_cost: 999 },
  midrange:  { label: 'Mid-Range Cafe',   daily_customers: 80,  avg_bill: 900,  staff_count: 4, staff_cost: 100, current_pos_cost: 3000, error_rate: 7, error_cost: 200, our_cost: 999 },
  premium:   { label: 'Premium Cafe',     daily_customers: 50,  avg_bill: 1800, staff_count: 5, staff_cost: 120, current_pos_cost: 6000, error_rate: 6, error_cost: 400, our_cost: 999 },
  specialty: { label: 'Specialty Coffee', daily_customers: 120, avg_bill: 500,  staff_count: 3, staff_cost: 90,  current_pos_cost: 2500, error_rate: 5, error_cost: 120, our_cost: 999 },
  custom:    { label: 'Custom' },
};

const INPUT_FIELDS = [
  { key: 'daily_customers', label: 'Daily Customers (covers)', step: 1 },
  { key: 'avg_bill',        label: 'Average Bill per Table (\u20b9)', step: 10 },
  { key: 'staff_count',     label: 'Staff on Order-Taking (per shift)', step: 1 },
  { key: 'staff_cost',      label: 'Staff Hourly Cost (\u20b9)', step: 5 },
  { key: 'current_pos_cost', label: 'Current POS Monthly Cost (\u20b9)', step: 100 },
  { key: 'error_rate',      label: 'Order Error Rate (%)', step: 0.5 },
  { key: 'error_cost',      label: 'Avg Order Error Cost (\u20b9)', step: 10 },
  { key: 'our_cost',        label: 'Our System Monthly Cost (\u20b9)', step: 1 },
];

const COMPARISON_ROWS = [
  { feature: 'QR-Based Self Ordering',    bad: 'Not available',             good: 'Full QR ordering' },
  { feature: 'Kitchen Display System',    bad: 'Manual / Paper KOT',       good: 'Real-time digital KDS' },
  { feature: 'Order Accuracy',            bad: '8\u201312% error rate',    good: '<1% error rate' },
  { feature: 'Customer Wait Time',        bad: '15\u201330 min average',   good: '5\u20138 min average' },
  { feature: 'Billing Speed',             bad: '5\u201310 min for bill',   good: 'Instant digital bill' },
  { feature: 'Customer Support',          bad: 'Poor (documented complaints)', good: 'Dedicated support' },
  { feature: 'AI-Powered Insights',       bad: 'Basic reports only',       good: 'AI menu & staff insights' },
  { feature: 'Setup Time',               bad: '2\u20134 weeks',           good: '24\u201348 hours' },
];

function fmt(n) {
  return '\u20b9' + Math.round(n).toLocaleString('en-IN');
}

const fadeUp = {
  hidden: { opacity: 0, y: 24 },
  visible: (i = 0) => ({ opacity: 1, y: 0, transition: { delay: i * 0.06, duration: 0.5, ease: 'easeOut' } }),
};

export default function RoiCalculator() {
  const [activeSegment, setActiveSegment] = useState('budget');
  const [inputs, setInputs] = useState({ ...SEGMENTS.budget });

  function selectSegment(key) {
    setActiveSegment(key);
    if (key !== 'custom') {
      setInputs({ ...SEGMENTS[key] });
    }
  }

  function updateInput(key, value) {
    setActiveSegment('custom');
    setInputs(prev => ({ ...prev, [key]: parseFloat(value) || 0 }));
  }

  const results = useMemo(() => {
    const dc  = inputs.daily_customers || 0;
    const ab  = inputs.avg_bill || 0;
    const sc  = inputs.staff_count || 0;
    const sh  = inputs.staff_cost || 0;
    const cpc = inputs.current_pos_cost || 0;
    const er  = (inputs.error_rate || 0) / 100;
    const ec  = inputs.error_cost || 0;
    const oc  = inputs.our_cost || 0;

    const monthly_revenue = dc * ab * 30;
    const monthly_errors  = dc * 30 * er;
    const error_loss      = monthly_errors * ec;
    const staff_hours     = sc * 4 * 30;
    const staff_cost_val  = staff_hours * sh;

    const new_error_loss  = monthly_errors * ec * 0.1;
    const error_saving    = error_loss - new_error_loss;
    const staff_saving    = staff_cost_val * 0.75;
    const loyalty_uplift  = monthly_revenue * 0.12;
    const pos_saving      = cpc - oc;
    const net_gain        = error_saving + staff_saving + loyalty_uplift + pos_saving;
    const payback_days    = net_gain > 0 ? Math.round(oc / (net_gain / 30)) : 999;

    return {
      error_loss,
      staff_hours,
      staff_cost_val,
      total_burden: error_loss + staff_cost_val + cpc,
      error_saving,
      staff_saving,
      loyalty_uplift,
      net_gain,
      payback_days,
      current_pos_cost: cpc,
      our_cost: oc,
    };
  }, [inputs]);

  const resultCards = [
    { label: 'Monthly Revenue Lost (Errors)', value: fmt(results.error_loss), type: 'negative' },
    { label: 'Staff Hours on Order-Taking/month', value: `${Math.round(results.staff_hours)} hrs`, type: 'negative' },
    { label: 'Staff Cost on Order-Taking/month', value: fmt(results.staff_cost_val), type: 'negative' },
    { label: 'Current Total Monthly Burden', value: fmt(results.total_burden), type: 'neutral' },
    { label: 'Error Savings with Our System', value: fmt(results.error_saving), type: 'positive' },
    { label: 'Staff Redeployment Value/month', value: fmt(results.staff_saving), type: 'positive' },
    { label: 'Loyalty Revenue Uplift (12%)', value: fmt(results.loyalty_uplift), type: 'positive' },
    { label: 'NET MONTHLY GAIN', value: fmt(results.net_gain), type: 'highlight' },
  ];

  const typeColors = {
    negative: 'text-red-600',
    neutral: 'text-amber-600',
    positive: 'text-green-600',
    highlight: 'text-amber-600',
  };

  return (
    <section className="min-h-screen bg-[var(--color-surface)] pt-28 pb-20">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">

        {/* Header */}
        <motion.div
          className="text-center mb-12"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
        >
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 mb-4">
            ROI Calculator
          </h1>
          <p className="text-gray-600 text-base sm:text-lg max-w-2xl mx-auto">
            See exactly how much your restaurant saves by switching to RestroBomb.
            Live, interactive &mdash; plug in your numbers.
          </p>
        </motion.div>

        {/* Segment Tabs */}
        <motion.div
          className="flex flex-wrap gap-2 sm:gap-3 justify-center mb-10"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
          custom={1}
        >
          {Object.entries(SEGMENTS).map(([key, seg]) => (
            <button
              key={key}
              onClick={() => selectSegment(key)}
              className={`px-4 py-2 sm:px-5 sm:py-2.5 rounded-full text-sm font-semibold transition-all duration-200 border ${
                activeSegment === key
                  ? 'bg-primary-600 text-white border-primary-600'
                  : 'bg-white text-gray-600 border-gray-200 hover:border-primary-600/50 hover:text-gray-900'
              }`}
            >
              {seg.label}
            </button>
          ))}
        </motion.div>

        {/* Input Card */}
        <motion.div
          className="bg-white border border-gray-200 rounded-xl p-5 sm:p-7 mb-8"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
          custom={2}
        >
          <h2 className="text-lg font-bold text-primary-600 mb-5">
            Enter Your Restaurant&apos;s Numbers
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {INPUT_FIELDS.map(({ key, label, step }) => (
              <div key={key}>
                <label className="block text-xs text-gray-500 mb-1.5">{label}</label>
                <input
                  type="number"
                  step={step}
                  value={inputs[key] ?? ''}
                  onChange={(e) => updateInput(key, e.target.value)}
                  className="w-full px-3 py-2.5 bg-white border border-gray-200 rounded-lg text-gray-900 text-sm outline-none transition-colors focus:border-primary-600"
                />
              </div>
            ))}
          </div>
        </motion.div>

        {/* Results Card */}
        <motion.div
          className="bg-white border border-gray-200 rounded-xl p-5 sm:p-7 mb-8"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
          custom={3}
        >
          <div className="flex flex-wrap items-center gap-3 mb-6">
            <h2 className="text-lg font-bold text-primary-600">
              Your Monthly ROI Summary
            </h2>
            <span className="inline-block bg-green-600 text-white text-xs font-bold px-3 py-1 rounded-full">
              Payback in {results.payback_days} days
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {resultCards.map((card, i) => (
              <motion.div
                key={card.label}
                className={`bg-[var(--color-surface)] border rounded-xl p-4 text-center ${
                  card.type === 'highlight'
                    ? 'border-amber-500/50 bg-white'
                    : 'border-gray-200'
                }`}
                initial="hidden"
                animate="visible"
                variants={fadeUp}
                custom={4 + i * 0.5}
              >
                <div className="text-[11px] text-gray-500 mb-2">{card.label}</div>
                <div className={`font-bold ${typeColors[card.type]} ${
                  card.type === 'highlight' ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
                }`}>
                  {card.value}
                </div>
              </motion.div>
            ))}
          </div>
        </motion.div>

        {/* Feature Comparison Table */}
        <motion.div
          className="bg-white border border-gray-200 rounded-xl p-5 sm:p-7 mb-8 overflow-x-auto"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
          custom={5}
        >
          <h2 className="text-lg font-bold text-primary-600 mb-5">
            Feature Comparison: Current POS vs. RestroBomb
          </h2>
          <table className="w-full text-sm border-collapse min-w-[520px]">
            <thead>
              <tr className="border-b-2 border-primary-600/40">
                <th className="text-left py-3 px-3 text-gray-600 font-semibold">Feature</th>
                <th className="text-left py-3 px-3 text-gray-600 font-semibold">PetPooja / Basic POS</th>
                <th className="text-left py-3 px-3 text-gray-600 font-semibold">RestroBomb</th>
              </tr>
            </thead>
            <tbody>
              {COMPARISON_ROWS.map((row, i) => (
                <tr key={row.feature} className={i % 2 === 0 ? 'bg-gray-50' : ''}>
                  <td className="py-2.5 px-3 text-gray-800">{row.feature}</td>
                  <td className="py-2.5 px-3 text-red-600 font-medium">{row.bad}</td>
                  <td className="py-2.5 px-3 text-green-600 font-medium">{row.good}</td>
                </tr>
              ))}
              {/* Dynamic cost row */}
              <tr className="bg-gray-50">
                <td className="py-2.5 px-3 text-gray-800">Monthly Cost</td>
                <td className="py-2.5 px-3 text-red-600 font-medium">{fmt(results.current_pos_cost)}/mo</td>
                <td className="py-2.5 px-3 text-green-600 font-medium">{fmt(results.our_cost)} flat/mo</td>
              </tr>
            </tbody>
          </table>
        </motion.div>

        {/* CTA */}
        <motion.div
          className="rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row items-center justify-between gap-4 bg-gray-900"
          initial="hidden"
          animate="visible"
          variants={fadeUp}
          custom={6}
        >
          <div>
            <p className="text-white font-bold text-base sm:text-lg">
              Ready to see this working at your restaurant?
            </p>
            <span className="text-white/80 text-sm">
              Get a free 15-minute demo &mdash; no commitment, no sales pressure.
            </span>
          </div>
          <a
            href="/#lead-form"
            className="shrink-0 bg-gray-900 text-white font-bold px-6 py-3 rounded-full text-sm hover:bg-gray-800 transition-colors"
          >
            Book a Free Demo
          </a>
        </motion.div>

      </div>
    </section>
  );
}
