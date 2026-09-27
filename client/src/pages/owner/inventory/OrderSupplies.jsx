/**
 * OrderSupplies — Purchase Orders + Suppliers management.
 *
 * Design (ui-ux-pro-max: flat/ops dashboard style):
 *   - Orange primary #ea580c (primary-* tokens), gray neutrals
 *   - Status badges: draft=neutral, sent=info, partial=warning,
 *     received=success, cancelled=danger
 *   - Inline SVG icons, no emoji
 *   - Two sub-tabs: "Purchase Orders" and "Suppliers"
 *   - Back-to-home affordance (navigate -1)
 *
 * Accepts prefillItems via useLocation().state?.prefillItems
 *   Shape: [{ ingredientId, name, qty }]
 *   → auto-opens create-PO form with those rows pre-populated
 *
 * Endpoints (exact shapes from InventoryPage.jsx):
 *   GET  /restaurants/:rid/inventory/purchase-orders     → { orders: [] }
 *   GET  /restaurants/:rid/inventory/ingredients         → []
 *   GET  /restaurants/:rid/inventory/suppliers           → []
 *   POST /restaurants/:rid/inventory/purchase-orders     → create PO
 *   PATCH /restaurants/:rid/inventory/purchase-orders/:id/status → status transition
 *   POST /restaurants/:rid/inventory/purchase-orders/:id/receive → stock-up
 *   POST /restaurants/:rid/inventory/suppliers           → create supplier
 *   PATCH /restaurants/:rid/inventory/suppliers/:id      → update supplier
 *   DELETE /restaurants/:rid/inventory/suppliers/:id     → delete supplier
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';

/* ─── WhatsApp helpers ───────────────────────────────────────────────────── */

/**
 * Normalise a supplier phone number into the digit-only form wa.me expects.
 *
 * Rules (India-first app):
 *  1. Strip everything that isn't a digit.
 *  2. Drop a single leading '0' if present.
 *  3. Exactly 10 digits remaining → prepend '91' (India country code).
 *  4. 11+ digits → treat as already-international, keep as-is.
 *  5. < 10 digits → return null (unusable).
 *
 * Returns a digit-only string (no '+', spaces, dashes) or null.
 */
export function normalizeWaPhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/\D/g, '');
  // Drop a single leading zero (common Indian local format: 0XXXXXXXXXX)
  if (digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length < 10) return null;
  if (digits.length === 10) return '91' + digits;
  return digits; // 11+ — assume country code present
}

/**
 * Build the plain-text WhatsApp message for a purchase order.
 *
 * @param {object} po – the PO document from the API
 * @param {object} supplier – matched supplier object (may be null)
 * @param {Map}    ingredientsById – Map<_id, ingredient>
 * @param {string} restaurantName
 * @returns {string}
 */
export function buildPoWhatsAppText(po, supplier, ingredientsById, restaurantName) {
  const greeting = supplier?.contactName || supplier?.name || 'there';
  const poRef = po.poNumber ? ` ${po.poNumber}` : '';
  const from = restaurantName || 'our kitchen';

  // 9 Teas #22: only what was actually ordered — older POs may still carry
  // qty-0 rows saved from "Add this supplier's items".
  const lines = (po.items || [])
    .filter((item) => Number(item.orderedQty) > 0)
    .map((item) => {
      const name =
        item.ingredientName ||
        ingredientsById.get(String(item.ingredientId?._id ?? item.ingredientId))?.name ||
        'Item';
      const unit =
        ingredientsById.get(String(item.ingredientId?._id ?? item.ingredientId))?.unit || '';
      return `- ${name} — ${item.orderedQty}${unit ? ' ' + unit : ''}`;
    })
    .join('\n');

  const notesPart = po.notes ? `\nNote: ${po.notes}` : '';

  return (
    `Hello ${greeting},\n\nOrder${poRef} from ${from}:\n${lines}${notesPart}\n\nPlease confirm availability and delivery time. Thank you.`
  );
}

/* ─── helpers ────────────────────────────────────────────────────────────── */

const NUM_CLS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

const STATUS_VARIANT = {
  draft: 'neutral',
  sent: 'info',
  partial: 'warning',
  received: 'success',
  cancelled: 'danger',
};

/* ─── Inline SVG icons ───────────────────────────────────────────────────── */

function IconArrowLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconX() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden="true">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function IconShoppingCart() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </svg>
  );
}

function IconUsers() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function IconTruck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5" aria-hidden="true">
      <rect x="1" y="3" width="15" height="13" rx="1" />
      <path d="M16 8h4l3 3v5h-7V8z" />
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

/** Official WhatsApp brand glyph (path from WhatsApp SVG logo, simplified). */
function IconWhatsApp({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" />
    </svg>
  );
}

/* ─── groupPrefillBySupplier ─────────────────────────────────────────────
 *
 * Given:
 *   prefillItems  [{ ingredientId, name, qty }]
 *   ingredients   full list from API (each may have supplierId as populated object or bare string)
 *   suppliers     full list from API
 *
 * Returns an array of group objects — one per unique supplier (plus one for
 * items with no supplier):
 *   { supplierId: string|null, supplierName: string, items: [{ ingredientId, name, unit, qty }] }
 *
 * Items whose ingredient is not found in the ingredients list are placed in
 * the null (No supplier) group.
 * ─────────────────────────────────────────────────────────────────────────── */

export function groupPrefillBySupplier(prefillItems, ingredients, suppliers) {
  // Build lookup: ingredientId → ingredient record
  const ingById = new Map(ingredients.map((i) => [String(i._id), i]));
  // Build lookup: supplierId → supplier record
  const supById = new Map(suppliers.map((s) => [String(s._id), s]));

  // Map: supplierId-or-null → { supplierId, supplierName, items[] }
  const groups = new Map();

  for (const p of prefillItems) {
    const ing = ingById.get(String(p.ingredientId));
    // Resolve supplierId: prefer populated _id, else bare string, else null
    const rawSid = ing?.supplierId?._id ?? ing?.supplierId ?? null;
    const sidKey = rawSid ? String(rawSid) : null;
    const supplierObj = sidKey ? supById.get(sidKey) ?? null : null;

    if (!groups.has(sidKey)) {
      groups.set(sidKey, {
        supplierId: sidKey,
        supplierName: supplierObj?.name ?? 'No supplier',
        items: [],
      });
    }
    // Seed unitCost from ingredient's last known price if > 0
    const lastPrice = ing?.costPerUnit > 0 ? String(ing.costPerUnit) : '';
    groups.get(sidKey).items.push({
      ingredientId: p.ingredientId,
      name: p.name ?? ing?.name ?? p.ingredientId,
      unit: ing?.unit ?? '',
      qty: String(p.qty ?? ''),
      unitCost: lastPrice,
    });
  }

  // Sort: named suppliers first, null group last
  const arr = Array.from(groups.values());
  arr.sort((a, b) => {
    if (a.supplierId === null) return 1;
    if (b.supplierId === null) return -1;
    return a.supplierName.localeCompare(b.supplierName);
  });
  return arr;
}

