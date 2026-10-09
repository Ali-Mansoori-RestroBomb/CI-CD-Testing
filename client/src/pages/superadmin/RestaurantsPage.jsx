import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import HealthBadge from '../../components/superadmin/HealthBadge.jsx';
import {
  PLAN_FEATURES,
  getPlanDisplayName,
  SEGMENT_PLAN_TEMPLATES,
  FEATURE_LABELS,
  FEATURE_DESCRIPTIONS,
  getValidTemplateKeysForSegment,
  getSuperadminFeatureGroups,
  isPlanTemplateKeyValidForSegment,
} from '../../config/plans.js';
import PlanPriceBreakdown from '../../components/superadmin/PlanPriceBreakdown.jsx';

/* ─── Constants ───────────────────────────────────────────────────────── */

const ALL_FEATURE_KEYS = Object.keys(PLAN_FEATURES.starter).filter((k) => k !== 'tableLimit');
const PLAN_OPTIONS = [
  { value: 'marketing', label: 'Marketing Kit' },
  { value: 'starter', label: 'Starter' },
  { value: 'growth', label: 'Growth' },
  { value: 'pro', label: 'Pro' },
  { value: 'enterprise', label: 'Enterprise' },
  { value: 'custom', label: 'Custom' },
];
const BILLING_OPTIONS = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly (2 months free)' },
];
const TRIAL_OPTIONS = [
  { value: 0, label: 'No trial' },
  { value: 7, label: '7 days (2 tables max)' },
  { value: 14, label: '14 days (2 tables max)' },
];

const SEGMENT_META = {
  cafe: { label: 'Cafe', bg: 'bg-orange-500/10', text: 'text-orange-600' },
  qsr: { label: 'QSR', bg: 'bg-blue-500/10', text: 'text-blue-600' },
  cloud_kitchen: { label: 'Cloud', bg: 'bg-violet-500/10', text: 'text-violet-600' },
  restro: { label: 'Restro', bg: 'bg-emerald-500/10', text: 'text-emerald-600' },
  restro_hotel: { label: 'R+Hotel', bg: 'bg-cyan-500/10', text: 'text-cyan-600' },
  bar_restro: { label: 'Bar+R', bg: 'bg-pink-500/10', text: 'text-pink-600' },
  bar_restro_hotel: { label: 'B+R+H', bg: 'bg-rose-500/10', text: 'text-rose-600' },
  other: { label: 'Other', bg: 'bg-gray-500/10', text: 'text-gray-500' },
};

const SEGMENT_OPTIONS = [
  { value: '', label: '-- Not set --' },
  ...Object.entries(SEGMENT_META).map(([value, { label }]) => ({ value, label })),
];

const PAGE_SIZE = 50;

const TIER_COLORS = {
  starter: 'text-gray-500',
  growth: 'text-blue-600',
  pro: 'text-violet-600',
  enterprise: 'text-amber-600',
  custom: 'text-primary-600',
};

/* ─── Helpers ─────────────────────────────────────────────────────────── */

function getDefaultFeatureChecks(tier, overrides = {}) {
  const base = PLAN_FEATURES[tier] || PLAN_FEATURES.starter;
  const out = {};
  ALL_FEATURE_KEYS.forEach((k) => {
    out[k] = overrides[k] === true || (overrides[k] !== false && base[k] === true);
  });
  return out;
}

