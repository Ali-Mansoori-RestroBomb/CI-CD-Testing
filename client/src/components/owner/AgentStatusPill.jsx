import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { getAgentStatus } from '../../api/printAgent.js';
import { isHubOrigin } from '../../services/hubOrigin.js';

const LEGACY_VALUES = new Set(['lan', 'usb', 'local', 'network', 'browser']);

// Inline SVG, never emoji (project rule). currentColor follows the pill's colour.
const ICON_PATHS = {
  warn: 'M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  ok: 'M20 6 9 17l-5-5',
  off: 'M18 6 6 18M6 6l12 12',
};
function StatusIcon({ kind }) {
  return (
    <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
      <path d={ICON_PATHS[kind]} />
    </svg>
  );
}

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
        <StatusIcon kind="warn" />
        <span>Legacy printer mode — click to fix</span>
      </Link>
    );
  }

  if (!isAgentMode) return null;
  if (!status) return null;

  const { agents, anyConnected, totalAgents } = status;
  let icon, text, color;

  if (totalAgents === 0) {
    icon = 'off';
    text = 'No paired devices';
    color = 'text-red-700';
  } else if (anyConnected) {
    const offlineCount = agents.filter((a) => !a.connected).length;
    if (offlineCount === 0) {
      icon = 'ok';
      text = totalAgents === 1 ? 'Agent connected' : `${totalAgents} agents connected`;
      color = 'text-green-700';
    } else {
      icon = 'warn';
      const connectedCount = totalAgents - offlineCount;
      text = `${connectedCount} of ${totalAgents} agents connected`;
      color = 'text-amber-700';
    }
  } else {
    icon = 'warn';
    text = totalAgents === 1 ? 'Agent offline' : `All ${totalAgents} agents offline`;
    color = 'text-amber-700';
  }

  return (
    <Link
      to="/settings"
      className={`flex items-center gap-1 text-xs ${color} hover:underline`}
      title="Print agent status — click to manage"
    >
      <StatusIcon kind={icon} />
      <span>{text}</span>
    </Link>
  );
}
