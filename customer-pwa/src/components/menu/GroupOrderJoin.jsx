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
    <div className="border-b border-gray-200 bg-gray-50 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onStartGroup}
          disabled={groupStarting}
          className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
        >
          {groupStarting ? 'Starting…' : 'Start group order'}
        </button>
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <input
            type="text"
            placeholder="Have a code?"
            value={groupJoinCodeInput}
            onChange={(e) => {
              onJoinCodeChange(e.target.value.toUpperCase());
              onClearJoinError?.();
            }}
            className="max-w-[8rem] rounded-lg border border-gray-300 px-2 py-1.5 text-sm uppercase"
          />
          <button
            type="button"
            onClick={onJoinByCode}
            className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white"
          >
            Join
          </button>
        </div>
      </div>
      {groupJoinError && <p className="mt-1 text-sm text-red-600">{groupJoinError}</p>}
    </div>
  );
}
