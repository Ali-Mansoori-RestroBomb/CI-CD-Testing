import { useEffect, useRef } from 'react';

/**
 * Message list shared by the owner pop-up and the admin desk. `viewer` decides which
 * side is "mine". Owner-side messages arrive with sender 'owner' for both the owner
 * and a manager (the server's owner view carries no sender id), so for the owner
 * viewer the whole restaurant side is "ours".
 */
export default function ChatThread({ messages, viewer, onLoadOlder, onRetry }) {
  const endRef = useRef(null);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'end' }); }, [messages.length]);
  const mine = (m) => m.sender === (viewer === 'admin' ? 'admin' : 'owner');
  return (
    <div className="flex-1 space-y-2 overflow-y-auto p-3">
      {onLoadOlder && messages.length >= 50 && (
        <button type="button" onClick={onLoadOlder} className="mx-auto block text-xs text-indigo-600">Load older</button>
      )}
      {messages.map((m) => {
        const key = m._id || m.clientMsgId;
        if (m.sender === 'system') return <p key={key} className="text-center text-xs text-gray-500">{m.body}</p>;
        const me = mine(m);
        return (
          <div key={key} data-mine={me ? 'true' : 'false'} className={`flex flex-col ${me ? 'items-end' : 'items-start'}`}>
            <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${me ? 'bg-indigo-600 text-white' : 'bg-gray-100 text-gray-900'} ${m.pending ? 'opacity-70' : ''}`}>
              {!me && m.senderName && <p className="mb-0.5 text-xs opacity-70">{m.senderName}</p>}
              <p className="whitespace-pre-wrap break-words">{m.body}</p>
              {(m.attachments || []).map((a) => {
                const url = typeof a === 'string' ? a : a.url;
                return <a key={url} href={url} target="_blank" rel="noreferrer"><img src={url} alt="attachment" className="mt-1 max-h-40 rounded" /></a>;
              })}
            </div>
            {m.pending && <span className="mt-0.5 text-[11px] text-gray-400">Sending…</span>}
            {m.failed && (
              <span className="mt-0.5 text-[11px] text-red-600">
                <span>Not sent</span>
                {onRetry && <> · <button type="button" className="underline" onClick={() => onRetry(m)}>Retry</button></>}
              </span>
            )}
          </div>
        );
      })}
      <div ref={endRef} />
    </div>
  );
}
