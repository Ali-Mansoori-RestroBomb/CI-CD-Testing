export default function MyChatsColumn({ tickets, selected, onSelect }) {
  return (
    <section className="flex min-h-0 flex-col rounded-lg border bg-white" aria-label="My chats">
      <h2 className="border-b px-3 py-2 text-sm font-medium">My chats ({tickets.length})</h2>
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {tickets.length === 0 && <p className="p-2 text-xs text-gray-500">Chats you claim appear here.</p>}
        {tickets.map((t) => (
          <button key={t._id} type="button" onClick={() => onSelect(t._id)}
            className={`block w-full rounded border p-2 text-left ${selected === t._id ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200'}`}>
            <span className="flex items-center justify-between">
              <span className="text-sm font-medium">{t.restaurantName || 'Restaurant'}</span>
              {t.adminUnread > 0 && <span aria-label="unread" className="rounded-full bg-red-600 px-1.5 text-xs text-white">{t.adminUnread}</span>}
            </span>
            {t.status === 'resolved' && <span className="text-[11px] text-emerald-600">Resolved</span>}
            {t.lastMessagePreview && <span className="block truncate text-xs text-gray-500">{t.lastMessagePreview}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}