/* ─── BatchDraftPanel ─────────────────────────────────────────────────────
 *
 * Renders one card per supplier group when the user arrives from Restock
 * via prefillItems. Each card has editable qty + remove-row + Create PO.
 * A "Create all" button at the top runs each group's POST sequentially.
 *
 * Props:
 *   groups        – initial array from groupPrefillBySupplier (must not change)
 *   restaurantId  – string
 *   restaurantName – string (for WhatsApp text)
 *   ingredients   – full ingredient list (for unit lookup)
 *   suppliers     – full supplier list (for WhatsApp)
 *   onAllDone     – called after all groups in a "Create all" are done
 *   onGroupDone   – called after a single group's PO is created; (createdPo) =>
 *   onClose       – called when user dismisses (no more groups pending)
 *   setError      – bubble errors up to parent
 * ─────────────────────────────────────────────────────────────────────────── */

function BatchDraftPanel({
  groups: initialGroups,
  restaurantId,
  restaurantName,
  ingredients,
  suppliers,
  onGroupDone,
  onAllDone,
  onClose,
  setError,
}) {
  // Local state: mutable per-group data (editable qty / unitCost / removed rows)
  const [groupStates, setGroupStates] = useState(() =>
    initialGroups.map((g) => ({
      ...g,
      notes: '',
      items: g.items.map((it) => ({ ...it, unitCost: it.unitCost ?? '' })),
      done: false,
      creating: false,
    }))
  );

  const pendingGroups = groupStates.filter((g) => !g.done);

  // Update a row qty within a group
  const setQty = (gIdx, iIdx, val) => {
    setGroupStates((prev) => {
      const next = prev.map((g, gi) =>
        gi !== gIdx
          ? g
          : {
              ...g,
              items: g.items.map((it, ii) => (ii !== iIdx ? it : { ...it, qty: val })),
            }
      );
      return next;
    });
  };

  // Update a row unitCost within a group
  const setUnitCost = (gIdx, iIdx, val) => {
    setGroupStates((prev) => {
      const next = prev.map((g, gi) =>
        gi !== gIdx
          ? g
          : {
              ...g,
              items: g.items.map((it, ii) => (ii !== iIdx ? it : { ...it, unitCost: val })),
            }
      );
      return next;
    });
  };

  // Remove a row from a group
  const removeRow = (gIdx, iIdx) => {
    setGroupStates((prev) => {
      const next = prev.map((g, gi) =>
        gi !== gIdx
          ? g
          : { ...g, items: g.items.filter((_, ii) => ii !== iIdx) }
      );
      return next;
    });
  };

  const setNotes = (gIdx, val) => {
    setGroupStates((prev) =>
      prev.map((g, gi) => (gi !== gIdx ? g : { ...g, notes: val }))
    );
  };

  // Create a single group's PO
  const createGroup = async (gIdx) => {
    const g = groupStates[gIdx];
    if (g.creating || g.done) return;

    setGroupStates((prev) =>
      prev.map((x, i) => (i === gIdx ? { ...x, creating: true } : x))
    );

    const payload = {
      notes: g.notes,
      // 9 Teas #22: a row with no quantity was not ordered.
      items: g.items
        .filter((it) => it.ingredientId && Number(it.qty) > 0)
        .map((it) => ({
          ingredientId: it.ingredientId,
          ingredientName: it.name || '',
          orderedQty: Number(it.qty) || 0,
          unitCost: Number(it.unitCost) || 0,
        })),
    };
    // Only include supplierId if the group has one
    if (g.supplierId) payload.supplierId = g.supplierId;

    try {
      const res = await axios.post(
        `/restaurants/${restaurantId}/inventory/purchase-orders`,
        payload
      );
      const createdPo = res.data?.order || res.data;
      setGroupStates((prev) =>
        prev.map((x, i) => (i === gIdx ? { ...x, done: true, creating: false } : x))
      );
      if (onGroupDone) onGroupDone(createdPo, g.supplierId);
    } catch (err) {
      setGroupStates((prev) =>
        prev.map((x, i) => (i === gIdx ? { ...x, creating: false } : x))
      );
      if (setError) setError(err.response?.data?.error || 'Failed to create purchase order');
    }
  };

  // Create all remaining groups sequentially
  const createAll = async () => {
    for (let i = 0; i < groupStates.length; i++) {
      if (!groupStates[i].done) await createGroup(i);
    }
    if (onAllDone) onAllDone();
  };

  const allDone = groupStates.every((g) => g.done);

  // If all done, auto-dismiss panel
  useEffect(() => {
    if (allDone && groupStates.length > 0) {
      onClose?.();
    }
  }, [allDone]); // eslint-disable-line react-hooks/exhaustive-deps

  if (pendingGroups.length === 0) return null;

  return (
    <div className="space-y-4">
      {/* Panel header */}
      <div className="flex items-center justify-between rounded-lg border border-orange-200 bg-orange-50 px-4 py-3">
        <div className="flex items-center gap-2 text-sm text-orange-800">
          <IconTruck />
          <span>
            <span className="font-semibold">
              Create {pendingGroups.length} purchase order{pendingGroups.length !== 1 ? 's' : ''}
            </span>
            {' '}— grouped by supplier from Restock
          </span>
        </div>
        <div className="flex items-center gap-2">
          {pendingGroups.length > 1 && (
            <button
              type="button"
              onClick={createAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-white px-3 py-1.5 text-xs font-medium text-orange-700 shadow-sm transition-colors hover:bg-orange-100 cursor-pointer focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-offset-1"
            >
              Create all
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-orange-600 hover:text-orange-800 cursor-pointer"
            aria-label="Dismiss batch panel"
          >
            <IconX />
          </button>
        </div>
      </div>

      {/* One card per group */}
      {groupStates.map((g, gIdx) => {
        if (g.done) return null;
        const isNoSupplier = g.supplierId === null;
        return (
          <Card key={g.supplierId ?? '__no_supplier__'}>
            {/* Card header */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div
                  className={`flex h-7 w-7 items-center justify-center rounded-md ${
                    isNoSupplier
                      ? 'bg-gray-100 text-gray-400'
                      : 'bg-primary-50 text-primary-600'
                  }`}
                >
                  <IconUsers />
                </div>
                <div>
                  <div className="text-sm font-semibold text-gray-900">
                    {isNoSupplier ? (
                      <span className="italic text-gray-500">No supplier</span>
                    ) : (
                      g.supplierName
                    )}
                  </div>
                  <div className="text-xs text-gray-400">
                    {g.items.length} item{g.items.length !== 1 ? 's' : ''}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={g.creating}
                onClick={() => createGroup(gIdx)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1
                  ${g.creating
                    ? 'border-gray-200 bg-gray-50 text-gray-400 cursor-not-allowed opacity-60'
                    : 'border-primary-300 bg-primary-50 text-primary-700 hover:bg-primary-100 cursor-pointer'
                  }`}
                aria-label={`Create PO for ${g.supplierName}`}
              >
                {g.creating ? 'Creating…' : 'Create PO'}
              </button>
            </div>

            {/* Editable item rows */}
            <div className="space-y-1.5 mb-3">
              {g.items.length === 0 && (
                <div className="rounded-md border border-dashed border-gray-200 py-3 text-center text-xs text-gray-400">
                  All items removed — this PO will be empty.
                </div>
              )}
              {g.items.map((it, iIdx) => (
                <div
                  key={`${gIdx}-${iIdx}`}
                  className="flex items-center gap-2 rounded-md border border-gray-100 bg-gray-50 px-2.5 py-1.5"
                >
                  <span className="flex-1 text-sm text-gray-700">{it.name}</span>
                  {it.unit && (
                    <span className="w-10 shrink-0 text-right text-xs text-gray-400">{it.unit}</span>
                  )}
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    value={it.qty}
                    onChange={(e) => setQty(gIdx, iIdx, e.target.value)}
                    placeholder="Qty"
                    className={`w-20 shrink-0 ${NUM_CLS}`}
                    aria-label={`Quantity for ${it.name}`}
                  />
                  <div className="relative shrink-0">
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={it.unitCost}
                      onChange={(e) => setUnitCost(gIdx, iIdx, e.target.value)}
                      placeholder="₹/unit"
                      className={`w-24 ${NUM_CLS}`}
                      aria-label={`Unit cost for ${it.name}`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => removeRow(gIdx, iIdx)}
                    className="shrink-0 rounded p-0.5 text-gray-400 hover:text-red-600 cursor-pointer"
                    aria-label={`Remove ${it.name}`}
                  >
                    <IconX />
                  </button>
                </div>
              ))}
            </div>

            {/* Notes field */}
            <div>
              <label className="mb-1 block text-xs font-medium text-gray-500">
                Note (optional)
              </label>
              <Input
                value={g.notes}
                onChange={(e) => setNotes(gIdx, e.target.value)}
                placeholder="e.g. urgent, deliver by Friday"
              />
            </div>
          </Card>
        );
      })}
    </div>
  );
}

/* ─── PageHeader inline (reuse pattern from other inventory pages) ─────── */

function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/* ─── Sub-tab nav ─────────────────────────────────────────────────────── */

const TABS = [
  { key: 'pos', label: 'Purchase Orders', Icon: IconShoppingCart },
  { key: 'suppliers', label: 'Suppliers', Icon: IconUsers },
];

/* ─── Receive modal ───────────────────────────────────────────────────── */

/**
 * Per-row unit state: 'purchase' | 'stock'
 * Defaults to 'purchase' when the ingredient has purchase.stockPerUnit > 0.
 */
function ReceiveModal({ po, ingredients, onClose, onConfirm }) {
  const [items, setItems] = useState(() =>
    po.items.map((i) => {
      const ingId = i.ingredientId?._id ?? i.ingredientId;
      const ing = ingredients.find((x) => x._id === ingId || x._id === ingId?.toString());
      const hasPack = ing?.purchase?.stockPerUnit > 0;
      return {
        ingredientId: ingId,
        receivedQty: String(i.orderedQty ?? ''),
        // Default to purchase unit when a pack size exists
        unitMode: hasPack ? 'purchase' : 'stock',
      };
    })
  );

  const handleConfirm = () => {
    onConfirm(
      po._id,
      items.map((ri) => {
        const base = {
          ingredientId: ri.ingredientId,
          receivedQty: Number(ri.receivedQty) || 0,
        };
        if (ri.unitMode === 'purchase') {
          base.receivedUnit = 'purchase';
        }
        return base;
      })
    );
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/30"
        aria-hidden="true"
        onClick={onClose}
      />
      {/* 9 Teas #12: the panel had no height cap and no scroll region, so a PO
          with many lines pushed the rows and the Confirm button off-screen with
          no way to reach them. Now: capped to the viewport, header + footer
          pinned, only the item list scrolls. Bottom sheet on phones. */}
      <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Receive items — ${po.poNumber}`}
          className="flex w-full max-w-lg max-h-[90vh] flex-col overflow-hidden rounded-t-xl bg-white shadow-xl sm:rounded-xl"
          // dvh tracks the mobile browser's collapsing toolbar; browsers without
          // it drop this and keep the 90vh class.
          style={{ maxHeight: '90dvh' }}
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-gray-200 px-4 py-4 sm:px-6">
            <h2 className="min-w-0 truncate text-base font-semibold text-gray-900">Receive Items — {po.poNumber}</h2>
            <button
              onClick={onClose}
              className="rounded p-1 text-gray-400 hover:text-gray-600 cursor-pointer"
              aria-label="Close"
            >
              <IconX />
            </button>
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">
            {items.map((ri, idx) => {
              const ing = ingredients.find(
                (i) => i._id === ri.ingredientId || i._id === ri.ingredientId?.toString()
              );
              const hasPack = ing?.purchase?.stockPerUnit > 0;
              const purchaseUnit = ing?.purchase?.unit || 'boxes';
              const stockUnit = ing?.unit || '';
              const stockPerUnit = ing?.purchase?.stockPerUnit ?? 0;

              // Live conversion preview: receivedQty × stockPerUnit
              const qty = Number(ri.receivedQty);
              const convertedStock =
                hasPack && ri.unitMode === 'purchase' && qty > 0
                  ? parseFloat((qty * stockPerUnit).toFixed(2)).toString()
                  : null;

              return (
                <div key={idx} className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm">
                  {/* Row 1: name + qty input */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="min-w-0 flex-1 basis-32 break-words font-medium text-gray-700">{ing?.name || ri.ingredientId}</span>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={ri.receivedQty}
                      onChange={(e) => {
                        const updated = [...items];
                        updated[idx] = { ...updated[idx], receivedQty: e.target.value };
                        setItems(updated);
                      }}
                      className={`w-24 ${NUM_CLS}`}
                      aria-label={`Received qty for ${ing?.name || 'item'}`}
                    />
                    {/* Unit display (stock unit shown when no pack; toggle shown when pack) */}
                    {hasPack ? (
                      /* Purchase-unit toggle: two pill buttons */
                      <div className="flex rounded-lg border border-gray-200 bg-white overflow-hidden" role="group" aria-label="Receive unit">
                        <button
                          type="button"
                          onClick={() => {
                            const updated = [...items];
                            updated[idx] = { ...updated[idx], unitMode: 'purchase' };
                            setItems(updated);
                          }}
                          className={`px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-inset cursor-pointer
                            ${ri.unitMode === 'purchase'
                              ? 'bg-orange-500 text-white'
                              : 'text-gray-500 hover:bg-gray-50'
                            }`}
                          aria-pressed={ri.unitMode === 'purchase'}
                        >
                          {purchaseUnit}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = [...items];
                            updated[idx] = { ...updated[idx], unitMode: 'stock' };
                            setItems(updated);
                          }}
                          className={`px-2.5 py-1 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-orange-500 focus:ring-inset cursor-pointer border-l border-gray-200
                            ${ri.unitMode === 'stock'
                              ? 'bg-orange-500 text-white'
                              : 'text-gray-500 hover:bg-gray-50'
                            }`}
                          aria-pressed={ri.unitMode === 'stock'}
                        >
                          {stockUnit}
                        </button>
                      </div>
                    ) : (
                      <span className="w-10 text-gray-400 text-xs">{stockUnit}</span>
                    )}
                  </div>

                  {/* Row 2: live conversion preview (only for purchase-unit mode) */}
                  {convertedStock !== null && (
                    <div className="mt-1.5 flex items-center gap-1 pl-1">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.75"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-3 w-3 text-orange-400"
                        aria-hidden="true"
                      >
                        <polyline points="17 1 21 5 17 9" />
                        <path d="M3 11V9a4 4 0 0 1 4-4h14" />
                        <polyline points="7 23 3 19 7 15" />
                        <path d="M21 13v2a4 4 0 0 1-4 4H3" />
                      </svg>
                      <span className="text-xs text-orange-600 tabular-nums font-medium">
                        = {convertedStock} {stockUnit}
                      </span>
                      <span className="text-xs text-gray-400">added to stock</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div
            className="flex shrink-0 justify-end gap-2 border-t border-gray-200 bg-white px-4 pt-4 sm:px-6"
            style={{ paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
          >
            <Button variant="secondary" onClick={onClose}>Cancel</Button>
            <Button onClick={handleConfirm}>Confirm Received</Button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ─── Supplier form drawer ────────────────────────────────────────────── */

function SupplierDrawer({ open, onClose, title, children }) {
  if (!open) return null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/30" aria-hidden="true" onClick={onClose} />
      <div className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          <button
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:text-gray-600 cursor-pointer"
            aria-label="Close"
          >
            <IconX />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-4">{children}</div>
      </div>
    </>
  );
}

/* ─── Purchase Orders section ─────────────────────────────────────────── */

function PurchaseOrdersSection({ restaurantId, restaurantName, prefillItems }) {
  const [orders, setOrders] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ supplierId: '', items: [], notes: '' });
  const [receiveTarget, setReceiveTarget] = useState(null);

  // Batch panel state — computed once after ingredients+suppliers load when prefillItems is present
  const [batchGroups, setBatchGroups] = useState(null); // null = not active, [] = dismissed
  const batchInitialised = useRef(false);

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/purchase-orders`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
      axios.get(`/restaurants/${restaurantId}/inventory/suppliers`),
    ])
      .then(([o, i, s]) => {
        setOrders(o.data.orders || []);
        setIngredients(i.data);
        setSuppliers(s.data);
      })
      .catch(() => setError('Failed to load purchase orders'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Prefill from Restock → grouped batch panel (runs once after first load)
  useEffect(() => {
    if (
      !batchInitialised.current &&
      prefillItems &&
      prefillItems.length > 0 &&
      !loading &&
      ingredients.length >= 0 // data is loaded (may be 0 ingredients)
    ) {
      batchInitialised.current = true;
      const groups = groupPrefillBySupplier(prefillItems, ingredients, suppliers);
      if (groups.length > 0) {
        setBatchGroups(groups);
        // Clear navigation state so a page refresh doesn't re-trigger
        window.history.replaceState(
          { ...window.history.state, usr: { ...window.history.state?.usr, prefillItems: undefined } },
          ''
        );
      }
    }
  }, [loading, ingredients, suppliers]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetForm = () => {
    setForm({ supplierId: '', items: [], notes: '' });
    setShowForm(false);
  };

  const addItem = () =>
    setForm((p) => ({
      ...p,
      items: [...p.items, { ingredientId: '', ingredientName: '', orderedQty: '', unitCost: '' }],
    }));

  const updateItem = (idx, field, val) =>
    setForm((p) => {
      const updated = [...p.items];
      updated[idx] = { ...updated[idx], [field]: val };
      if (field === 'ingredientId') {
        const ing = ingredients.find((i) => i._id === val);
        if (ing) {
          updated[idx].ingredientName = ing.name;
          // Last-price autofill: seed unitCost from costPerUnit only when the field is empty
          if (!updated[idx].unitCost && ing.costPerUnit > 0) {
            updated[idx].unitCost = String(ing.costPerUnit);
          }
        }
      }
      return { ...p, items: updated };
    });

  const removeItem = (idx) =>
    setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }));

  // Feature C: banner shown after a PO is successfully created
  const [justCreatedPo, setJustCreatedPo] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const selectedSupplierId = form.supplierId || undefined;
    const payload = {
      supplierId: selectedSupplierId,
      notes: form.notes,
      // 9 Teas #22: "Add this supplier's items" fills every item the supplier
      // carries with a blank qty; only the rows given a quantity were ordered.
      items: form.items
        .filter((i) => i.ingredientId && Number(i.orderedQty) > 0)
        .map((i) => ({
          ingredientId: i.ingredientId,
          ingredientName: i.ingredientName || '',
          orderedQty: Number(i.orderedQty) || 0,
          unitCost: Number(i.unitCost) || 0,
        })),
    };
    axios
      .post(`/restaurants/${restaurantId}/inventory/purchase-orders`, payload)
      .then((res) => {
        const createdPo = res.data?.order || res.data;
        resetForm();
        fetchAll();
        // Feature C: surface the just-created PO so user can one-tap send on WhatsApp
        if (createdPo && (createdPo._id || createdPo.poNumber)) {
          setJustCreatedPo({ ...createdPo, supplierId: createdPo.supplierId ?? selectedSupplierId });
        }
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to create PO'));
  };

  const markSent = (id) =>
    axios
      .patch(`/restaurants/${restaurantId}/inventory/purchase-orders/${id}/status`, { status: 'sent' })
      .then(fetchAll);

  const cancelPO = (id) => {
    if (!window.confirm('Cancel this purchase order?')) return;
    axios
      .patch(`/restaurants/${restaurantId}/inventory/purchase-orders/${id}/status`, { status: 'cancelled' })
      .then(fetchAll);
  };

  const handleReceive = (poId, receivedItems) => {
    axios
      .post(`/restaurants/${restaurantId}/inventory/purchase-orders/${poId}/receive`, {
        items: receivedItems,
      })
      .then(() => { setReceiveTarget(null); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Receive failed'));
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div key={n} className="h-14 animate-pulse rounded-lg bg-gray-100" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Batch panel — prefill from Restock, grouped by supplier */}
      {batchGroups && batchGroups.length > 0 && (
        <BatchDraftPanel
          groups={batchGroups}
          restaurantId={restaurantId}
          restaurantName={restaurantName}
          ingredients={ingredients}
          suppliers={suppliers}
          onGroupDone={(createdPo, supplierId) => {
            // BUG-017: this used to call fetchAll() here too. fetchAll sets
            // loading:true, which makes THIS component early-return a
            // skeleton — unmounting BatchDraftPanel mid-batch. Its progress
            // lives in useState(() => groups...) seeded from a prop, so the
            // remount reset every group (including ones already ordered)
            // back to "pending", while the orphaned old instance's createAll
            // loop kept posting invisibly in the background. Net effect: POs
            // did get created, but the owner watched the panel flicker and
            // show already-ordered items as still pending — indistinguishable
            // from "nothing happened", and an invitation to order it twice.
            // One refresh, once, after the WHOLE batch (onAllDone) is enough.
            if (createdPo && (createdPo._id || createdPo.poNumber)) {
              setJustCreatedPo({ ...createdPo, supplierId: createdPo.supplierId ?? supplierId });
            }
          }}
          onAllDone={fetchAll}
          onClose={() => setBatchGroups(null)}
          setError={setError}
        />
      )}

      <div className="flex items-center justify-end">
        <Button
          onClick={() => {
            if (showForm) resetForm();
            else setShowForm(true);
          }}
        >
          {showForm ? 'Cancel' : 'New Purchase Order'}
        </Button>
      </div>

      {/* Create PO form */}
      {showForm && (
        <Card>
          <div className="mb-4 flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary-50 text-primary-600">
              <IconShoppingCart />
            </div>
            <div>
              <div className="text-sm font-semibold text-gray-900">New Purchase Order</div>
              <div className="text-xs text-gray-500">Select supplier and add line items</div>
            </div>
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Supplier</label>
                <select
                  value={form.supplierId}
                  onChange={(e) => setForm((p) => ({ ...p, supplierId: e.target.value }))}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">Select supplier...</option>
                  {suppliers.map((s) => (
                    <option key={s._id} value={s._id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-700">Notes</label>
                <Input
                  value={form.notes}
                  onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                  placeholder="Optional note..."
                />
              </div>
            </div>

            {/* Feature B — "Add this supplier's items" autofill */}
            {(() => {
              const supplierIngredients = form.supplierId
                ? ingredients.filter((ing) => {
                    const sid = ing.supplierId?._id ?? ing.supplierId;
                    return sid && String(sid) === form.supplierId;
                  })
                : [];
              const alreadyInForm = new Set(form.items.map((r) => r.ingredientId).filter(Boolean));
              const toAdd = supplierIngredients.filter((ing) => !alreadyInForm.has(ing._id));
              const hasNone = form.supplierId && supplierIngredients.length === 0;
              if (!form.supplierId) return null;
              return (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={toAdd.length === 0}
                    onClick={() => {
                      if (toAdd.length === 0) return;
                      setForm((p) => ({
                        ...p,
                        items: [
                          ...p.items,
                          ...toAdd.map((ing) => ({
                            ingredientId: ing._id,
                            ingredientName: ing.name,
                            orderedQty: '',
                            // Seed from last known price if available
                            unitCost: ing.costPerUnit > 0 ? String(ing.costPerUnit) : '',
                          })),
                        ],
                      }));
                    }}
                    aria-label="Add this supplier's items"
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1
                      ${toAdd.length > 0
                        ? 'border-primary-200 bg-primary-50 text-primary-700 hover:bg-primary-100 cursor-pointer'
                        : 'border-gray-200 bg-gray-50 text-gray-400 cursor-not-allowed opacity-60'
                      }`}
                  >
                    <IconPlus />
                    Add this supplier&apos;s items
                  </button>
                  {hasNone && (
                    <span className="text-xs text-gray-400">
                      No ingredients assigned to this supplier yet — set them in Suppliers.
                    </span>
                  )}
                  {!hasNone && toAdd.length === 0 && supplierIngredients.length > 0 && (
                    <span className="text-xs text-gray-400">All supplier ingredients already in list.</span>
                  )}
                </div>
              );
            })()}

            {/* Line items */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-medium text-gray-700">Items</span>
                <Button variant="secondary" size="sm" onClick={addItem} type="button">
                  <span className="flex items-center gap-1"><IconPlus /> Add Item</span>
                </Button>
              </div>

              {form.items.length === 0 && (
                <div className="rounded-lg border border-dashed border-gray-300 py-6 text-center text-sm text-gray-400">
                  No items added yet — click Add Item to begin.
                </div>
              )}

              <div className="space-y-2">
                {form.items.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid items-center gap-2 rounded-lg border border-gray-100 bg-gray-50 p-2"
                    style={{ gridTemplateColumns: '1fr auto auto auto' }}
                  >
                    <select
                      value={row.ingredientId}
                      onChange={(e) => updateItem(idx, 'ingredientId', e.target.value)}
                      className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                      aria-label="Select ingredient"
                    >
                      <option value="">Ingredient...</option>
                      {ingredients.map((ing) => (
                        <option key={ing._id} value={ing._id}>
                          {ing.name} ({ing.unit})
                        </option>
                      ))}
                    </select>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      value={row.orderedQty}
                      onChange={(e) => updateItem(idx, 'orderedQty', e.target.value)}
                      placeholder="Qty"
                      className={`w-20 ${NUM_CLS}`}
                      aria-label="Ordered quantity"
                    />
                    <div className="flex flex-col gap-0.5">
                      <Input
                        type="number"
                        min={0}
                        step="any"
                        value={row.unitCost}
                        onChange={(e) => updateItem(idx, 'unitCost', e.target.value)}
                        placeholder="₹/unit"
                        className={`w-24 ${NUM_CLS}`}
                        aria-label="Unit cost"
                      />
                      {row.ingredientId && (() => {
                        const ing = ingredients.find((i) => i._id === row.ingredientId);
                        return ing?.costPerUnit > 0 ? (
                          <span className="text-[10px] text-gray-400 tabular-nums">
                            last: ₹{ing.costPerUnit}
                          </span>
                        ) : null;
                      })()}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      className="rounded p-1 text-gray-400 hover:text-red-600 cursor-pointer"
                      aria-label="Remove item"
                    >
                      <IconX />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-gray-100 pt-3">
              <Button variant="secondary" onClick={resetForm} type="button">Cancel</Button>
              <Button type="submit">Create PO</Button>
            </div>
          </form>
        </Card>
      )}

      {/* Receive modal */}
      {receiveTarget && (
        <ReceiveModal
          po={receiveTarget}
          ingredients={ingredients}
          onClose={() => setReceiveTarget(null)}
          onConfirm={handleReceive}
        />
      )}

      {/* Feature C — post-create WhatsApp CTA banner */}
      {justCreatedPo && (() => {
        const ingredientsById = new Map(ingredients.map((i) => [String(i._id), i]));
        const suppliersById = new Map(suppliers.map((s) => [String(s._id), s]));
        const supplierId = justCreatedPo.supplierId?._id
          ? String(justCreatedPo.supplierId._id)
          : justCreatedPo.supplierId
          ? String(justCreatedPo.supplierId)
          : null;
        const supplierObj = supplierId
          ? suppliersById.get(supplierId) || (justCreatedPo.supplierId?.name ? justCreatedPo.supplierId : null)
          : null;
        const waPhone = supplierObj ? normalizeWaPhone(supplierObj.phone) : null;
        const waText = waPhone
          ? buildPoWhatsAppText(justCreatedPo, supplierObj, ingredientsById, restaurantName)
          : null;
        const waLink = waPhone && waText
          ? `https://wa.me/${waPhone}?text=${encodeURIComponent(waText)}`
          : null;
        return (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm">
            <div className="flex items-center gap-2 text-green-800">
              <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
                strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden="true">
                <polyline points="20 6 9 17 4 12" />
              </svg>
              <span>
                <span className="font-medium">
                  {justCreatedPo.poNumber ? `${justCreatedPo.poNumber} created.` : 'Purchase order created.'}
                </span>
                {waLink
                  ? ' Send it to your supplier now.'
                  : supplierObj
                  ? ` Add a phone number for ${supplierObj.name} to send on WhatsApp.`
                  : ' Assign a supplier to send on WhatsApp.'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {waLink ? (
                <a
                  href={waLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Send ${justCreatedPo.poNumber || 'new PO'} on WhatsApp`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-green-300 bg-white px-2.5 py-1 text-xs font-medium text-green-700 transition-colors hover:bg-green-100 cursor-pointer focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-1"
                >
                  <IconWhatsApp />
                  Send on WhatsApp
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => setJustCreatedPo(null)}
                className="rounded p-1 text-green-600 hover:text-green-800 cursor-pointer"
                aria-label="Dismiss"
              >
                <IconX />
              </button>
            </div>
          </div>
        );
      })()}

      {/* PO list */}
      <Card padding="none">
        <div className="overflow-x-auto">
          {(() => {
            // Build lookup maps once per render for WhatsApp link generation
            const ingredientsById = new Map(ingredients.map((i) => [String(i._id), i]));
            const suppliersById = new Map(suppliers.map((s) => [String(s._id), s]));
            return (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50">
                    <th className="px-4 py-3 text-left font-medium text-gray-600">PO #</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-600">Supplier</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-600">Items</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-600">Total</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-600">Status</th>
                    <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((po) => {
                    // Resolve supplier: supplierId may be a populated object or a bare id string.
                    // Always prefer the suppliers list entry so we get the phone field even
                    // when supplierId is only partially populated (name only, no phone).
                    const supplierId = po.supplierId?._id
                      ? String(po.supplierId._id)
                      : po.supplierId
                      ? String(po.supplierId)
                      : null;
                    const supplierObj = supplierId
                      ? suppliersById.get(supplierId) || (po.supplierId?.name ? po.supplierId : null)
                      : null;

                    // WhatsApp link
                    const waPhone = supplierObj ? normalizeWaPhone(supplierObj.phone) : null;
                    let waLink = null;
                    let waDisabledReason = null;
                    if (!supplierObj) {
                      waDisabledReason = 'No supplier on this PO.';
                    } else if (!waPhone) {
                      waDisabledReason = `Add a phone number for ${supplierObj.name} to send on WhatsApp.`;
                    } else {
                      const text = buildPoWhatsAppText(po, supplierObj, ingredientsById, restaurantName);
                      waLink = `https://wa.me/${waPhone}?text=${encodeURIComponent(text)}`;
                    }

                    return (
                      <tr key={po._id} className="border-b border-gray-100 hover:bg-gray-50/50 transition-colors">
                        <td className="px-4 py-3 font-medium text-gray-900">{po.poNumber}</td>
                        <td className="px-4 py-3 text-gray-600">{po.supplierId?.name || '—'}</td>
                        <td className="px-4 py-3 text-gray-600">{po.items?.length || 0}</td>
                        <td className="px-4 py-3 font-medium tabular-nums">
                          ₹{(po.totalAmount || 0).toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-3">
                          <Badge variant={STATUS_VARIANT[po.status] || 'neutral'}>{po.status}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {po.status === 'draft' && (
                              <Button variant="secondary" size="sm" onClick={() => markSent(po._id)}>
                                Mark Sent
                              </Button>
                            )}
                            {(po.status === 'sent' || po.status === 'partial') && (
                              <Button size="sm" onClick={() => setReceiveTarget(po)}>
                                Receive
                              </Button>
                            )}
                            {po.status === 'draft' && (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-red-600 hover:text-red-700"
                                onClick={() => cancelPO(po._id)}
                              >
                                Cancel
                              </Button>
                            )}

                            {/* WhatsApp send */}
                            {waLink ? (
                              <a
                                href={waLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Send PO ${po.poNumber} on WhatsApp`}
                                className="inline-flex items-center gap-1.5 rounded-md border border-green-200 bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700 transition-colors hover:bg-green-100 hover:border-green-300 cursor-pointer focus:outline-none focus:ring-2 focus:ring-green-500 focus:ring-offset-1"
                              >
                                <IconWhatsApp />
                                Send on WhatsApp
                              </a>
                            ) : waDisabledReason ? (
                              <span
                                title={waDisabledReason}
                                aria-label={waDisabledReason}
                                className="inline-flex items-center gap-1.5 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-400 opacity-50 cursor-not-allowed select-none"
                              >
                                <IconWhatsApp />
                                Send on WhatsApp
                              </span>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {orders.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-10 text-center text-gray-400">
                        No purchase orders yet — create one above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            );
          })()}
        </div>
      </Card>
    </div>
  );
}

/* ─── Suppliers section ───────────────────────────────────────────────── */

const EMPTY_SUPPLIER = {
  name: '',
  contactName: '',
  phone: '',
  email: '',
  paymentTerms: '',
  leadTimeDays: '1',
  notes: '',
};

function SuppliersSection({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [allIngredients, setAllIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ ...EMPTY_SUPPLIER });
  // Feature A: checklist of ingredient ids currently selected for this supplier
  const [selectedIngredientIds, setSelectedIngredientIds] = useState(new Set());
  // Tracks which ingredient ids were mapped to this supplier when we opened the edit form,
  // so we know what to unlink on save.
  const [originalIngredientIds, setOriginalIngredientIds] = useState(new Set());

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/suppliers`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
    ])
      .then(([s, i]) => {
        setItems(s.data);
        setAllIngredients(i.data);
      })
      .catch(() => setError('Failed to load suppliers'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { fetchAll(); }, [fetchAll]);

  const resetForm = () => {
    setForm({ ...EMPTY_SUPPLIER });
    setEditingId(null);
    setShowForm(false);
    setSelectedIngredientIds(new Set());
    setOriginalIngredientIds(new Set());
  };

  const openAdd = () => {
    setForm({ ...EMPTY_SUPPLIER });
    setEditingId(null);
    setSelectedIngredientIds(new Set());
    setOriginalIngredientIds(new Set());
    setShowForm(true);
  };

  const startEdit = (item) => {
    setForm({
      name: item.name,
      contactName: item.contactName || '',
      phone: item.phone || '',
      email: item.email || '',
      paymentTerms: item.paymentTerms || '',
      leadTimeDays: String(item.leadTimeDays ?? 1),
      notes: item.notes || '',
    });
    // Feature A: pre-check ingredients whose supplierId matches this supplier
    const preChecked = new Set(
      allIngredients
        .filter((ing) => {
          const sid = ing.supplierId?._id ?? ing.supplierId;
          return sid && String(sid) === String(item._id);
        })
        .map((ing) => ing._id)
    );
    setSelectedIngredientIds(new Set(preChecked));
    setOriginalIngredientIds(new Set(preChecked));
    setEditingId(item._id);
    setShowForm(true);
  };

  const toggleIngredient = (ingId) => {
    setSelectedIngredientIds((prev) => {
      const next = new Set(prev);
      if (next.has(ingId)) next.delete(ingId);
      else next.add(ingId);
      return next;
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    const req = editingId
      ? axios.patch(`/restaurants/${restaurantId}/inventory/suppliers/${editingId}`, form)
      : axios.post(`/restaurants/${restaurantId}/inventory/suppliers`, form);
    req
      .then((res) => {
        // Feature A: reconcile ingredient→supplier links
        const supplierId = editingId || res.data?._id || res.data?.supplier?._id;
        if (supplierId) {
          const patches = [];
          // Newly checked: assign supplierId
          for (const ingId of selectedIngredientIds) {
            if (!originalIngredientIds.has(ingId)) {
              patches.push(
                axios.patch(`/restaurants/${restaurantId}/inventory/ingredients/${ingId}`, {
                  supplierId,
                })
              );
            }
          }
          // Unchecked (was mapped to this supplier): clear supplierId
          for (const ingId of originalIngredientIds) {
            if (!selectedIngredientIds.has(ingId)) {
              patches.push(
                axios.patch(`/restaurants/${restaurantId}/inventory/ingredients/${ingId}`, {
                  supplierId: null,
                })
              );
            }
          }
          return Promise.all(patches);
        }
      })
      .then(() => { resetForm(); fetchAll(); })
      .catch((err) => setError(err.response?.data?.error || 'Save failed'));
  };

  const handleDelete = (id) => {
    if (!window.confirm('Delete this supplier?')) return;
    axios
      .delete(`/restaurants/${restaurantId}/inventory/suppliers/${id}`)
      .then(fetchAll);
  };

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2].map((n) => (
          <div key={n} className="h-14 animate-pulse rounded-lg bg-gray-100" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end">
        <Button onClick={() => (showForm ? resetForm() : openAdd())}>
          {showForm ? 'Cancel' : 'Add Supplier'}
        </Button>
      </div>

      {/* Supplier form drawer */}
      <SupplierDrawer
        open={showForm}
        onClose={resetForm}
        title={editingId ? `Edit: ${form.name || 'Supplier'}` : 'Add Supplier'}
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="sup-name" className="mb-1 block text-sm font-medium text-gray-700">
              Supplier Name *
            </label>
            <Input
              id="sup-name"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              required
              aria-required="true"
            />
          </div>
          <div>
            <label htmlFor="sup-contact" className="mb-1 block text-sm font-medium text-gray-700">
              Contact Name
            </label>
            <Input
              id="sup-contact"
              value={form.contactName}
              onChange={(e) => setForm((p) => ({ ...p, contactName: e.target.value }))}
            />
          </div>
          <div>
            <label htmlFor="sup-phone" className="mb-1 block text-sm font-medium text-gray-700">
              Phone
            </label>
            <Input
              id="sup-phone"
              type="tel"
              value={form.phone}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            />
          </div>
          <div>
            <label htmlFor="sup-email" className="mb-1 block text-sm font-medium text-gray-700">
              Email
            </label>
            <Input
              id="sup-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
            />
          </div>
          <div>
            <label htmlFor="sup-terms" className="mb-1 block text-sm font-medium text-gray-700">
              Payment Terms
            </label>
            <Input
              id="sup-terms"
              value={form.paymentTerms}
              onChange={(e) => setForm((p) => ({ ...p, paymentTerms: e.target.value }))}
              placeholder="e.g. Net 30"
            />
          </div>
          <div>
            <label htmlFor="sup-lead" className="mb-1 block text-sm font-medium text-gray-700">
              Lead Time (days)
            </label>
            <Input
              id="sup-lead"
              type="number"
              min={0}
              step="any"
              value={form.leadTimeDays}
              onChange={(e) => setForm((p) => ({ ...p, leadTimeDays: e.target.value }))}
              className={NUM_CLS}
            />
          </div>
          <div>
            <label htmlFor="sup-notes" className="mb-1 block text-sm font-medium text-gray-700">
              Notes
            </label>
            <textarea
              id="sup-notes"
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              rows={2}
            />
          </div>

          {/* Feature A — Ingredient checklist */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="block text-sm font-medium text-gray-700">
                Ingredients this supplier provides
              </label>
              {selectedIngredientIds.size > 0 && (
                <span className="rounded-full bg-primary-100 px-2 py-0.5 text-xs font-medium text-primary-700">
                  {selectedIngredientIds.size} selected
                </span>
              )}
            </div>
            <p className="mb-2 text-xs text-gray-400">
              Used to auto-fill purchase orders for this supplier.
            </p>
            {allIngredients.length === 0 ? (
              <p className="text-xs text-gray-400">No ingredients found. Add ingredients first.</p>
            ) : (
              <div className="max-h-48 overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 p-2">
                <div className="space-y-1">
                  {allIngredients.map((ing) => {
                    const checked = selectedIngredientIds.has(ing._id);
                    return (
                      <label
                        key={ing._id}
                        className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-white"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleIngredient(ing._id)}
                          className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500 cursor-pointer"
                          aria-label={`Assign ${ing.name} to this supplier`}
                        />
                        <span className="flex-1 text-gray-700">{ing.name}</span>
                        {ing.unit && (
                          <span className="text-xs text-gray-400">{ing.unit}</span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-gray-100 pt-3">
            <Button variant="secondary" type="button" onClick={resetForm}>Cancel</Button>
            <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
          </div>
        </form>
      </SupplierDrawer>

      {/* Supplier list */}
      <Card padding="none">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-gray-50">
                <th className="px-4 py-3 text-left font-medium text-gray-600">Name</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Contact</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Phone</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Lead Time</th>
                <th className="px-4 py-3 text-left font-medium text-gray-600">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr
                  key={item._id}
                  className={`border-b border-gray-100 hover:bg-gray-50/50 transition-colors ${
                    editingId === item._id ? 'bg-primary-50/60 ring-2 ring-inset ring-primary-300' : ''
                  }`}
                >
                  <td className="px-4 py-3 font-medium text-gray-900">{item.name}</td>
                  <td className="px-4 py-3 text-gray-600">{item.contactName || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">{item.phone || '—'}</td>
                  <td className="px-4 py-3 text-gray-600">
                    {item.leadTimeDays} day{item.leadTimeDays !== 1 ? 's' : ''}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-1">
                      <Button variant="secondary" size="sm" onClick={() => startEdit(item)}>Edit</Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => handleDelete(item._id)}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-400">
                    No suppliers added yet — click Add Supplier to begin.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

/* ─── Main page ───────────────────────────────────────────────────────── */

export default function OrderSupplies() {
  const navigate = useNavigate();
  const location = useLocation();
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;

  // prefillItems arrive via navigate('/inventory/order', { state: { prefillItems: [...] } })
  const prefillItems = location.state?.prefillItems || null;

  // Default to POs tab; if prefill present start there too
  const [activeTab, setActiveTab] = useState('pos');

  return (
    <div className="min-h-screen bg-gray-50">
      {/* ── Top bar ── */}
      <div className="border-b border-gray-200 bg-white px-4 py-4 sm:px-6">
        <PageHeader
          title="Order Supplies"
          subtitle="Manage purchase orders and suppliers"
          actions={
            <button
              onClick={() => navigate('/inventory')}
              className="flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-medium text-gray-600 shadow-sm hover:bg-gray-50 cursor-pointer transition-colors"
              aria-label="Back"
            >
              <IconArrowLeft />
              Back
            </button>
          }
        />

        {/* ── Sub-tabs ── */}
        <div className="mt-4 flex gap-0.5">
          {TABS.map(({ key, label, Icon }) => (
            <button
              key={key}
              onClick={() => setActiveTab(key)}
              className={`flex items-center gap-2 rounded-t-lg px-4 py-2 text-sm font-medium transition-colors cursor-pointer
                ${
                  activeTab === key
                    ? 'border-b-2 border-primary-600 text-primary-700 bg-primary-50'
                    : 'text-gray-500 hover:text-gray-700 hover:bg-gray-50'
                }`}
              aria-current={activeTab === key ? 'page' : undefined}
            >
              <Icon />
              {label}
              {key === 'pos' && prefillItems && prefillItems.length > 0 && (
                <span className="ml-1 flex h-5 w-5 items-center justify-center rounded-full bg-primary-600 text-xs font-semibold text-white">
                  {prefillItems.length}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* ── Content ── */}
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
        {activeTab === 'pos' && (
          <PurchaseOrdersSection
            restaurantId={restaurantId}
            restaurantName={restaurant?.name}
            prefillItems={prefillItems}
          />
        )}
        {activeTab === 'suppliers' && (
          <SuppliersSection restaurantId={restaurantId} />
        )}
      </div>
    </div>
  );
}
