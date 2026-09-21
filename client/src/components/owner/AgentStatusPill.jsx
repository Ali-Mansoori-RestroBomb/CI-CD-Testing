import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAgentStatus } from '../../api/printAgent.js';
import { isHubOrigin } from '../../services/hubOrigin.js';

const LEGACY_VALUES = new Set(['lan', 'usb', 'local', 'network', 'browser']);

export default function AgentStatusPill({ printerType }) {
  const [status, setStatus] = useState(null);
  // The hub cannot answer print-agent status, so without this the empty fallback below
  // paints a false red "No paired devices" while printing is in fact working.
  const onHub = isHubOrigin();
  const isAgentMode = printerType === 'agent' && !onHub;
  const isLegacy = LEGACY_VALUES.has(printerType);

  useEffect(() => {
    if (!isAgentMode) return;
    let timer;
    let cancelled = false;
    const poll = async () => {
      try {
        const data = await getAgentStatus();
        if (!cancelled) setStatus(data);
      } catch (err) {
        if (cancelled) return;
        // 403 = this role can't see printers. It won't change mid-session, so stop
        // asking every 30s (prod logs showed it doing exactly that).
        if (err?.response?.status === 403) { setStatus(null); return; }
        setStatus({ agents: [], anyConnected: false, totalAgents: 0 });
      }
      if (!cancelled) timer = setTimeout(poll, 30_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isAgentMode]);

  if (isLegacy) {
    return (
      <Link
        to="/settings"
        className="flex items-center gap-1 text-xs text-amber-700 hover:underline"
        title="Printer mode is on a legacy value — click to migrate"
      >
        <span>⚠️</span>
        <span>Legacy printer mode — click to fix</span>
      </Link>
    );
  }

  if (!isAgentMode) return null;
  if (!status) return null;

  const { agents, anyConnected, totalAgents } = status;
  let icon, text, color;

  if (totalAgents === 0) {
    icon = '❌';
    text = 'No paired devices';
    color = 'text-red-700';
  } else if (anyConnected) {
    const offlineCount = agents.filter((a) => !a.connected).length;
    if (offlineCount === 0) {
      icon = '✅';
      text = totalAgents === 1 ? 'Agent connected' : `${totalAgents} agents connected`;
      color = 'text-green-700';
    } else {
      icon = '⚠️';
      const connectedCount = totalAgents - offlineCount;
      text = `${connectedCount} of ${totalAgents} agents connected`;
      color = 'text-amber-700';
    }
  } else {
    icon = '⚠️';
    text = totalAgents === 1 ? 'Agent offline' : `All ${totalAgents} agents offline`;
    color = 'text-amber-700';
  }

  return (
    <Link
      to="/settings"
      className={`flex items-center gap-1 text-xs ${color} hover:underline`}
      title="Print agent status — click to manage"
    >
      <span>{icon}</span>
      <span>{text}</span>
    </Link>
  );
}
