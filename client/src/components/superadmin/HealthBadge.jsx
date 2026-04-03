export default function HealthBadge({ score }) {
  if (score == null) return <span className="text-xs text-gray-300">—</span>;

  let color, bg, label;
  if (score >= 70) {
    color = 'text-green-700';
    bg = 'bg-green-50';
    label = 'Healthy';
  } else if (score >= 40) {
    color = 'text-amber-700';
    bg = 'bg-amber-50';
    label = 'At Risk';
  } else {
    color = 'text-red-700';
    bg = 'bg-red-50';
    label = 'Critical';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${color} ${bg}`}>
      <span className="tabular-nums">{score}</span>
      <span className="font-normal">{label}</span>
    </span>
  );
}
