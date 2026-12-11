export const STATE_LABEL = { overdue: 'Overdue', due_soon: 'Due soon', upcoming: 'Upcoming', paid: 'Paid', skipped: 'Skipped' };
export const STATE_VARIANT = { overdue: 'danger', due_soon: 'warning', upcoming: 'neutral', paid: 'success', skipped: 'neutral' };
export const STATE_DOT = {
  overdue: 'bg-red-500', due_soon: 'bg-amber-500', upcoming: 'bg-gray-400', paid: 'bg-green-500', skipped: 'bg-gray-300',
};
export const KIND_LABEL = {
  rent: 'Rent', electricity: 'Electricity', water: 'Water', gas: 'Gas', internet: 'Internet',
  phone: 'Phone', maintenance: 'Maintenance', other: 'Other',
};

const dayNum = (ymd) => {
  const [y, m, d] = String(ymd).slice(0, 10).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

/** "Due today", "Due in 2 days", "3 days overdue". Paid/skipped rows say nothing. */
export function dueText(occ, todayYmd) {
  if (!occ || occ.state === 'paid' || occ.state === 'skipped' || !todayYmd) return '';
  const diff = dayNum(occ.dueDate) - dayNum(todayYmd);
  if (diff === 0) return 'Due today';
  const n = Math.abs(diff);
  const unit = n === 1 ? 'day' : 'days';
  return diff > 0 ? `Due in ${n} ${unit}` : `${n} ${unit} overdue`;
}

export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const ymdOf = (d) => String(d).slice(0, 10);
