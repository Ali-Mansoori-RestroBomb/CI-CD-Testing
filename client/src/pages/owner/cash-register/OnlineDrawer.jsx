import Card from '../../../components/ui/Card.jsx';
import MethodRow from './MethodRow.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function OnlineDrawer({ digital = {}, byMethod }) {
  // Fall back to the plain amount when an older shift payload has no byMethod detail.
  const mk = (key, amount) => byMethod?.[key] || { count: 0, amount, discount: 0, items: [] };
  return (
    <Card title="Online drawer">
      <div className="divide-y divide-gray-50">
        <MethodRow label="UPI" method={mk('upi', digital.upi)} />
        <MethodRow label="Card" method={mk('card', digital.card)} />
        <MethodRow label="Online" method={mk('online', digital.online)} />
      </div>
      <div className="mt-3 flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3">
        <span className="text-sm font-semibold text-blue-100">Total</span>
        <span className="tabular-nums text-xl font-black text-white">{money(digital.total)}</span>
      </div>
    </Card>
  );
}
