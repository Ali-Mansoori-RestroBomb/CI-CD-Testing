/**
 * Supplier-credit arithmetic. No I/O. Everything in integer paise so an
 * allocation can never drift by a fraction of a rupee.
 */
export class AllocationError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export const toPaise = (rupees) => {
  const x = Number(rupees) || 0;
  return Math.sign(x) * Math.round(Math.abs(x) * 100 + 1e-9);
};

export const toRupees = (paise) => Math.round(Number(paise) || 0) / 100;

export function billStatus(amountRupees, paidRupees) {
  const amt = toPaise(amountRupees);
  const paid = toPaise(paidRupees);
  if (paid <= 0) return 'unpaid';
  if (paid >= amt) return 'paid';
  return 'part_paid';
}

const byAge = (a, b) => {
  const t = new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
  return t !== 0 ? t : String(a.expenseId).localeCompare(String(b.expenseId));
};

/**
 * Split `amountPaise` across `bills`. With `explicit` (any array, even an empty
 * one — every bill unticked), use exactly those lines; otherwise (undefined) fill
 * the oldest bill first. Whatever is left is unallocated (advance).
 */
export function planAllocation({ amountPaise, bills = [], explicit } = {}) {
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) throw new AllocationError('BAD_AMOUNT', 'Amount must be greater than 0');
  const byId = new Map(bills.map((b) => [String(b.expenseId), b]));
  const allocations = [];
  let left = amountPaise;

  if (Array.isArray(explicit)) {
    // Track remaining due for each bill across multiple explicit allocations
    const remainingDue = new Map(bills.map((b) => [String(b.expenseId), b.duePaise]));

    for (const line of explicit) {
      const bill = byId.get(String(line.expenseId));
      if (!bill) throw new AllocationError('UNKNOWN_BILL', 'A chosen bill is not open for this supplier');
      if (!Number.isInteger(line.amountPaise) || line.amountPaise <= 0) throw new AllocationError('BAD_AMOUNT', 'Each bill amount must be greater than 0');
      const remaining = remainingDue.get(String(line.expenseId));
      if (line.amountPaise > remaining) throw new AllocationError('OVER_BILL', 'A bill was given more than it still owes');
      if (line.amountPaise > left) throw new AllocationError('OVER_PAYMENT', 'Bills chosen add up to more than the payment');
      allocations.push({ expenseId: String(bill.expenseId), restaurantId: String(bill.restaurantId), amountPaise: line.amountPaise });
      remainingDue.set(String(line.expenseId), remaining - line.amountPaise);
      left -= line.amountPaise;
    }
    return { allocations, unallocatedPaise: left };
  }

  for (const bill of [...bills].sort(byAge)) {
    if (left <= 0) break;
    if (!(bill.duePaise > 0)) continue;
    const take = Math.min(bill.duePaise, left);
    allocations.push({ expenseId: String(bill.expenseId), restaurantId: String(bill.restaurantId), amountPaise: take });
    left -= take;
  }
  return { allocations, unallocatedPaise: left };
}
