import { useEffect, useState } from 'react';
import { getChainHistory } from '../../api/group.js';

function IconMember(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M17 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9.5" cy="7" r="3.5" />
    </svg>
  );
}

function IconMoney(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M3 10h18" />
      <circle cx="12" cy="15" r="1.25" />
    </svg>
  );
}

function IconOffer(props) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" {...props}>
      <path d="M20 12 12.6 4.6a2 2 0 0 0-1.4-.6H5a1 1 0 0 0-1 1v6.2a2 2 0 0 0 .6 1.4L12 20l8-8Z" />
      <circle cx="8.5" cy="8.5" r="1.25" />
    </svg>
  );
}

function ActionIcon({ action, className }) {
  if (action?.startsWith('finance.')) return <IconMoney className={className} />;
  if (action?.startsWith('offer.')) return <IconOffer className={className} />;
  return <IconMember className={className} />;
}

const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

function branchName(branches, restaurantId) {
  if (!restaurantId) return '';
  const match = (branches || []).find((b) => String(b.restaurantId) === String(restaurantId));
  return match?.name || String(restaurantId);
}

function formatWhen(at) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const SIMPLE_ACTION_TEXT = {
  'member.created': 'was added to the team',
  'member.deactivated': 'was deactivated',
  'member.reactivated': 'was reactivated',
  'member.password_reset': 'had their password reset',
  'member.updated': "'s details were updated",
};

/** What happened, in one line — never just "something changed". */
function describe(entry, branches) {
  const { action, target, amount, restaurantId, note } = entry;
  const label = target?.label || 'A member';

  switch (action) {
    case 'member.created':
    case 'member.deactivated':
    case 'member.reactivated':
    case 'member.password_reset':
      return `${label} ${SIMPLE_ACTION_TEXT[action]}.`;
    case 'member.updated':
      return `${label}${SIMPLE_ACTION_TEXT[action]}.`;
    case 'finance.approved':
    case 'finance.rejected': {
      const verb = action === 'finance.approved' ? 'Approved' : 'Rejected';
      const branch = branchName(branches, restaurantId);
      let text = `${verb} ${money(amount)}`;
      if (branch) text += ` · ${branch}`;
      if (target?.label) text += ` — ${target.label}`;
      if (note) text += ` (${note})`;
      return text;
    }
    case 'offer.published':
      return target?.label ? `Published "${target.label}".` : 'Published an offer.';
    case 'offer.updated':
      // Already a sentence ('2 offers deactivated') — wrapping it in
      // Published"..." read as nonsense.
      return target?.label ? `${target.label}.` : 'Updated chain offers.';
    default:
      return target?.label || 'Something changed.';
  }
}

/** One key, rendered as its own element so a substring match (and a test) can find it on its own. */
function KeyList({ keys, tone }) {
  return keys.map((k, i) => (
    <span key={k}>
      {i > 0 && ', '}
      <code className={`rounded px-1 py-0.5 text-[11px] ${tone}`}>{k}</code>
    </span>
  ));
}

/**
 * Access changes, named — never a raw array dump.
 *
 * "Removed `finance:approve`" is the whole point: an owner scanning the
 * timeline needs to see exactly what right moved, not that "permissions
 * changed".
 */
