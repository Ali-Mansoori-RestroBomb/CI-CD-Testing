'use client';

import { useMemo, useState } from 'react';
import { SEGMENTS, ANNUAL_MONTHS_FREE } from '../../data/pricing';

/**
 * What the software costs, on your numbers.
 *
 * ── What this replaced, and why ───────────────────────────────────────────
 *
 * There used to be an "ROI calculator" here. It multiplied the visitor's
 * revenue by a hardcoded 0.12 for "loyalty uplift", cut their order errors by
 * 90% and their order-taking staff cost by 75%, added the three together and
 * printed a rupee figure and a payback period. None of those coefficients came
 * from anything measured. It also carried a comparison table asserting that
 * other systems run an "8-12% error rate", a "15-30 min average" wait and
 * "Poor (documented complaints)" support, against "<1% error rate" for us.
 *
 * There is no version of that page that is honest, because the honesty problem
 * is the coefficients, not their values — we do not know what installing this
 * does to anybody's revenue, and a number that specific implies we do.
 *
 * So this computes the only thing we genuinely know: cost. Every input is the
 * visitor's own figure, every output is arithmetic on it plus our published
 * price, and the page says out loud that it models nothing about revenue.
 *
 * A smaller number that is true beats a large one that is invented, and a
 * buyer who checks one claim and finds it stands up will believe the next one.
 */

/** Cheapest real plan per segment, so "what would we pay" has a default. */
const ENTRY = SEGMENTS.map((s) => {
  const cheapest = s.plans
    .filter((p) => /^₹/.test(p.price))
    .reduce((a, b) => (Number(a.price.replace(/[₹,]/g, '')) <= Number(b.price.replace(/[₹,]/g, '')) ? a : b));
  return { key: s.key, label: s.label, plans: s.plans.filter((p) => /^₹/.test(p.price)), defaultTier: cheapest.tier };
});

const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;

function Field({ label, hint, value, onChange, prefix, suffix, min = 0, step = 1 }) {
  return (
    <label className="block">
      <span className="block text-[13px] font-medium text-hi">{label}</span>
      {hint && <span className="mt-0.5 block text-[12px] leading-relaxed text-low">{hint}</span>}
      <span className="mt-2 flex items-center gap-2 rounded-xl border border-glassline px-3 py-2 focus-within:border-ember/50">
        {prefix && <span className="text-[13px] text-low">{prefix}</span>}
        <input
          type="number"
          inputMode="numeric"
          min={min}
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value === '' ? '' : Math.max(min, Number(e.target.value)))}
          className="w-full min-w-0 bg-transparent text-[15px] tabular-nums text-hi outline-none"
        />
        {suffix && <span className="shrink-0 text-[12.5px] text-low">{suffix}</span>}
      </span>
    </label>
  );
}

