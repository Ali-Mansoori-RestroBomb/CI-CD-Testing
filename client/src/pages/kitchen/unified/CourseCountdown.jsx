import { useEffect, useState } from 'react';

export default function CourseCountdown({ firesAt }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, Math.ceil((firesAt - now) / 1000));
  const text = left > 0 ? `Next course in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Next course firing…';
  return <p className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-800">{text}</p>;
}
