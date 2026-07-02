import Card from '../../../components/ui/Card.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const Row = ({ label, value, sign, strong }) => (
  <div className={`flex items-center justify-between py-1 ${strong ? 'text-base font-bold text-gray-900' : 'text-sm text-gray-700'}`}>
    <span>{sign ? `${sign} ` : ''}{label}</span>
    <span className="tabular-nums">{money(value)}</span>
  </div>
);

export default function DrawerSummary({ current }) {
  const c = current?.cash || {};
  return (
    <Card title="Cash drawer">
      <div className="divide-y divide-gray-100">
        <Row label="Opening float" value={current?.openingFloat} />
        <Row label="Cash sales" value={c.sales} sign="+" />
        <Row label="Deposits" value={c.deposits} sign="+" />
        <Row label="Expenses" value={c.expenses} sign="−" />
        <Row label="Personal use" value={c.withdrawals} sign="−" />
        <Row label="Expected in drawer" value={c.expected} strong />
      </div>
    </Card>
  );
}
