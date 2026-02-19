export default function GroupOrderBanner({
  isGroupStarter,
  joinCode,
  onCopyLink,
  onLeaveGroup,
  canLeave = true,
}) {
  return (
    <div className="border-b border-primary-200 bg-primary-50 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-primary-800">Group order</span>
        {isGroupStarter && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white px-2 py-1 font-mono text-sm text-primary-900">
              {joinCode}
            </span>
            <button
              type="button"
              onClick={onCopyLink}
              className="rounded-lg border border-primary-300 bg-white px-3 py-1.5 text-sm font-medium text-primary-700"
            >
              Copy link
            </button>
          </div>
        )}
        {!isGroupStarter && (
          <span className="text-sm text-primary-700">You&apos;re in a group order</span>
        )}
        {canLeave ? (
          <button
            type="button"
            onClick={onLeaveGroup}
            className="text-sm font-medium text-primary-600 underline"
          >
            Leave group
          </button>
        ) : (
          <span className="text-sm text-gray-500">You can leave only when others have left.</span>
        )}
      </div>
    </div>
  );
}
