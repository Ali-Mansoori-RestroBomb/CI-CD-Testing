import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAdminSocket } from '../../hooks/useAdminSocket.js';
import { useAuthStore } from '../../store/authStore.js';
import * as api from '../../api/supportChat.js';
import PoolColumn from './supportChat/PoolColumn.jsx';
import MyChatsColumn from './supportChat/MyChatsColumn.jsx';
import ThreadPanel from './supportChat/ThreadPanel.jsx';

const upsert = (list, row) => [row, ...list.filter((r) => r._id !== row._id)];
const drop = (list, id) => list.filter((r) => r._id !== id);
const TABS = [['pool', 'Pool'], ['mine', 'My chats'], ['thread', 'Thread']];

const closedText = (reason, name) => {
  if (reason === 'moved') return `This chat was moved to ${name || 'another admin'}`;
  if (reason === 'released') return 'This chat was released.';
  if (reason === 'closed') return 'This chat was closed.';
  return 'This chat is no longer yours.';
};

/** Orchestrator: owns pool / mine / selection and the live feed. The columns and the thread are presentational. */
export default function SupportChatPage() {
  const socket = useAdminSocket();
  const user = useAuthStore((s) => s.user);
  const [params, setParams] = useSearchParams();
  const [pool, setPool] = useState({ open: [], claimedByOthers: [], online: [] });
  const [mine, setMine] = useState([]);
  const [stale, setStale] = useState(() => new Set());
  const [closed, setClosed] = useState('');
  const selected = params.get('ticket');
  // A deep link on a phone must land on the thread, not the pool.
  const [tab, setTab] = useState(() => (selected ? 'thread' : 'pool'));

  const refresh = useCallback(async () => {
    const [p, m] = await Promise.all([api.getPool(), api.getMine()]);
    setPool({ open: p.open || [], claimedByOthers: p.claimedByOthers || [], online: p.online || [] });
    setMine(m.tickets || []);
  }, []);
  const refreshQuiet = useCallback(() => { refresh().catch(() => {}); }, [refresh]);
  useEffect(() => { refreshQuiet(); }, [refreshQuiet]);

  useEffect(() => {
    if (!socket) return undefined;
    const h = {
      'pool:ticket_created': ({ row }) => {
        setPool((p) => ({ ...p, open: [...drop(p.open, row._id), row] }));
        if (document.hidden && window.Notification?.permission === 'granted') {
          new window.Notification('New support chat', { body: row.restaurantName || 'A restaurant needs help' });
        }
      },
      'pool:ticket_updated': ({ row }) => setPool((p) => ({ ...p, open: p.open.map((r) => (r._id === row._id ? row : r)) })),
      'pool:ticket_claimed': ({ row }) => {
        // My own claim belongs in /mine, never under "other admins".
        const mineNow = !!user?.id && row.claimedBy === user.id;
        setPool((p) => ({ ...p, open: drop(p.open, row._id), claimedByOthers: mineNow ? drop(p.claimedByOthers, row._id) : upsert(p.claimedByOthers, row) }));
        refreshQuiet(); // also reconciles /mine when this claim was ours
      },
      'pool:ticket_released': ({ row }) => {
        setPool((p) => ({ ...p, claimedByOthers: drop(p.claimedByOthers, row._id), open: [...drop(p.open, row._id), row] }));
        setMine((m) => drop(m, row._id));
        setStale((s) => { const n = new Set(s); n.delete(row._id); return n; });
      },
      'pool:ticket_closed': ({ row }) => {
        setPool((p) => ({ ...p, open: drop(p.open, row._id), claimedByOthers: drop(p.claimedByOthers, row._id) }));
        setStale((s) => { const n = new Set(s); n.delete(row._id); return n; });
        refreshQuiet();
      },
      'pool:ticket_stale': ({ row }) => setStale((s) => new Set(s).add(row._id)),
      // The row carries no restaurant name (known gap), so refetch /mine instead of using it.
      'support:assigned_to_you': () => refreshQuiet(),
      connect: () => refreshQuiet(),
    };
    Object.entries(h).forEach(([ev, fn]) => socket.on(ev, fn));
    return () => Object.entries(h).forEach(([ev, fn]) => socket.off(ev, fn));
  }, [socket, refreshQuiet, user?.id]);

  useEffect(() => {
    if (window.Notification?.permission === 'default') window.Notification.requestPermission?.();
  }, []);

  const select = (id) => { setClosed(''); setParams(id ? { ticket: id } : {}, { replace: !!id && !selected }); if (id) setTab('thread'); };
  const summary = selected ? [...pool.claimedByOthers, ...pool.open].find((r) => r._id === selected) : null;

  const panel = selected ? (
    <ThreadPanel key={selected} ticketId={selected} socket={socket} me={user} summary={summary}
      onChanged={refreshQuiet}
      onClosed={(reason, name) => { setClosed(closedText(reason, name)); setParams({}); setTab('pool'); refreshQuiet(); }} />
  ) : (
    <div className="self-center text-center text-sm text-gray-500">
      {closed && <p role="status" className="mb-2 rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">{closed}</p>}
      <p>Claim a chat from the pool to start.</p>
    </div>
  );

  return (
    <div>
      <div role="tablist" className="flex gap-2 border-b px-3 pt-2 lg:hidden">
        {TABS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`px-3 py-1 text-sm ${tab === k ? 'border-b-2 border-indigo-600 font-medium' : 'text-gray-500'}`}>{l}</button>
        ))}
      </div>
      <div className="grid h-[calc(100vh-7rem)] grid-cols-1 gap-3 p-3 lg:h-[calc(100vh-4rem)] lg:grid-cols-[300px_300px_1fr]">
        <div className={`${tab === 'pool' ? 'flex' : 'hidden'} min-h-0 flex-col lg:flex`}>
          <PoolColumn pool={pool} stale={stale} onRefresh={refreshQuiet}
            onClaimed={(row) => { setMine((m) => upsert(m, row)); select(row._id); refreshQuiet(); }}
            onGone={(id) => setPool((p) => ({ ...p, open: drop(p.open, id) }))} />
        </div>
        <div className={`${tab === 'mine' ? 'flex' : 'hidden'} min-h-0 flex-col lg:flex`}>
          <MyChatsColumn tickets={mine} selected={selected} onSelect={select} />
        </div>
        <div className={`${tab === 'thread' ? 'flex' : 'hidden'} min-h-0 flex-col lg:flex`}>{panel}</div>
      </div>
    </div>
  );
}