function AccessChange({ changes, branches }) {
  const added = changes?.added || [];
  const removed = changes?.removed || [];
  const b = changes?.branches;
  const bAdded = b?.added || [];
  const bRemoved = b?.removed || [];
  const bChanged = b?.changed || [];
  const hasBranchChange = bAdded.length || bRemoved.length || bChanged.length;
  if (!added.length && !removed.length && !hasBranchChange) return null;

  // Prefer the name stamped on the row; fall back to the live branch list, then
  // to the id. The stored name is what keeps an old row readable after a branch
  // is renamed or detached.
  const nameFor = (g) =>
    g.name || (branches || []).find((x) => String(x.restaurantId) === String(g.restaurantId))?.name || String(g.restaurantId);

  return (
    <div className="mt-1 space-y-0.5 text-xs text-neutral-500 dark:text-neutral-400">
      {(added.length > 0 || removed.length > 0) && (
        <p className="flex flex-wrap gap-x-3 gap-y-0.5">
          {added.length > 0 && (
            <span>
              Added <KeyList keys={added} tone="bg-green-500/10 text-green-700 dark:text-green-400" />
            </span>
          )}
          {removed.length > 0 && (
            <span>
              Removed <KeyList keys={removed} tone="bg-red-500/10 text-red-700 dark:text-red-400" />
            </span>
          )}
        </p>
      )}

      {/* Branch grants are access too. Rendering only the top-level ticks made
          widening a branch from view to full — and handing over `cash` inside
          it — look byte-identical to a rename. */}
      {bAdded.map((g) => (
        <p key={`a-${g.restaurantId}`}>
          Gave access to <span className="font-medium">{nameFor(g)}</span>
          {g.access ? ` (${g.access})` : ''}
          {g.permissions?.length ? <> · <KeyList keys={g.permissions} tone="bg-green-500/10 text-green-700 dark:text-green-400" /></> : null}
        </p>
      ))}
      {bRemoved.map((g) => (
        <p key={`r-${g.restaurantId}`}>
          Removed access to <span className="font-medium">{nameFor(g)}</span>
        </p>
      ))}
      {bChanged.map((g) => (
        <p key={`c-${g.restaurantId}`}>
          <span className="font-medium">{nameFor(g)}</span>
          {g.access && <> · access {g.access.from} → {g.access.to}</>}
          {g.role && <> · role {g.role.from} → {g.role.to}</>}
          {g.permissions?.added?.length ? <> · added <KeyList keys={g.permissions.added} tone="bg-green-500/10 text-green-700 dark:text-green-400" /></> : null}
          {g.permissions?.removed?.length ? <> · removed <KeyList keys={g.permissions.removed} tone="bg-red-500/10 text-red-700 dark:text-red-400" /></> : null}
        </p>
      ))}
    </div>
  );
}

/**
 * One timeline of who-did-what, for a single member or the whole chain.
 *
 * `memberId` narrows to one executive (matches server `target.id`); omit it
 * to show every row for the chain. `branches` is an optional lookup
 * (`[{ restaurantId, name }]`) for labelling money rows — callers that
 * already hold the branch list (GroupMembersPanel, GroupHistoryPage) pass it
 * through rather than this component fetching it a second time.
 *
 * Support actions (`actor.kind === 'superadmin'`) are labelled RestroBomb
 * support so an owner never reads an unexplained change as coming from
 * nowhere.
 */
export default function MemberHistory({ memberId, branches }) {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    getChainHistory(memberId ? { memberId } : {})
      .then((data) => { if (!cancelled) setEntries(data?.entries || []); })
      .catch(() => { if (!cancelled) setError('Could not load history.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [memberId]);

  return (
    <div className="rounded-lg border border-neutral-200 dark:border-neutral-800">
      {loading && (
        <p className="px-4 py-6 text-center text-sm text-neutral-400">Loading history…</p>
      )}
      {!loading && error && (
        <p className="px-4 py-6 text-center text-sm text-red-600">{error}</p>
      )}
      {!loading && !error && entries.length === 0 && (
        <p className="px-4 py-6 text-center text-sm text-neutral-400">No changes recorded yet.</p>
      )}
      {!loading && !error && entries.length > 0 && (
        <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {entries.map((entry) => (
            <li key={entry._id} className="flex gap-3 px-4 py-3">
              <ActionIcon action={entry.action} className="mt-0.5 h-4 w-4 flex-shrink-0 text-neutral-400" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-neutral-800 dark:text-neutral-100">
                    <span>{entry.actor?.name || 'Someone'}</span>
                    {entry.actor?.kind === 'superadmin' && (
                      <span className="rounded-full bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                        RestroBomb support
                      </span>
                    )}
                    {entry.actor?.title && (
                      <span className="text-xs font-normal text-neutral-400">{entry.actor.title}</span>
                    )}
                  </div>
                  <time className="whitespace-nowrap text-xs text-neutral-400" dateTime={entry.at}>
                    {formatWhen(entry.at)}
                  </time>
                </div>
                <p className="mt-0.5 text-sm text-neutral-600 dark:text-neutral-300">
                  {describe(entry, branches)}
                </p>
                <AccessChange changes={entry.changes} branches={branches} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
