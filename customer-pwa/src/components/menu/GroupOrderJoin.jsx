export default function GroupOrderJoin({
  onStartGroup,
  groupStarting,
  groupJoinCodeInput,
  onJoinCodeChange,
  onJoinByCode,
  groupJoinError,
  onClearJoinError,
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="space-y-4">
        <button
          type="button"
          onClick={onStartGroup}
          disabled={groupStarting}
          className="w-full rounded-lg border border-gray-300 bg-gray-50 px-4 py-3 text-sm font-medium text-gray-700 disabled:opacity-50"
        >
          {groupStarting ? 'Starting…' : 'Start group order'}
        </button>
        <div className="flex items-center gap-2">
          <input
            type="text"
            placeholder="Have a code?"
            value={groupJoinCodeInput}
            onChange={(e) => {
              onJoinCodeChange(e.target.value.toUpperCase());
              onClearJoinError?.();
            }}
            className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm uppercase"
          />
          <button
            type="button"
            onClick={onJoinByCode}
            className="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white"
          >
            Join
          </button>
        </div>
      </div>
      {groupJoinError && <p className="mt-2 text-sm text-red-600">{groupJoinError}</p>}
    </div>
  );
}
