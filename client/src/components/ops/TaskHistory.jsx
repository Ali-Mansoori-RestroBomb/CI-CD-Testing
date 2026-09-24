/**
 * The per-task timeline.
 *
 * Oldest first, because a history reads as a story: created, assigned,
 * submitted, flagged, submitted again. The server writes each event in the
 * SAME update as the status change, so what this renders can never be one
 * step behind what the badge says.
 */

const LABELS = {
  created: 'created this',
  assigned: 'assigned it',
  reassigned: 'reassigned it',
  submitted: 'marked it done',
  flagged: 'sent it back',
  accepted: 'accepted it',
  reopened: 'reopened it',
};

function formatAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}

export default function TaskHistory({ history = [] }) {
  if (!history.length) return null;
  return (
    <ol aria-label="History" className="mt-3 space-y-2 border-l border-gray-200 pl-4">
      {history.map((e, i) => (
        <li key={i} className="text-xs text-gray-600">
          {/* A blank name is the one thing a record must never show. */}
          <span className="font-medium text-gray-800">{e.actor?.name || 'Someone'}</span>
          {' '}
          {LABELS[e.action] || e.action}
          {e.detail ? <span className="text-gray-500"> — {e.detail}</span> : null}
          <span className="ml-2 text-gray-400">{formatAt(e.at)}</span>
        </li>
      ))}
    </ol>
  );
}
