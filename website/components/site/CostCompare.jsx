'use client';

import { useMemo, useState } from 'react';
import { PRICE_FROM, PRICE_PERIOD } from '../../data/pricing';

/**
 * What your current software costs you in a year.
 *
 * ── Two rewrites, and why ─────────────────────────────────────────────────
 *
 * This route was an "ROI calculator". It multiplied the visitor's revenue by a
 * hardcoded 0.12 for "loyalty uplift", cut their order errors by 90% and their
 * order-taking staff cost by 75%, added the three together and printed a rupee
 * figure and a payback period. None of those coefficients came from anything
 * measured. It also carried a table asserting that other systems run an "8-12%
 * error rate" with "Poor (documented complaints)" support.
 *
 * It became a cost comparison: our published plan price against theirs. That
 * was honest, and it died when the site stopped publishing plan prices — a
 * comparison needs two numbers and we now publish one.
 *
 * So it adds up one side. Every input is the visitor's own figure, the output
 * is arithmetic on it, and the only thing it says about us is the starting
 * price that is on the pricing page anyway. Totalling what somebody already
 * pays is useful on its own: most owners have never added the AMC and the
 * commission to the monthly licence, and the number is usually a surprise.
 */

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
  const [ordersPerDay, setOrdersPerDay] = useState(120);
  const [payNow, setPayNow] = useState(3000);
  const [oneOff, setOneOff] = useState(0);
  const [commissionPct, setCommissionPct] = useState(0);
  const [commissionablePerDay, setCommissionablePerDay] = useState(0);
  const [avgBill, setAvgBill] = useState(400);

  const r = useMemo(() => {
    const n = (v) => (v === '' ? 0 : Number(v) || 0);
    const days = 365;
    const orders = n(ordersPerDay) * days;

    const subscription = n(payNow) * 12;
    const commission = (n(commissionPct) / 100) * n(commissionablePerDay) * n(avgBill) * days;
    const total = subscription + n(oneOff) + commission;

    return { orders, subscription, commission, upfront: n(oneOff), total, perOrder: orders > 0 ? total / orders : null };
  }, [ordersPerDay, payNow, oneOff, commissionPct, commissionablePerDay, avgBill]);

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
      <div className="min-w-0">
        <h2 className="text-[16px] font-semibold text-hi">What you pay now</h2>
        <p className="mt-2 max-w-[46ch] text-[13px] leading-relaxed text-mid">
          Everything that leaves your account because of the software — not just the line on the monthly invoice.
        </p>

        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <Field label="Orders a day" hint="Across every channel." value={ordersPerDay} onChange={setOrdersPerDay} />
          <Field label="Monthly subscription" hint="What the licence costs." prefix="₹" suffix="/mo" step={100} value={payNow} onChange={setPayNow} />
          <Field label="Paid up front this year" hint="Setup, AMC, licence, hardware." prefix="₹" step={500} value={oneOff} onChange={setOneOff} />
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

        <div className="mt-4 rounded-2xl border border-ember/40 bg-glass p-5">
          <p className="text-[12px] uppercase tracking-[.09em] text-low">Your current software</p>
          <p className="mt-1.5 text-[34px] font-semibold tabular-nums tracking-[-.03em] text-hi">{inr(r.total)}</p>
          <p className="mt-1 text-[12.5px] text-mid">
            {inr(r.subscription)} in subscription
            {r.upfront > 0 && <> · {inr(r.upfront)} up front</>}
            {r.commission > 0 && <> · {inr(r.commission)} in commission</>}
          </p>
        </div>

        {r.perOrder !== null && (
          <div className="mt-3 rounded-2xl border border-glassline p-5">
            <p className="text-[12px] uppercase tracking-[.09em] text-low">Per order</p>
            <p className="mt-1.5 text-[24px] font-semibold tabular-nums tracking-[-.025em] text-hi">₹{r.perOrder.toFixed(2)}</p>
            <p className="mt-1 text-[12.5px] text-mid">
              Across {Math.round(r.orders).toLocaleString('en-IN')} orders a year.
            </p>
          </div>
        )}

        <div className="mt-3 rounded-2xl border border-glassline p-5">
          <p className="text-[13px] leading-relaxed text-mid">
            Ours starts at <span className="font-semibold text-hi">{PRICE_FROM} {PRICE_PERIOD}</span> and is
            quoted per outlet against what you actually run. Bring this figure to the call and we will put
            ours next to it — including when yours is already the better deal.
          </p>
        </div>

        {/* Said plainly and not in a footnote. The page this replaced put an
            invented revenue uplift into its total; a reader who has met one of
            those is right to check what this one is quietly adding. */}
        <p className="mt-5 text-[12.5px] leading-relaxed text-low">
          This adds up software cost and nothing else. It does not estimate what changes
          about your revenue, your wastage or your staffing, because we have not measured
          those and a number that specific would imply we had. Every figure above is what
          you typed.
        </p>
      </div>
    </div>
  );
}
