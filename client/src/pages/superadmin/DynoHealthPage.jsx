import DynoHealthPanel from '../../components/superadmin/DynoHealthPanel.jsx';

export default function DynoHealthPage() {
  return (
    <div className="p-6">
      <h1 className="text-xl font-bold mb-4">Dyno Aggregator Health</h1>
      <DynoHealthPanel />
    </div>
  );
}
