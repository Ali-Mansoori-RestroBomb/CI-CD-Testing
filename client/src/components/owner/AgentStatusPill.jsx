import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

export default function AgentStatusPill({ printerType }) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    if (printerType !== 'agent') return;
    let timer;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await axios.get('/restaurants/me/print-agent/status');
        if (!cancelled) setStatus(res.data);
      } catch {
        if (!cancelled) setStatus({ connected: false });
      }
      if (!cancelled) timer = setTimeout(poll, 30 * 1000);
    };
    poll();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [printerType]);

  if (printerType !== 'agent') return null;
  if (!status) return null;

  let icon, text, color;
  if (status.connected) {
    icon = '✅'; text = 'Agent connected'; color = 'text-green-700';
  } else if (status.lastSeenAt) {
    const mins = Math.round((Date.now() - new Date(status.lastSeenAt).getTime()) / 60000);
    icon = '⚠️'; text = `Agent offline (${mins} min)`; color = 'text-amber-700';
  } else {
    icon = '❌'; text = 'Agent never connected'; color = 'text-red-700';
  }

  return (
    <Link to="/settings" className={`flex items-center gap-1 text-xs ${color} hover:underline`} title="Print agent status — click to manage">
      <span>{icon}</span>
      <span>{text}</span>
    </Link>
  );
}
