import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { getCustomerLoyalty, adjustCustomerLoyalty } from '../../api/customers.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import { orderDisplayNo } from '../../utils/orderNumber.js';
import Badge from '../../components/ui/Badge.jsx';

const SEGMENT_STYLES = {
  new: 'bg-blue-500/10 text-blue-600',
  regular: 'bg-emerald-500/10 text-emerald-600',
  vip: 'bg-amber-500/10 text-amber-700',
  churned: 'bg-red-500/10 text-red-600',
};

function elapsed(d) {
  if (!d) return '';
  const ms = Date.now() - new Date(d).getTime();
  const hours = Math.floor(ms / 3600000);
  if (hours < 1) return `${Math.max(1, Math.floor(ms / 60000))}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

// Loyalty transaction type metadata
const TX_META = {
  earn:   { label: 'Earn',   colorClass: 'bg-emerald-500/10 text-emerald-700' },
  redeem: { label: 'Redeem', colorClass: 'bg-red-500/10 text-red-600' },
  adjust: { label: 'Adjust', colorClass: 'bg-amber-500/10 text-amber-700' },
};

function LoyaltySection({ restaurantId, customerId }) {
  const [loyalty, setLoyalty] = useState(null);
  const [loyaltyLoading, setLoyaltyLoading] = useState(true);
  const [loyaltyError, setLoyaltyError] = useState('');
  const [adjustPoints, setAdjustPoints] = useState('');
  const [adjustNote, setAdjustNote] = useState('');
  const [adjusting, setAdjusting] = useState(false);
  const [adjustError, setAdjustError] = useState('');

  const fetchLoyalty = () => {
    setLoyaltyLoading(true);
    setLoyaltyError('');
    getCustomerLoyalty(restaurantId, customerId)
      .then(({ data }) => setLoyalty(data))
      .catch(() => { setLoyaltyError("Couldn't load loyalty"); })
      .finally(() => setLoyaltyLoading(false));
  };

  useEffect(() => { fetchLoyalty(); }, [customerId]);

  const handleAdjust = async () => {
    const pts = parseInt(adjustPoints, 10);
    if (!adjustPoints || isNaN(pts)) return;
    setAdjusting(true);
    setAdjustError('');
    try {
      await adjustCustomerLoyalty(restaurantId, customerId, { points: pts, note: adjustNote.trim() || undefined });
      setAdjustPoints('');
      setAdjustNote('');
      fetchLoyalty();
    } catch (err) {
      setAdjustError(err?.response?.data?.error || 'Adjustment failed');
    } finally {
      setAdjusting(false);
    }
  };

  if (loyaltyLoading) {
    return (
      <div className="py-4">
        <div className="h-4 w-20 animate-pulse rounded bg-gray-100" />
      </div>
    );
  }

  if (loyaltyError) {
    return (
      <p className="text-[12px] text-red-500" role="alert" data-testid="loyalty-error">{loyaltyError}</p>
    );
  }

  if (!loyalty) return null;

  const { balance, transactions = [] } = loyalty;

  return (
    <div>
      <p className="mb-3 text-[11px] font-medium uppercase tracking-wider text-gray-400">Loyalty Points</p>

      {/* Balance card */}
      <div className="mb-4 flex items-center gap-3 rounded-2xl bg-amber-50 px-4 py-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-500/15">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#b45309" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v10M9.5 9.5C9.5 8.5 10.3 8 12 8s2.5.7 2.5 1.5c0 1.6-5 1.6-5 3.5S10.5 15 12 15s2.5-.6 2.5-1.5" />
          </svg>
        </div>
        <div>
          <p className="text-[11px] font-medium text-amber-700/70">Balance</p>
          <p
            data-testid="loyalty-balance"
            className="font-mono text-xl font-bold tabular-nums text-amber-800"
          >
            {balance.toLocaleString('en-IN')}
          </p>
        </div>
      </div>

      {/* Transaction history */}
      {transactions.length > 0 && (
        <div className="mb-4 space-y-1.5">
          {transactions.map((tx, i) => {
            const meta = TX_META[tx.type] || { label: tx.type, colorClass: 'bg-gray-100 text-gray-600' };
            const signed = tx.points > 0 ? `+${tx.points}` : `${tx.points}`;
            return (
              <div key={i} className="flex items-center justify-between rounded-xl bg-black/[0.02] px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${meta.colorClass}`}>
                    {meta.label}
                  </span>
                  <span className="text-[11px] text-gray-400">
                    {new Date(tx.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                  </span>
                </div>
                <span className={`font-mono text-sm font-semibold tabular-nums ${tx.points >= 0 ? 'text-emerald-700' : 'text-red-600'}`}>
                  {signed}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Adjust control */}
      <div className="rounded-xl border border-dashed border-gray-200 p-3">
        <p className="mb-2 text-[11px] font-medium text-gray-500">Adjust Points</p>
        <div className="flex flex-col gap-2">
          <div>
            <label htmlFor={`adj-pts-${customerId}`} className="sr-only">Adjust points</label>
            <input
              id={`adj-pts-${customerId}`}
              aria-label="Adjust points"
              type="number"
              placeholder="e.g. 20 or -10"
              value={adjustPoints}
              onChange={(e) => setAdjustPoints(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAdjust()}
              className="h-11 w-full rounded-lg bg-black/[0.04] px-3 text-sm tabular-nums text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10 sm:h-9"
            />
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Optional note…"
              value={adjustNote}
              onChange={(e) => setAdjustNote(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAdjust()}
              aria-label="Adjustment note"
              className="h-11 flex-1 rounded-lg bg-black/[0.04] px-3 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10 sm:h-9"
            />
            <button
              onClick={handleAdjust}
              disabled={adjusting || !adjustPoints}
              aria-label="Apply"
              className="h-11 shrink-0 rounded-lg bg-gray-900 px-5 text-[13px] font-medium text-white transition hover:bg-gray-800 disabled:opacity-40 sm:h-9 sm:px-4"
            >
              Apply
            </button>
          </div>
          {adjustError && (
            <p className="text-[11px] text-red-600" role="alert">{adjustError}</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CustomerDetailDrawer({ customerId, restaurantId, onClose }) {
  const restaurant = useRestaurant();
  const showLoyalty = hasPlanFeature(restaurant, 'loyaltyProgram');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [noteBody, setNoteBody] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [saving, setSaving] = useState(false);

  const fetchDetail = () => {
    axios.get(`/restaurants/${restaurantId}/customers/${customerId}`)
      .then(({ data }) => setData(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { fetchDetail(); }, [customerId]);

  const handleAddNote = async () => {
    if (!noteBody.trim()) return;
    setSaving(true);
    try {
      await axios.post(`/restaurants/${restaurantId}/customers/${customerId}/notes`, { body: noteBody });
      setNoteBody('');
      fetchDetail();
    } catch {}
    finally { setSaving(false); }
  };

  const handleAddTag = async () => {
    if (!tagInput.trim() || !data?.customer) return;
    const newTags = [...new Set([...(data.customer.tags || []), tagInput.trim()])];
    setSaving(true);
    try {
      await axios.patch(`/restaurants/${restaurantId}/customers/${customerId}`, { tags: newTags });
      setTagInput('');
      fetchDetail();
    } catch {}
    finally { setSaving(false); }
  };

  const handleRemoveTag = async (tag) => {
    if (!data?.customer) return;
    const newTags = (data.customer.tags || []).filter((t) => t !== tag);
    try {
      await axios.patch(`/restaurants/${restaurantId}/customers/${customerId}`, { tags: newTags });
      fetchDetail();
    } catch {}
  };

  const customer = data?.customer;
  const orders = data?.orders || [];
  const favoriteItems = data?.favoriteItems || [];
  const stats = data?.stats || {};

  return (
    <div className="fixed inset-0 z-50 flex justify-end" onClick={onClose}>
      <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" />
      {/* overscroll-contain: on a phone this panel is the full width, so a flick
          past the end must not scroll the customer list underneath it. */}
      <div className="relative h-full w-full max-w-xl overflow-y-auto overscroll-contain bg-white/95 shadow-2xl backdrop-blur-xl" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-white/80 px-4 py-3 sm:px-6 sm:py-5 backdrop-blur-xl border-b border-gray-100">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-3">
              <h2 className="truncate text-lg font-semibold text-gray-900">{customer?.name || customer?.phone || 'Customer'}</h2>
              {customer?.segment && (
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium capitalize ${SEGMENT_STYLES[customer.segment] || 'bg-gray-100 text-gray-500'}`}>
                  {customer.segment}
                </span>
              )}
            </div>
            {customer?.phone && <p className="mt-0.5 text-[13px] text-gray-400">{customer.phone}</p>}
          </div>
          {/* On a phone this panel is full-width, so there is no backdrop to tap:
              these are the only way out and the only way to reach the customer.
              44px on mobile, back to the compact 32px once there is room. */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {customer?.phone && (
              <>
                <a href={`https://wa.me/${customer.phone}`} target="_blank" rel="noreferrer"
                  className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 transition hover:bg-emerald-500/20"
                  aria-label="WhatsApp this customer"
                  title="WhatsApp">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/><path d="M12 2C6.477 2 2 6.477 2 12c0 1.89.525 3.66 1.438 5.168L2 22l4.832-1.438A9.955 9.955 0 0012 22c5.523 0 10-4.477 10-10S17.523 2 12 2zm0 18a7.96 7.96 0 01-4.106-1.138l-.294-.176-2.872.854.854-2.872-.176-.294A7.963 7.963 0 014 12c0-4.411 3.589-8 8-8s8 3.589 8 8-3.589 8-8 8z"/></svg>
                </a>
                <a href={`tel:${customer.phone}`}
                  className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-blue-500/10 text-blue-600 transition hover:bg-blue-500/20"
                  aria-label="Call this customer"
                  title="Call">
                  <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M22 16.92v3a2 2 0 01-2.18 2 19.79 19.79 0 01-8.63-3.07 19.5 19.5 0 01-6-6 19.79 19.79 0 01-3.07-8.67A2 2 0 014.11 2h3a2 2 0 012 1.72 12.84 12.84 0 00.7 2.81 2 2 0 01-.45 2.11L8.09 9.91a16 16 0 006 6l1.27-1.27a2 2 0 012.11-.45 12.84 12.84 0 002.81.7A2 2 0 0122 16.92z"/></svg>
                </a>
              </>
            )}
            <button onClick={onClose} aria-label="Close"
              className="flex h-11 w-11 sm:h-8 sm:w-8 items-center justify-center rounded-full bg-black/[0.04] text-gray-400 transition hover:bg-black/[0.08] hover:text-gray-600">
              <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path strokeLinecap="round" d="M6 18 18 6M6 6l12 12" /></svg>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex h-64 items-center justify-center">
            <div className="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-gray-800" />
          </div>
        ) : !customer ? (
          <div className="p-6 text-center text-gray-400">Customer not found</div>
        ) : (
          <div className="space-y-5 px-4 pb-8 pt-4 sm:px-6 sm:pb-6" style={{ paddingBottom: 'max(2rem, env(safe-area-inset-bottom))' }}>
            {/* Stats — 2-up on a phone. Four across leaves each tile ~70px, which
                is narrower than "Total Spend" and narrower than ₹1,23,456; the
                label wrapped to three lines and the figure clipped. */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
              {[
                { label: 'Orders', value: stats.totalOrders || 0 },
                { label: 'Total Spend', value: `₹${(stats.totalSpend || 0).toLocaleString('en-IN')}` },
                { label: 'Avg Order', value: `₹${stats.avgOrderValue || 0}` },
                { label: 'Last Visit', value: stats.daysSinceLastVisit != null ? `${stats.daysSinceLastVisit}d ago` : '—' },
              ].map((s) => (
                <div key={s.label} className="rounded-xl bg-black/[0.02] p-3 text-center">
                  <p className="text-[10px] font-medium uppercase tracking-wider text-gray-400">{s.label}</p>
                  <p className="mt-1 text-base font-semibold tabular-nums text-gray-900 sm:text-sm">{s.value}</p>
                </div>
              ))}
            </div>

            {/* Tags */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Tags</p>
              <div className="flex flex-wrap items-center gap-1.5">
                {(customer.tags || []).map((tag) => (
                  <span key={tag} className="inline-flex items-center gap-0.5 rounded-full bg-gray-900/5 py-1 pl-2.5 pr-0.5 text-[11px] font-medium text-gray-700">
                    {tag}
                    {/* A bare × glyph is a ~8px target. Deleting a tag by accident
                        is cheap to undo, but being unable to hit it is not. */}
                    <button
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-sm leading-none text-gray-400 hover:bg-gray-900/10 hover:text-gray-600"
                    >×</button>
                  </span>
                ))}
                <div className="flex gap-1">
                  <input type="text" placeholder="Add tag…" value={tagInput} onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddTag()}
                    aria-label="Add tag"
                    className="min-h-[36px] w-32 rounded-full bg-black/[0.03] px-3 text-[12px] text-gray-600 placeholder:text-gray-400 focus:outline-none focus:ring-1 focus:ring-gray-900/10 sm:w-24 sm:text-[11px]" />
                  {tagInput && (
                    <button onClick={handleAddTag} disabled={saving}
                      className="min-h-[36px] rounded-full bg-gray-900 px-3 text-[12px] font-medium text-white sm:text-[11px]">Add</button>
                  )}
                </div>
              </div>
            </div>

            {/* Favorite items */}
            {favoriteItems.length > 0 && (
              <div>
                <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Favorite Items</p>
                <div className="flex flex-wrap gap-2">
                  {favoriteItems.map((item) => (
                    <span key={item.name} className="rounded-full bg-amber-50 px-3 py-1 text-[12px] text-amber-700">
                      {item.name} ({item.count}×)
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Loyalty */}
            {showLoyalty && <LoyaltySection restaurantId={restaurantId} customerId={customerId} />}

            {/* Order history */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Order History</p>
              {orders.length > 0 ? (
                <div className="space-y-2">
                  {orders.map((o) => (
                    <div key={o._id} className="rounded-xl bg-black/[0.02] p-3">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[12px] font-semibold text-gray-900">
                            {orderDisplayNo(o)}
                          </span>
                          <Badge variant={o.status === 'served' || o.status === 'delivered' ? 'success' : o.status === 'cancelled' ? 'danger' : 'neutral'}>
                            {o.status?.replace(/_/g, ' ')}
                          </Badge>
                        </div>
                        <span className="text-[12px] font-semibold text-gray-700">₹{o.total}</span>
                      </div>
                      <p className="mt-1 truncate text-[11px] text-gray-400">
                        {(o.items || []).slice(0, 3).map((it) => it.name).join(', ')}
                        {(o.items || []).length > 3 ? `, +${o.items.length - 3} more` : ''}
                      </p>
                      <p className="mt-0.5 text-[11px] text-gray-300">
                        {new Date(o.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                        {o.paymentMethod && ` · ${o.paymentMethod}`}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[13px] text-gray-300">No orders found</p>
              )}
            </div>

            {/* Notes */}
            <div>
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Notes</p>
              {(customer.notes || []).length > 0 && (
                <div className="mb-3 space-y-2">
                  {[...customer.notes].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).map((n, i) => (
                    <div key={i} className="rounded-xl bg-amber-50 p-3">
                      <p className="text-sm text-gray-700">{n.body}</p>
                      <p className="mt-1 text-[11px] text-gray-400">{n.addedByName} · {elapsed(n.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <input type="text" value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add note…"
                  onKeyDown={(e) => e.key === 'Enter' && handleAddNote()}
                  aria-label="Add note"
                  className="min-h-[44px] flex-1 rounded-full bg-black/[0.04] px-4 text-sm text-gray-700 placeholder:text-gray-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-gray-900/10" />
                <button onClick={handleAddNote} disabled={saving || !noteBody.trim()}
                  className="min-h-[44px] shrink-0 rounded-full bg-gray-900 px-5 text-[13px] font-medium text-white disabled:opacity-50">Add</button>
              </div>
            </div>

            {/* Contact info */}
            <div className="rounded-2xl bg-black/[0.02] p-4">
              <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-gray-400">Details</p>
              {/* One column on a phone: "First visit: 12 Aug 2026" does not fit in
                  half of a 390px screen and was wrapping mid-date. */}
              <div className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                {customer.name && <div><span className="text-gray-400">Name:</span> <span className="text-gray-700">{customer.name}</span></div>}
                <div><span className="text-gray-400">Phone:</span> <span className="text-gray-700">{customer.phone}</span></div>
                <div><span className="text-gray-400">First visit:</span> <span className="text-gray-700">{new Date(customer.firstSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
                <div><span className="text-gray-400">Last visit:</span> <span className="text-gray-700">{customer.lastSeenAt ? new Date(customer.lastSeenAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—'}</span></div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