export default function CostCompare() {
  const [segment, setSegment] = useState('restaurant');
  const seg = ENTRY.find((s) => s.key === segment) ?? ENTRY[0];
  const [tier, setTier] = useState(seg.defaultTier);
  const [ordersPerDay, setOrdersPerDay] = useState(120);
  const [payNow, setPayNow] = useState(3000);
  const [oneOff, setOneOff] = useState(0);
  const [commissionPct, setCommissionPct] = useState(0);
  const [commissionablePerDay, setCommissionablePerDay] = useState(0);
  const [avgBill, setAvgBill] = useState(400);

  const pickSegment = (key) => {
    const next = ENTRY.find((s) => s.key === key);
    setSegment(key);
    setTier(next.defaultTier);
  };

  const plan = seg.plans.find((p) => p.tier === tier) ?? seg.plans[0];
  const planMonthly = Number(plan.price.replace(/[₹,]/g, ''));

  const r = useMemo(() => {
    const n = (v) => (v === '' ? 0 : Number(v) || 0);
    const days = 365;
    const orders = n(ordersPerDay) * days;

    // Yearly is 10x monthly on every tier — see ANNUAL_MONTHS_FREE.
    const oursYear = planMonthly * (12 - ANNUAL_MONTHS_FREE);
    const commission = (n(commissionPct) / 100) * n(commissionablePerDay) * n(avgBill) * days;
    const yoursYear = n(payNow) * 12 + n(oneOff) + commission;

    return {
      orders,
      oursYear,
      yoursYear,
      commission,
      difference: yoursYear - oursYear,
      oursPerOrder: orders > 0 ? oursYear / orders : null,
      yoursPerOrder: orders > 0 ? yoursYear / orders : null,
    };
  }, [planMonthly, ordersPerDay, payNow, oneOff, commissionPct, commissionablePerDay, avgBill]);

  const cheaper = r.difference > 0;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold text-hi">Your numbers</h2>

        <div role="group" aria-label="Kind of place" className="mt-4 flex flex-wrap gap-2">
          {ENTRY.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={s.key === segment}
              onClick={() => pickSegment(s.key)}
              className={`rounded-full border px-3.5 py-1.5 text-[12.5px] transition-colors ${
                s.key === segment ? 'border-transparent bg-hi font-semibold text-void' : 'border-glassline text-mid hover:text-hi'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <label className="mt-5 block">
          <span className="block text-[13px] font-medium text-hi">Plan</span>
          <select
            value={tier}
            onChange={(e) => setTier(e.target.value)}
            className="mt-2 w-full rounded-xl border border-glassline bg-transparent px-3 py-2.5 text-[14px] text-hi outline-none focus:border-ember/50"
          >
            {seg.plans.map((p) => (
              /* bg-void on the option: a native dropdown paints its list with
                 the OS palette, and transparent text on white is unreadable. */
              <option key={p.tier} value={p.tier} className="bg-void text-hi">
                {p.name} — {p.price}/mo
              </option>
            ))}
          </select>
        </label>

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          <Field label="Orders a day" hint="Across every channel." value={ordersPerDay} onChange={setOrdersPerDay} />
          <Field label="What you pay now" hint="Software, per month." prefix="₹" suffix="/mo" step={100} value={payNow} onChange={setPayNow} />
          <Field label="Paid up front this year" hint="Setup, licence, AMC, hardware." prefix="₹" step={500} value={oneOff} onChange={setOneOff} />
          <Field label="Commission you pay" hint="On your own ordering link, if any." suffix="%" step={0.5} value={commissionPct} onChange={setCommissionPct} />
        </div>

        {Number(commissionPct) > 0 && (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <Field label="Orders that commission applies to" suffix="/day" value={commissionablePerDay} onChange={setCommissionablePerDay} />
            <Field label="Average bill on those" prefix="₹" step={25} value={avgBill} onChange={setAvgBill} />
          </div>
        )}
      </div>

      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold text-hi">Over a year</h2>

        <div className="mt-4 grid gap-3">
          <div className="rounded-2xl border border-ember/40 bg-glass p-5">
            <p className="text-[12px] uppercase tracking-[.09em] text-low">RestroBomb, {plan.name}</p>
            <p className="mt-1.5 text-[30px] font-semibold tabular-nums tracking-[-.03em] text-hi">{inr(r.oursYear)}</p>
            <p className="mt-1 text-[12.5px] text-mid">
              {inr(planMonthly)}/mo, paid yearly — {ANNUAL_MONTHS_FREE} months free
              {r.oursPerOrder !== null && <> · ₹{r.oursPerOrder.toFixed(2)} per order</>}
            </p>
          </div>

          <div className="rounded-2xl border border-glassline p-5">
            <p className="text-[12px] uppercase tracking-[.09em] text-low">What you told us you pay</p>
            <p className="mt-1.5 text-[30px] font-semibold tabular-nums tracking-[-.03em] text-hi">{inr(r.yoursYear)}</p>
            <p className="mt-1 text-[12.5px] text-mid">
              {inr(Number(payNow || 0) * 12)} in subscription
              {Number(oneOff) > 0 && <> · {inr(Number(oneOff))} up front</>}
              {r.commission > 0 && <> · {inr(r.commission)} in commission</>}
              {r.yoursPerOrder !== null && <> · ₹{r.yoursPerOrder.toFixed(2)} per order</>}
            </p>
          </div>
        </div>

        <div className="mt-4 rounded-2xl border border-glassline p-5">
          <p className="text-[13px] leading-relaxed text-mid">
            {r.difference === 0 ? (
              <>The two come to the same number.</>
            ) : (
              <>
                On these figures RestroBomb costs{' '}
                <span className="font-semibold text-hi">{inr(Math.abs(r.difference))} {cheaper ? 'less' : 'more'}</span>{' '}
                over a year.
                {!cheaper && ' Worth knowing before you talk to us rather than after.'}
              </>
            )}
          </p>
        </div>

        {/* Said plainly and not in a footnote. The page this replaced put a
            revenue uplift into the total; a reader who has seen one of those
            is right to check what this one is quietly adding. */}
        <p className="mt-5 text-[12.5px] leading-relaxed text-low">
          This compares what the software costs and nothing else. It does not
          estimate what changes about your revenue, your wastage or your staffing,
          because we have not measured those and a number that specific would imply
          we had. Prices are ours as published; everything else is what you typed.
        </p>
      </div>
    </div>
  );
}
