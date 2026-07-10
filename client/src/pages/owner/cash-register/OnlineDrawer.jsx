import Card from '../../../components/ui/Card.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

function Row({ label, value }) {
  return (
    <div className="flex items-center justify-between py-2 text-sm">
      <span className="text-gray-600">{label}</span>
      <span className="tabular-nums font-medium text-gray-900">{money(value)}</span>
    </div>
  );
}

export default function OnlineDrawer({ digital = {} }) {
  return (
    <Card title="Online drawer">
      <div className="divide-y divide-gray-50">
        <Row label="UPI" value={digital.upi} />
        <Row label="Card" value={digital.card} />
        <Row label="Online" value={digital.online} />
      </div>
      <div className="mt-3 flex items-center justify-between rounded-xl bg-blue-600 px-4 py-3">
        <span className="text-sm font-semibold text-blue-100">Total</span>
        <span className="tabular-nums text-xl font-black text-white">{money(digital.total)}</span>
      </div>
    </Card>
  );
}