function timeSince(d) {
  if (!d) return null;
  const now = Date.now();
  const then = new Date(d).getTime();
  const days = Math.floor((now - then) / 86400000);
  if (days === 0) return 'today';
  if (days === 1) return '1d ago';
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

/* ─── Sub-components ──────────────────────────────────────────────────── */

function RestaurantInitial({ name, segment }) {
  const letter = (name || '?')[0].toUpperCase();
  const meta = SEGMENT_META[segment] || SEGMENT_META.other;
  return (
    <div className={`flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-xl text-xs font-bold ${meta.bg} ${meta.text}`}>
      {letter}
    </div>
  );
}

function StatusPill({ restaurant }) {
  const r = restaurant;
  const base = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium';
  if (r.isTestStore) return <span className={`${base} bg-gray-100 text-gray-500`}>Test</span>;
  if (r.isSuspended) return <span className={`${base} bg-red-50 text-red-600`}>Suspended</span>;
  if (r.paymentStatus === 'overdue') return <span className={`${base} bg-amber-50 text-amber-600`}>Overdue</span>;
  if (r.plan?.isActive) return <span className={`${base} bg-emerald-50 text-emerald-600`}>Active</span>;
  if (r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > new Date()) return <span className={`${base} bg-blue-50 text-blue-600`}>Trial</span>;
  return <span className={`${base} bg-gray-50 text-gray-400`}>Inactive</span>;
}

function SegmentChip({ segment }) {
  const meta = SEGMENT_META[segment];
  if (!meta) return <span className="text-gray-300">--</span>;
  return (
    <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${meta.bg} ${meta.text}`}>
      {meta.label}
    </span>
  );
}

function WarningDots({ count }) {
  if (!count) return <span className="text-gray-300">--</span>;
  return (
    <div className="flex items-center gap-0.5">
      {Array.from({ length: Math.min(count, 3) }).map((_, i) => (
        <span
          key={i}
          className={`h-2 w-2 rounded-full ${
            count >= 3 ? 'bg-red-500' : count >= 2 ? 'bg-amber-500' : 'bg-amber-400'
          }`}
        />
      ))}
      {count > 3 && <span className="ml-0.5 text-[10px] font-bold text-red-500">+{count - 3}</span>}
    </div>
  );
}

function ActionMenu({ restaurant, updatingId, onWarning, onPlan, onSuspend, onNavigate }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const r = restaurant;
  const busy = updatingId === r._id;

  useEffect(() => {
    if (!open) return;
    const handleClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        disabled={busy}
        className="flex h-7 w-7 items-center justify-center rounded-lg text-gray-400 transition hover:bg-black/5 hover:text-gray-600 disabled:opacity-40"
      >
        <svg width="15" height="15" fill="currentColor" viewBox="0 0 16 16">
          <circle cx="8" cy="3" r="1.5" />
          <circle cx="8" cy="8" r="1.5" />
          <circle cx="8" cy="13" r="1.5" />
        </svg>
      </button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-2xl bg-white/95 py-1.5 shadow-xl backdrop-blur-xl">
          <button
            onClick={() => { setOpen(false); onNavigate(r._id); }}
            className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-gray-700 transition hover:bg-black/[0.04]"
          >
            <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 0 1 0-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>
            View details
          </button>
          <div className="mx-3 my-1 h-px bg-black/5" />
          {!r.plan?.isActive && (
            <button
              onClick={() => { setOpen(false); onPlan(r, true); }}
              disabled={busy}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-emerald-600 transition hover:bg-emerald-500/[0.06] disabled:opacity-40"
            >
              <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
              Activate plan
            </button>
          )}
          {(r.plan?.isActive || (r.plan?.trialEndsAt && new Date(r.plan.trialEndsAt) > new Date())) && (
            <button
              onClick={() => { setOpen(false); onPlan(r, false); }}
              disabled={busy}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-gray-700 transition hover:bg-black/[0.04] disabled:opacity-40"
            >
              <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Z" /></svg>
              Edit plan
            </button>
          )}
          {!r.isSuspended && (
            <button
              onClick={() => { setOpen(false); onWarning(r); }}
              disabled={busy}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-amber-600 transition hover:bg-amber-500/[0.06] disabled:opacity-40"
            >
              <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" /></svg>
              Issue warning
            </button>
          )}
          <div className="mx-3 my-1 h-px bg-black/5" />
          {r.isSuspended ? (
            <button
              onClick={() => { setOpen(false); onSuspend(r, false); }}
              disabled={busy}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-gray-700 transition hover:bg-black/[0.04] disabled:opacity-40"
            >
              <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M13.5 10.5V6.75a4.5 4.5 0 1 1 9 0v3.75M3.75 21.75h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H3.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z" /></svg>
              Unsuspend
            </button>
          ) : (
            <button
              onClick={() => { setOpen(false); onSuspend(r, true); }}
              disabled={busy}
              className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-[13px] text-red-500 transition hover:bg-red-500/[0.06] disabled:opacity-40"
            >
              <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 0 0 5.636 5.636m12.728 12.728A9 9 0 0 1 5.636 5.636m12.728 12.728L5.636 5.636" /></svg>
              Suspend
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function FilterPill({ label, value, options, onChange }) {
  const active = !!value;
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`h-8 cursor-pointer appearance-none rounded-full px-3 pr-7 text-[13px] font-medium transition-all focus:outline-none ${
        active
          ? 'bg-primary-500/10 text-primary-600'
          : 'bg-black/[0.04] text-gray-500 hover:bg-black/[0.06]'
      }`}
      style={{
        backgroundImage: `url("data:image/svg+xml,%3Csvg width='10' height='6' viewBox='0 0 10 6' fill='none' xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M1 1L5 5L9 1' stroke='%239CA3AF' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")`,
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'right 10px center',
      }}
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

/* ─── Main Page ────────────────────────────────────────────────────────── */

export default function RestaurantsPage() {
  const [restaurants, setRestaurants] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState(null);
  const [planModal, setPlanModal] = useState(null);
  const [planModalError, setPlanModalError] = useState('');
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ segment: '', status: '', tier: '', healthRange: '', search: '', includeTestStores: false });
  const searchTimeout = useRef(null);
  const [searchInput, setSearchInput] = useState('');

  const fetchRestaurants = () => {
    const params = { page, limit: PAGE_SIZE };
    if (filters.segment) params.segment = filters.segment;
    if (filters.status) params.status = filters.status;
    if (filters.tier) params.tier = filters.tier;
    if (filters.healthRange) params.healthRange = filters.healthRange;
    if (filters.search) params.search = filters.search;
    if (filters.includeTestStores) params.includeTestStores = 'true';
    axios
      .get('/superadmin/restaurants', { params })
      .then(({ data }) => {
        setRestaurants(data.items);
        setTotal(data.total);
      })
      .catch(() => setError('Failed to load restaurants'))
      .finally(() => setLoading(false));
  };

  // A filter (or a committed search term, which lands in filters.search) can strand the
  // user on a page number that no longer has any rows — snap back to page 1 whenever the
  // filter set changes, and skip fetching with the about-to-be-stale page in that render
  // (the follow-up render, once page settles at 1, fetches once with the right params).
  const prevFiltersRef = useRef(filters);
  useEffect(() => {
    if (prevFiltersRef.current !== filters) {
      prevFiltersRef.current = filters;
      if (page !== 1) {
        setPage(1);
        return;
      }
    }
    fetchRestaurants();
  }, [filters, page]);

  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(page * PAGE_SIZE, total);

  const handleSearchChange = (val) => {
    setSearchInput(val);
    clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setFilters((f) => ({ ...f, search: val }));
    }, 350);
  };

  const activeFilterCount = [filters.segment, filters.status, filters.tier, filters.healthRange].filter(Boolean).length + (filters.includeTestStores ? 1 : 0);

  const formatDateForInput = (d) => {
    if (!d) return '';
    const date = new Date(d);
    if (Number.isNaN(date.getTime())) return '';
    return date.toISOString().slice(0, 10);
  };

  /* ─── Plan modal logic (preserved) ────────────────────────────── */

  const openPlanModal = (restaurant, activate) => {
    setPlanModalError('');
    const tier = restaurant.plan?.tier || 'starter';
    const overrides = restaurant.plan?.featureOverrides || {};
    const trialEndsAt = restaurant.plan?.trialEndsAt;
    const now = new Date();
    const trialDays = trialEndsAt && new Date(trialEndsAt) > now ? null : 0;
    setPlanModal({
      restaurant,
      activate,
      segment: restaurant.segment || '',
      planTier: tier,
      planTemplateKey: restaurant.plan?.planTemplateKey || '',
      planBillingInterval: restaurant.plan?.billingInterval || 'monthly',
      trialDays: trialDays ?? 0,
      currentPeriodEndsAt: formatDateForInput(restaurant.plan?.currentPeriodEndsAt),
      featureChecks: getDefaultFeatureChecks(tier, overrides),
      customLabel: restaurant.plan?.customLabel || '',
      customMonthlyPrice: restaurant.plan?.customMonthlyPrice != null ? String(restaurant.plan.customMonthlyPrice) : '',
    });
  };

  const applyTemplateInModal = (templateKey) => {
    if (!templateKey || !planModal) return;
    if (templateKey === 'custom') {
      setPlanModal((p) => ({ ...p, planTier: 'custom', planTemplateKey: 'custom', featureChecks: getDefaultFeatureChecks('custom') }));
      return;
    }
    const template = SEGMENT_PLAN_TEMPLATES[templateKey];
    if (template) {
      const overrides = template.featureOverrides || {};
      setPlanModal((p) => ({
        ...p,
        planTier: template.tier,
        planTemplateKey: templateKey,
        featureChecks: getDefaultFeatureChecks(template.tier, overrides),
        customLabel: template.tier === 'custom' ? template.label : p.customLabel,
        customMonthlyPrice: template.tier === 'custom' && template.monthlyPrice ? String(template.monthlyPrice) : p.customMonthlyPrice,
      }));
    }
  };

  const buildFeatureOverridesFromModal = () => {
    if (!planModal) return undefined;
    const templateKey = planModal.planTemplateKey;
    const template = templateKey && templateKey !== 'custom' ? SEGMENT_PLAN_TEMPLATES[templateKey] : null;
    if (template) {
      const templateOverrides = template.featureOverrides || {};
      const customizations = {};
      ALL_FEATURE_KEYS.forEach((key) => {
        const templateVal = templateOverrides[key] !== undefined ? templateOverrides[key] === true : (PLAN_FEATURES[template.tier] || PLAN_FEATURES.starter)[key] === true;
        if (planModal.featureChecks[key] !== templateVal) customizations[key] = planModal.featureChecks[key];
      });
      return Object.keys(customizations).length > 0 ? customizations : undefined;
    }
    const tierFeatures = PLAN_FEATURES[planModal.planTier] || PLAN_FEATURES.starter;
    const overrides = {};
    ALL_FEATURE_KEYS.forEach((key) => {
      const planDefault = tierFeatures[key] === true;
      if (planModal.featureChecks[key] !== planDefault) overrides[key] = planModal.featureChecks[key];
    });
    return Object.keys(overrides).length > 0 ? overrides : undefined;
  };

  const handleSavePlan = () => {
    if (!planModal?.restaurant) return;
    const { restaurant, activate, planTier, planBillingInterval, trialDays, currentPeriodEndsAt } = planModal;
    const templateKey =
      planModal.planTemplateKey && planModal.planTemplateKey !== 'custom'
        ? planModal.planTemplateKey
        : null;
    if (templateKey && !isPlanTemplateKeyValidForSegment(templateKey, planModal.segment)) {
      setPlanModalError('Selected plan template does not match segment.');
      return;
    }
    setPlanModalError('');
    setUpdatingId(restaurant._id);
    const payload = {
      planTier,
      planBillingInterval,
      trialDays: trialDays ?? 0,
      segment: planModal.segment || undefined,
      planTemplateKey: planModal.planTemplateKey && planModal.planTemplateKey !== 'custom' ? planModal.planTemplateKey : undefined,
      featureOverrides: buildFeatureOverridesFromModal(),
      customLabel: planTier === 'custom' && planModal.customLabel?.trim() ? planModal.customLabel.trim() : undefined,
      customMonthlyPrice: planTier === 'custom' && planModal.customMonthlyPrice !== '' ? Number(planModal.customMonthlyPrice) : undefined,
    };
    if (activate) payload.planActive = true;
    if (currentPeriodEndsAt && currentPeriodEndsAt.trim()) payload.currentPeriodEndsAt = currentPeriodEndsAt.trim();
    axios
      .patch(`/superadmin/restaurants/${restaurant._id}`, payload)
      .then(() => {
        setPlanModal(null);
        setPlanModalError('');
        fetchRestaurants();
      })
      .catch((err) => {
        const msg = err.response?.data?.error || 'Update failed';
        setPlanModalError(msg);
        setError(msg);
      })
      .finally(() => setUpdatingId(null));
  };

  const handleSuspend = (restaurant, suspend) => {
    setUpdatingId(restaurant._id);
    axios
      .patch(`/superadmin/restaurants/${restaurant._id}`, { suspend })
      .then(() => fetchRestaurants())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'))
      .finally(() => setUpdatingId(null));
  };

  const handleIssueWarning = (restaurant) => {
    const reason = window.prompt('Warning reason:');
    if (!reason || !reason.trim()) return;
    setUpdatingId(restaurant._id);
    axios
      .post(`/superadmin/restaurants/${restaurant._id}/warn`, { reason: reason.trim() })
      .then(() => fetchRestaurants())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'))
      .finally(() => setUpdatingId(null));
  };

  /* ─── Render ──────────────────────────────────────────────────── */

  return (
    <div className="min-h-screen space-y-6 px-8 py-8 lg:px-12 lg:py-10">
      {/* Header */}
      <div className="flex items-end justify-between">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight text-gray-900">Restaurants</h1>
          <p className="mt-1 text-[15px] text-gray-400">
            {loading ? 'Loading...' : `${total} restaurant${total !== 1 ? 's' : ''}`}
            {activeFilterCount > 0 && <span className="ml-1.5 text-primary-500">{activeFilterCount} filter{activeFilterCount > 1 ? 's' : ''}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate('/superadmin/restaurants/new')}
            className="flex h-9 items-center rounded-full border border-gray-200 px-5 text-[13px] font-medium text-gray-700 transition hover:bg-gray-50"
          >
            Full setup
          </button>
          <button
            onClick={() => navigate('/superadmin/restaurants/quick')}
            className="flex h-9 items-center gap-2 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white transition-all hover:bg-gray-800 hover:shadow-lg hover:shadow-gray-900/20 active:scale-[0.97]"
          >
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path strokeLinecap="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
            Quick create
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="flex items-center gap-3 rounded-2xl bg-red-50 px-5 py-3.5">
          <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" className="flex-shrink-0 text-red-400"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" /></svg>
          <p className="flex-1 text-[13px] text-red-600">{error}</p>
          <button onClick={() => setError('')} className="text-red-300 transition hover:text-red-500">
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
          </button>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <svg width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"><circle cx="11" cy="11" r="8" /><path strokeLinecap="round" d="m21 21-4.35-4.35" /></svg>
          <input
            type="text"
            placeholder="Search restaurants..."
            value={searchInput}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="h-8 w-56 rounded-full bg-black/[0.04] pl-9 pr-3 text-[13px] text-gray-700 placeholder:text-gray-400 transition-all focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          />
        </div>

        <FilterPill
          label="Status"
          value={filters.status}
          onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'trial', label: 'Trial' },
            { value: 'overdue', label: 'Overdue' },
            { value: 'suspended', label: 'Suspended' },
            { value: 'test', label: 'Test Stores' },
          ]}
        />
        <FilterPill
          label="Segment"
          value={filters.segment}
          onChange={(v) => setFilters((f) => ({ ...f, segment: v }))}
          options={Object.entries(SEGMENT_META).map(([v, { label }]) => ({ value: v, label }))}
        />
        <FilterPill
          label="Health"
          value={filters.healthRange}
          onChange={(v) => setFilters((f) => ({ ...f, healthRange: v }))}
          options={[
            { value: 'green', label: 'Healthy (70+)' },
            { value: 'yellow', label: 'At Risk (40-69)' },
            { value: 'red', label: 'Critical (<40)' },
          ]}
        />
        <FilterPill
          label="Tier"
          value={filters.tier}
          onChange={(v) => setFilters((f) => ({ ...f, tier: v }))}
          options={PLAN_OPTIONS}
        />

        <label className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-black/[0.04] px-3 text-[13px] text-gray-500 transition hover:bg-black/[0.06]">
          <input
            type="checkbox"
            checked={filters.includeTestStores}
            onChange={(e) => setFilters((f) => ({ ...f, includeTestStores: e.target.checked }))}
            className="h-3.5 w-3.5 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
          />
          Test stores
        </label>

        {activeFilterCount > 0 && (
          <button
            onClick={() => { setFilters({ segment: '', status: '', tier: '', healthRange: '', search: '', includeTestStores: false }); setSearchInput(''); }}
            className="flex h-8 items-center gap-1 rounded-full px-3 text-[13px] text-gray-400 transition hover:bg-black/[0.04] hover:text-gray-600"
          >
            <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            Clear
          </button>
        )}
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
        </div>
      ) : restaurants.length === 0 ? (
        <div className="flex h-52 flex-col items-center justify-center rounded-3xl bg-black/[0.02]">
          <p className="text-[15px] font-medium text-gray-400">No restaurants found</p>
          <p className="mt-1 text-[13px] text-gray-300">Try adjusting your filters</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-3xl bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="bg-black/[0.02]">
                  <th className="px-5 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Restaurant</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Status</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Plan</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Health</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Orders</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Complaints</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Warnings</th>
                  <th className="px-4 py-3 text-left text-[11px] font-medium uppercase tracking-wider text-gray-400">Last Order</th>
                  <th className="w-10 px-2 py-3" />
                </tr>
              </thead>
              <tbody>
                {restaurants.map((r) => {
                  const planLabel = r.plan?.tier ? (r.plan.customLabel || getPlanDisplayName(r.plan.tier)) : '--';
                  const tierColor = TIER_COLORS[r.plan?.tier] || 'text-gray-400';
                  return (
                    <tr
                      key={r._id}
                      className={`transition-colors hover:bg-black/[0.015] ${r.isTestStore ? 'opacity-55' : ''} ${r.isSuspended ? 'bg-red-500/[0.03]' : ''}`}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <RestaurantInitial name={r.name} segment={r.segment} />
                          <div className="min-w-0">
                            <button
                              onClick={() => navigate(`/superadmin/restaurants/${r._id}`)}
                              className="block truncate text-[14px] font-medium text-gray-900 transition hover:text-primary-600"
                            >
                              {r.name}
                            </button>
                            <div className="mt-0.5 flex items-center gap-2 text-[12px] text-gray-400">
                              {r.owner?.email && <span className="truncate max-w-[180px]">{r.owner.email}</span>}
                              {r.city && <><span className="text-gray-200">·</span><span>{r.city}</span></>}
                              {r.segment && <SegmentChip segment={r.segment} />}
                              {r.onboarding?.source === 'admin_quick' && !r.onboarding?.firstOwnerLoginAt && Date.now() - new Date(r.createdAt) > 86400000 && (
                                <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-800">Never logged in</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3.5"><StatusPill restaurant={r} /></td>
                      <td className="px-4 py-3.5">
                        <span className={`text-[13px] font-medium ${tierColor}`}>{planLabel}</span>
                        {r.plan?.billingInterval && (
                          <span className="ml-1 text-[11px] text-gray-300">{r.plan.billingInterval === 'yearly' ? '/yr' : '/mo'}</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5"><HealthBadge score={r.healthScore} /></td>
                      <td className="px-4 py-3.5">
                        <span className="text-[13px] tabular-nums text-gray-700">{(r.totalOrders ?? 0).toLocaleString('en-IN')}</span>
                      </td>
                      <td className="px-4 py-3.5">
                        {r.complaintScoreFlag ? (
                          <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700">{r.complaintScore ?? 0}%</span>
                        ) : (
                          <span className="text-[13px] text-gray-400">{r.complaintScore ?? 0}%</span>
                        )}
                      </td>
                      <td className="px-4 py-3.5"><WarningDots count={r.warningCount} /></td>
                      <td className="px-4 py-3.5">
                        <span className="text-[12px] text-gray-400">{timeSince(r.lastOrderAt) || '--'}</span>
                      </td>
                      <td className="px-2 py-3.5">
                        <ActionMenu
                          restaurant={r}
                          updatingId={updatingId}
                          onWarning={handleIssueWarning}
                          onPlan={openPlanModal}
                          onSuspend={handleSuspend}
                          onNavigate={(id) => navigate(`/superadmin/restaurants/${id}`)}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination */}
      {!loading && total > 0 && (
        <div className="flex items-center justify-between px-1">
          <p className="text-[13px] text-gray-400">
            Showing {rangeStart}–{rangeEnd} of {total}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="flex h-8 items-center rounded-full bg-black/[0.04] px-3.5 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-black/[0.04]"
            >
              Prev
            </button>
            <span className="text-[13px] text-gray-400">
              Page {page} of {lastPage}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(lastPage, p + 1))}
              disabled={page >= lastPage}
              className="flex h-8 items-center rounded-full bg-black/[0.04] px-3.5 text-[13px] font-medium text-gray-600 transition hover:bg-black/[0.06] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-black/[0.04]"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* ─── Plan Modal ───────────────────────────────────────────── */}
      {planModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-xl p-4" onClick={() => setPlanModal(null)}>
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-white/95 shadow-2xl backdrop-blur-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal header */}
            <div className="sticky top-0 z-10 flex items-center justify-between bg-white/80 px-7 py-5 backdrop-blur-xl rounded-t-3xl">
              <div>
                <h3 className="text-lg font-semibold text-gray-900">
                  {planModal.activate ? 'Activate Plan' : 'Edit Plan'}
                </h3>
                <p className="mt-0.5 text-[13px] text-gray-400">{planModal.restaurant?.name}</p>
              </div>
              <button
                onClick={() => setPlanModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600"
              >
                <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Modal body */}
            <div className="space-y-6 px-7 pb-5">
              {planModalError && (
                <div className="rounded-2xl bg-red-50 px-4 py-3 text-[13px] text-red-600">
                  {planModalError}
                </div>
              )}

              {/* Segment */}
              <div>
                <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Segment</label>
                <select
                  value={planModal.segment}
                  onChange={(e) => {
                    setPlanModalError('');
                    setPlanModal((p) => ({ ...p, segment: e.target.value, planTemplateKey: '' }));
                  }}
                  className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                >
                  {SEGMENT_OPTIONS.map((o) => (
                    <option key={o.value || 'none'} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>

              {/* Template */}
              <div>
                <label className="mb-2.5 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Template</label>
                <div className="flex flex-wrap gap-2.5">
                  {getValidTemplateKeysForSegment(planModal.segment).map((key) => {
                    const t = key === 'custom' ? { label: 'Custom' } : SEGMENT_PLAN_TEMPLATES[key];
                    if (!t) return null;
                    const isSelected = planModal.planTemplateKey === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setPlanModalError('');
                          applyTemplateInModal(key);
                        }}
                        className={`flex flex-col items-start rounded-2xl px-4 py-3 text-left transition-all ${
                          isSelected
                            ? 'bg-primary-500/10 shadow-sm'
                            : 'bg-black/[0.03] hover:bg-black/[0.05]'
                        }`}
                      >
                        <span className={`text-[14px] font-medium ${isSelected ? 'text-primary-700' : 'text-gray-700'}`}>{t.label}</span>
                        {key !== 'custom' && t.monthlyPrice != null && (
                          <span className="text-[12px] text-gray-400">
                            ₹{t.monthlyPrice}/mo · ₹{t.yearlyPrice ?? t.monthlyPrice * 10}/yr
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Plan + Billing */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Plan tier</label>
                  <select
                    value={planModal.planTier}
                    onChange={(e) => {
                      setPlanModalError('');
                      setPlanModal((p) => ({
                        ...p,
                        planTier: e.target.value,
                        planTemplateKey: '',
                        featureChecks: getDefaultFeatureChecks(e.target.value),
                      }));
                    }}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  >
                    {PLAN_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Billing</label>
                  <select
                    value={planModal.planBillingInterval}
                    onChange={(e) => setPlanModal((p) => ({ ...p, planBillingInterval: e.target.value }))}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  >
                    {BILLING_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Trial + Valid until */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Trial</label>
                  <select
                    value={planModal.trialDays ?? 0}
                    onChange={(e) => setPlanModal((p) => ({ ...p, trialDays: Number(e.target.value) }))}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  >
                    {TRIAL_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Valid until</label>
                  <input
                    type="date"
                    value={planModal.currentPeriodEndsAt ?? ''}
                    onChange={(e) => setPlanModal((p) => ({ ...p, currentPeriodEndsAt: e.target.value }))}
                    className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                  />
                </div>
              </div>

              {/* Features */}
              <div>
                <p className="mb-3 text-[12px] font-medium uppercase tracking-wider text-gray-400">Features</p>
                <div className="space-y-4 rounded-2xl bg-black/[0.02] p-5">
                  {getSuperadminFeatureGroups(planModal.segment).map(([title, keys]) => (
                    <div key={title}>
                      <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">{title}</p>
                      <div className="flex flex-wrap gap-x-5 gap-y-2">
                        {keys.filter((k) => ALL_FEATURE_KEYS.includes(k)).map((key) => (
                          <label key={key} className="flex cursor-pointer items-center gap-2 text-[14px] text-gray-700" title={FEATURE_DESCRIPTIONS[key]}>
                            <input
                              type="checkbox"
                              checked={planModal.featureChecks[key] === true}
                              onChange={() => {
                                setPlanModalError('');
                                setPlanModal((p) => ({
                                  ...p,
                                  featureChecks: { ...p.featureChecks, [key]: !p.featureChecks[key] },
                                }));
                              }}
                              className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                            />
                            {FEATURE_LABELS[key] || key}
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Custom plan fields */}
              {planModal.planTier === 'custom' && (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Custom label</label>
                    <input
                      type="text"
                      value={planModal.customLabel}
                      onChange={(e) => setPlanModal((p) => ({ ...p, customLabel: e.target.value }))}
                      className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                      placeholder="e.g. Special Cafe Deal"
                    />
                  </div>
                  <div>
                    <label className="mb-2 block text-[12px] font-medium uppercase tracking-wider text-gray-400">Monthly price</label>
                    <input
                      type="number"
                      min={0}
                      value={planModal.customMonthlyPrice}
                      onChange={(e) => setPlanModal((p) => ({ ...p, customMonthlyPrice: e.target.value }))}
                      className="w-full rounded-xl bg-black/[0.03] px-4 py-3 text-[14px] text-gray-700 transition focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                      placeholder="For billing records"
                    />
                  </div>
                </div>
              )}

              <PlanPriceBreakdown
                featureChecks={planModal.featureChecks}
                planTemplateKey={planModal.planTemplateKey}
                planTier={planModal.planTier}
              />
            </div>

            {/* Modal footer */}
            <div className="sticky bottom-0 flex justify-end gap-3 bg-white/80 px-7 py-5 backdrop-blur-xl rounded-b-3xl">
              <button
                type="button"
                onClick={() => setPlanModal(null)}
                className="rounded-full bg-black/[0.04] px-5 py-2.5 text-[14px] font-medium text-gray-600 transition hover:bg-black/[0.08]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSavePlan}
                disabled={updatingId === planModal.restaurant._id}
                className={`rounded-full px-6 py-2.5 text-[14px] font-medium text-white shadow-lg transition-all active:scale-[0.97] disabled:opacity-50 ${
                  planModal.activate
                    ? 'bg-emerald-500 shadow-emerald-500/25 hover:bg-emerald-600'
                    : 'bg-gray-900 shadow-gray-900/20 hover:bg-gray-800'
                }`}
              >
                {planModal.activate ? 'Activate' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
