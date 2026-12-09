// MemberList — who's in the room. Shows the live "N joined" count, each member's
// username, a subtle "you" marker on the current device, and their dietary /
// allergen tags so the whole group can see the constraints the solver is honouring.
//
// Member shape (from the brain group doc): { deviceId, username, dietary[],
// allergens[], budgetMax, mood[] }.

export function MemberList({ members = [], myDeviceId, creatorDeviceId }) {
  return (
    <div>
      <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-3">
        {members.length} joined
      </p>
      <ul className="flex flex-col gap-2">
        {members.map((m) => {
          const isMe = m.deviceId === myDeviceId
          const isCreator = m.deviceId === creatorDeviceId
          const tags = [...(m.dietary || []), ...(m.allergens || [])]
          return (
            <li
              key={m.deviceId || m.username}
              className="surface px-4 py-3 flex flex-wrap items-center gap-x-2 gap-y-1.5"
            >
              <span className="text-cream font-medium">{m.username}</span>
              {isCreator && (
                <span className="font-mono text-micro uppercase tracking-[0.16em] text-magenta">
                  host
                </span>
              )}
              {isMe && (
                <span
                  className="sticker bg-acid text-canvas !py-0.5 !px-2 text-micro"
                  style={{ '--sticker-tilt': '-3deg' }}
                >
                  you
                </span>
              )}
              {tags.length > 0 && (
                <span className="basis-full flex flex-wrap gap-1.5 mt-0.5">
                  {tags.map((t) => (
                    <span
                      key={t}
                      className="px-2 py-0.5 rounded-chip bg-canvas-700 text-cream-muted text-micro font-mono uppercase tracking-[0.1em]"
                    >
                      {t.replace(/_/g, ' ')}
                    </span>
                  ))}
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
