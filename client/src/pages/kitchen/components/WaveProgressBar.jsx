export default function WaveProgressBar({ waves }) {
  if (!waves?.length) return null;
  return (
    <div className="mb-2 flex gap-1">
      {waves.map((w) => (
        <div
          key={w.courseOrder}
          className={`h-2 flex-1 rounded-full ${
            w.status === 'served' ? 'bg-green-500' :
            w.status === 'done_cooking' ? 'bg-blue-400' :
            w.status === 'active' ? 'bg-primary-600 animate-pulse' :
            'bg-gray-200'
          }`}
          title={`${w.courseLabel}: ${w.status}`}
        />
      ))}
    </div>
  );
}
