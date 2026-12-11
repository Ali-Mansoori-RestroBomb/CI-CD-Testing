// Orders filter model. Action presets map a one-tap "what needs doing" chip to the
// underlying (status, payment) filters and to a count key in summary.countsByAction.

export const ACTION_PRESETS = [
  { key: 'needs_approval', label: 'Needs approval', status: 'pending_approval', payment: '', danger: true },
  { key: 'in_kitchen', label: 'In kitchen', status: 'received,preparing', payment: '' },
  { key: 'ready', label: 'Ready', status: 'ready', payment: '' },
  { key: 'out_for_delivery', label: 'Out for delivery', status: 'out_for_delivery', payment: '' },
  { key: 'to_settle', label: 'To settle', status: 'served,delivered', payment: 'unpaid' },
  { key: 'cancelled', label: 'Cancelled', status: 'cancelled,rejected', payment: '' },
];

const BY_KEY = Object.fromEntries(ACTION_PRESETS.map((p) => [p.key, p]));

export const presetLabel = (key) => BY_KEY[key]?.label || key;

// Which preset (if any) exactly matches the current status + payment filters.
export function activePreset(statusFilter, paymentFilter) {
  const s = statusFilter || '';
  const p = paymentFilter || '';
  return ACTION_PRESETS.find((x) => x.status === s && x.payment === p)?.key || null;
}

export const PAYMENT_LABEL = { paid: 'Paid', unpaid: 'Unpaid' };
/** How the bill was tendered. A split bill matches every method it used. */
export const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', card: 'Card', online: 'Online' };
export const METHOD_OPTIONS = Object.entries(METHOD_LABEL).map(([value, label]) => ({ value, label }));
export const SOURCE_LABEL = { direct: 'Direct', swiggy: 'Swiggy', zomato: 'Zomato' };
