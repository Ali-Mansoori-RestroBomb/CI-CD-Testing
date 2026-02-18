export default function MenuChatDrawer({
  open,
  onClose,
  messages,
  inputValue,
  onInputChange,
  onSend,
  loading,
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-40 flex flex-col bg-black/40"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Ask the menu"
    >
      <div
        className="mt-auto flex max-h-[85vh] flex-col rounded-t-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
          <h3 className="text-lg font-semibold text-gray-900">Ask the menu</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1.5 text-gray-500 hover:bg-gray-100"
            aria-label="Close"
          >
            ×
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {messages.length === 0 && (
            <p className="text-sm text-gray-500">
              e.g. &quot;What&apos;s good for sharing?&quot;, &quot;Something light and veg?&quot;
            </p>
          )}
          {messages.map((m, i) => (
            <div
              key={i}
              className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${
                  m.role === 'user' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-900'
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex justify-start">
              <div className="rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-500">
                Thinking…
              </div>
            </div>
          )}
        </div>
        <div className="flex gap-2 border-t border-gray-200 p-3">
          <input
            type="text"
            placeholder="Ask about the menu…"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && onSend()}
            className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={onSend}
            disabled={!inputValue.trim() || loading}
            className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  );
}
