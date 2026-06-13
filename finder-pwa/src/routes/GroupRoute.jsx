// GroupRoute — /group/:code. The B3 orchestrator screen. Ties together the join
// flow, live chat, the solve → vote → decide → reopen lifecycle, and the nudge
// viral loop. Backend doc shape (GET /finder/group/:code):
//   { shortCode, creatorDeviceId, area, occasion, members[], solved|null,
//     votes{deviceId:slug}, pendingRequests:{reopen[],resolve[]}, messages[],
//     status: 'collecting'|'solved'|'decided', finalPick:slug|null }
//   solved: { pickSlugs[], blocker|null, relaxedConstraints[], stale }
//   blocker: { reason, relaxable, wouldYield }
//
// Real-time: createGroupSocket (group:message → append, group:updated → re-GET)
// + a 10s fallback poll in case the socket drops.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useFinderAPI } from '../hooks/useFinderAPI'
import { useDeviceId } from '../hooks/useDeviceId'
import { createGroupSocket } from '../lib/groupSocket'
import { track } from '../lib/track'
import { notify } from '../lib/notifications'
import { PrefsForm } from '../components/group/PrefsForm'
import { MemberList } from '../components/group/MemberList'
import { ChatPanel } from '../components/group/ChatPanel'
import { PickList } from '../components/group/PickList'
import ShareStorySheet from '../components/finder/ShareStorySheet'
import { Bell, Hand, Lock, Check, Camera } from 'lucide-react'

const POLL_MS = 10000

// Friendly label for a relaxable filter token.
const RELAX_LABEL = {
  avoid_allergens: 'allergen filter',
  dietary_strict: 'dietary filter',
  budget: 'budget',
}

// Map the group occasion → a ShareStorySheet tag label. Only 'date' gets an
// explicit pre-fill; everything else falls through to the sheet's own derive.
function occasionToTag(occasion) {
  if (/date|romantic|anniversary/i.test(occasion || '')) return 'romantic top tier'
  return undefined
}

export default function GroupRoute() {
  const { code } = useParams()
  const api = useFinderAPI()
  const myDeviceId = useDeviceId()
  const nav = useNavigate()

  const [group, setGroup] = useState(null)
  const [phase, setPhase] = useState('loading') // loading | notfound | join | room
  const [liveMessages, setLiveMessages] = useState([])
  const [busy, setBusy] = useState(null) // 'join' | 'solve' | 'decide' | 'reopen' | 'nudge' | null
  const [joinPrefs, setJoinPrefs] = useState({
    username: '', dietary: [], allergens: [], budgetMax: '', mood: [],
  })
  const [error, setError] = useState(null)
  const [shareDoc, setShareDoc] = useState(null) // hydrated final-pick doc for the story sheet

  const socketRef = useRef(null)

  // ── Initial load: decide join vs room ───────────────────────────────
  async function load() {
    try {
      const g = await api.get(`/group/${code}`)
      setGroup(g)
      const isMember = (g.members || []).some((m) => m.deviceId === myDeviceId)
      setPhase((prev) => (prev === 'room' || isMember ? 'room' : 'join'))
      return g
    } catch (e) {
      if (String(e.message).includes('404') || /not found/i.test(e.message)) {
        setPhase('notfound')
      } else {
        setError(e.message || 'could not load the group.')
      }
      return null
    }
  }

  useEffect(() => {
    let alive = true
    api.get(`/group/${code}`)
      .then((g) => {
        if (!alive) return
        setGroup(g)
        const isMember = (g.members || []).some((m) => m.deviceId === myDeviceId)
        setPhase(isMember ? 'room' : 'join')
      })
      .catch((e) => {
        if (!alive) return
        if (String(e.message).includes('404') || /not found/i.test(e.message)) setPhase('notfound')
        else setError(e.message || 'could not load the group.')
      })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code])

  // ── Notify when the group lands on a pick (real-time, via socket re-GET) ──
  const prevStatusRef = useRef(null)
  useEffect(() => {
    const status = group?.status
    if (!status) return
    const prev = prevStatusRef.current
    prevStatusRef.current = status
    // Only on a live transition INTO 'decided' (not on initial load of an
    // already-decided group), and only while we're a member in the room.
    if (prev && prev !== 'decided' && status === 'decided' && group?.finalPick && phase === 'room') {
      notify({
        type: 'group',
        title: 'your group decided!',
        body: 'the group landed on a place — tap to see the pick.',
        link: `/group/${code}`,
        dedupeKey: `group_decided_${code}`,
      })
    }
  }, [group?.status, group?.finalPick, phase, code])

  // ── Socket + fallback poll: only once we're in the room ─────────────
  useEffect(() => {
    if (phase !== 'room') return
    const sock = createGroupSocket(code, myDeviceId)
    socketRef.current = sock
    sock.onMessage((m) => setLiveMessages((prev) => [...prev, m]))
    sock.onUpdated(() => { load() })
    // Signal "I'm here / state changed" the moment this client's socket is live
    // + has joined the room, so existing members refresh immediately instead of
    // waiting on the 10s fallback poll. (group:touch → group:updated is cheap.)
    sock.touch?.()

    const interval = setInterval(() => { load() }, POLL_MS)
    return () => {
      clearInterval(interval)
      sock.close()
      socketRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, code])

  const me = useMemo(
    () => (group?.members || []).find((m) => m.deviceId === myDeviceId) || null,
    [group, myDeviceId],
  )
  const isCreator = group?.creatorDeviceId === myDeviceId
  const creator = useMemo(
    () => (group?.members || []).find((m) => m.deviceId === group?.creatorDeviceId) || null,
    [group],
  )
  const groupHasAllergens = useMemo(
    () => (group?.members || []).some((m) => (m.allergens || []).length > 0),
    [group],
  )

  // Merge the persisted messages with any live ones not yet in the doc.
  const messages = useMemo(() => {
    const base = group?.messages || []
    const seen = new Set(base.map((m) => `${m.ts}-${m.text}`))
    const extra = liveMessages.filter((m) => !seen.has(`${m.ts}-${m.text}`))
    return [...base, ...extra]
  }, [group, liveMessages])

  // ── Actions ─────────────────────────────────────────────────────────
  async function doJoin() {
    if (busy) return
    setBusy('join'); setError(null)
    const prefs = {
      username: joinPrefs.username.trim() || undefined,
      dietary: joinPrefs.dietary,
      allergens: joinPrefs.allergens,
      mood: joinPrefs.mood,
      budgetMax: joinPrefs.budgetMax !== '' ? Number(joinPrefs.budgetMax) : undefined,
    }
    try {
      await api.post(`/group/${code}/join`, prefs)
      track('group_joined', { code })
      socketRef.current?.touch?.()
      await load()
      setPhase('room')
    } catch (e) {
      setError(e.message || 'could not join. try again.')
    } finally {
      setBusy(null)
    }
  }

  async function doSolve(relax = []) {
    if (busy) return
    setBusy('solve'); setError(null)
    try {
      const out = await api.post(`/group/${code}/solve`, { relax })
      setGroup(out)
      if (out?.solved?.pickSlugs?.length) track('group_solved', { code })
      socketRef.current?.touch?.()
    } catch (e) {
      setError(e.message || 'could not find a spot. try again.')
    } finally {
      setBusy(null)
    }
  }

  async function doVote(slug) {
    try {
      const out = await api.post(`/group/${code}/vote`, { slug })
      setGroup(out)
      track('group_voted', { code })
      socketRef.current?.touch?.()
    } catch (e) {
      setError(e.message || 'vote failed.')
    }
  }

  async function doDecide() {
    if (busy) return
    setBusy('decide'); setError(null)
    try {
      await api.post(`/group/${code}/decide`)
      track('group_decided', { code })
      socketRef.current?.touch?.()
      await load()
    } catch (e) {
      setError(e.message || 'could not lock it in.')
    } finally {
      setBusy(null)
    }
  }

  async function doReopen() {
    if (busy) return
    setBusy('reopen'); setError(null)
    try {
      await api.post(`/group/${code}/reopen`)
      socketRef.current?.touch?.()
      await load()
    } catch (e) {
      setError(e.message || 'could not reopen.')
    } finally {
      setBusy(null)
    }
  }

  async function doNudge(type) {
    if (busy) return
    setBusy('nudge'); setError(null)
    try {
      await api.post(`/group/${code}/nudge`, { type })
      socketRef.current?.touch?.()
      await load()
    } catch (e) {
      setError(e.message || 'could not send the nudge.')
    } finally {
      setBusy(null)
    }
  }

  function sendChat(text) {
    socketRef.current?.send?.(me?.username || 'someone', text)
  }

  // Open the Insta-Story share sheet for the final pick. The decided block only
  // has the slug, so hydrate it via the same detail endpoint PickList uses, then
  // map to the shape ShareStorySheet reads (slug/name/area + google.rating/photo).
  async function openStoryShare(slug) {
    track('story_share_open', { slug, source: 'group' })
    // Optimistic minimal doc so the sheet opens immediately; enrich on fetch.
    setShareDoc({ slug, name: slug, area: group?.area })
    try {
      const d = await api.get(`/restaurant/${slug}`)
      setShareDoc({ slug, name: d?.name || slug, area: d?.area || group?.area, google: d?.google || d?.sources?.google })
    } catch {
      /* keep the minimal doc — the card still renders gradient-only */
    }
  }

  // WhatsApp / Web Share for the final pick.
  async function shareFinal(slug) {
    const url = `${window.location.origin}/r/${slug}`
    const text = `we picked it — let's go!`
    if (navigator.share) {
      try { await navigator.share({ title: 'Restrobomb group', text, url }); return } catch { return }
    }
    const wa = `https://wa.me/?text=${encodeURIComponent(`${text}\n${url}`)}`
    window.open(wa, '_blank', 'noopener')
  }

  // ── States ──────────────────────────────────────────────────────────
  if (phase === 'loading') {
    return (
      <section className="stage flex items-center justify-center px-5">
        <p className="display text-h1 text-cream-muted">loading…</p>
      </section>
    )
  }

  if (phase === 'notfound') {
    return (
      <section className="stage flex flex-col items-center justify-center px-5 text-center">
        <p className="display text-h1 text-magenta">group not found</p>
        <p className="mt-3 text-lead text-cream-muted">
          this group may have expired (groups last 24h) or the code is wrong.
        </p>
        <button onClick={() => nav('/group/new')} className="mt-7 btn-pill bg-cream text-canvas hover:bg-cream-200">
          start a new group →
        </button>
      </section>
    )
  }

  // ── JOIN flow (non-member) ──────────────────────────────────────────
  if (phase === 'join') {
    return (
      <section className="stage flex flex-col">
        <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
          <button onClick={() => nav('/')} className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition">
            ← back
          </button>
          <span className="sticker bg-magenta text-canvas" style={{ '--sticker-tilt': '2deg' }}>
            join · {group?.shortCode}
          </span>
        </header>

        <div className="relative z-10 flex-1 px-5 pt-8 pb-12 max-w-xl mx-auto w-full stagger">
          <h1 className="text-mega tight">
            you&apos;re<br /><span className="text-magenta">invited</span>.
          </h1>
          <p className="mt-4 text-lead text-cream-muted max-w-md">
            {group?.area ? <>deciding where to eat in <span className="text-cream">{group.area}</span>. </> : null}
            add what you want — the group sees everyone&apos;s prefs.
          </p>

          <div className="mt-8 pt-6 border-t border-canvas-600">
            <PrefsForm value={joinPrefs} onChange={setJoinPrefs} />
          </div>

          {error && <p className="mt-6 text-caption text-magenta">{error}</p>}

          <div className="mt-10">
            <button
              onClick={doJoin}
              disabled={busy === 'join'}
              className="btn-pill w-full bg-cream text-canvas hover:bg-cream-200 disabled:bg-canvas-600 disabled:text-cream-dim"
            >
              {busy === 'join' ? 'joining…' : 'join the group →'}
            </button>
          </div>
        </div>
      </section>
    )
  }

  // ── ROOM (member) ───────────────────────────────────────────────────
  const status = group?.status
  const solved = group?.solved
  const hasPicks = solved?.pickSlugs?.length > 0
  const blocker = solved?.blocker

  return (
    <section className="stage flex flex-col">
      <header className="relative z-10 px-5 pt-5 flex items-center justify-between">
        <button onClick={() => nav('/')} className="text-cream-muted text-caption font-mono uppercase tracking-[0.18em] hover:text-cream transition">
          ← home
        </button>
        <span className="sticker bg-magenta text-canvas" style={{ '--sticker-tilt': '2deg' }}>
          group · {group?.shortCode}
        </span>
      </header>

      <div className="relative z-10 flex-1 px-5 pt-6 pb-16 max-w-xl mx-auto w-full flex flex-col gap-8">
        <div>
          <h1 className="text-h1 tight">
            {group?.area ? <>{group.area} </> : null}
            <span className="text-magenta">·</span> {group?.occasion}
          </h1>
        </div>

        <MemberList members={group?.members} myDeviceId={myDeviceId} creatorDeviceId={group?.creatorDeviceId} />

        {/* ── COLLECTING ── */}
        {status === 'collecting' && (
          <div className="surface px-5 py-6">
            {isCreator ? (
              <>
                <p className="text-lead text-cream mb-4">everyone in? find the spot.</p>
                <button
                  onClick={() => doSolve([])}
                  disabled={busy === 'solve'}
                  className="btn-pill w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame disabled:bg-canvas-600 disabled:text-cream-dim"
                >
                  {busy === 'solve' ? 'finding…' : 'find our spot →'}
                </button>
                {(group?.pendingRequests?.resolve?.length > 0) && (
                  <p className="mt-3 font-mono text-micro uppercase tracking-[0.16em] text-acid">
                    {/* bell */}<Bell size={13} aria-hidden /> {group.pendingRequests.resolve.length} friend{group.pendingRequests.resolve.length > 1 ? 's' : ''} want to re-find
                  </p>
                )}
              </>
            ) : (
              <>
                <p className="text-lead text-cream-muted">
                  waiting for <span className="text-cream">{creator?.username || 'the host'}</span> to find the spot…
                </p>
                <button
                  onClick={() => doNudge('resolve')}
                  disabled={busy === 'nudge'}
                  className="mt-4 btn-pill bg-canvas-700 text-cream hover:bg-canvas-600 disabled:text-cream-dim"
                >
                  {busy === 'nudge' ? 'nudging…' : <><Hand size={14} aria-hidden /> nudge the host</>}
                </button>
              </>
            )}
          </div>
        )}

        {/* ── SOLVED ── */}
        {status === 'solved' && (
          <div className="flex flex-col gap-5">
            {solved?.stale && isCreator && (
              <button
                onClick={() => doSolve([])}
                disabled={busy === 'solve'}
                className="surface px-4 py-3 text-left text-caption text-acid hover:bg-canvas-700 transition"
              >
                ↻ prefs changed since the last find — re-find?
              </button>
            )}
            {solved?.stale && !isCreator && (
              <p className="font-mono text-micro uppercase tracking-[0.16em] text-acid">
                ↻ prefs changed — waiting for {creator?.username || 'the host'} to re-find
              </p>
            )}
            {solved?.relaxedConstraints?.length > 0 && (
              <p className="font-mono text-micro uppercase tracking-[0.16em] text-cream-dim">
                ↪ relaxed: {solved.relaxedConstraints.map((r) => RELAX_LABEL[r] || r).join(', ')}
              </p>
            )}

            {hasPicks ? (
              <>
                <div>
                  <p className="font-mono text-micro uppercase tracking-[0.18em] text-cream-dim mb-3">
                    the shortlist · vote your pick
                  </p>
                  <PickList
                    api={api}
                    slugs={solved.pickSlugs}
                    hasAllergens={groupHasAllergens}
                    votes={group?.votes}
                    myDeviceId={myDeviceId}
                    onVote={doVote}
                  />
                </div>

                {isCreator && (
                  <button
                    onClick={doDecide}
                    disabled={busy === 'decide'}
                    className="btn-pill w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame disabled:bg-canvas-600 disabled:text-cream-dim"
                  >
                    {busy === 'decide' ? 'locking…' : <><Lock size={14} aria-hidden /> lock it in →</>}
                  </button>
                )}
              </>
            ) : blocker ? (
              <div className="surface px-5 py-6">
                <span className="sticker bg-magenta text-canvas inline-flex mb-3" style={{ '--sticker-tilt': '-4deg' }}>
                  honest mode
                </span>
                <p className="text-lead text-cream">{blocker.reason}.</p>
                {isCreator ? (
                  <button
                    onClick={() => doSolve([blocker.relaxable])}
                    disabled={busy === 'solve'}
                    className="mt-5 btn-pill w-full bg-flame text-canvas hover:bg-flame-500 disabled:bg-canvas-600 disabled:text-cream-dim"
                  >
                    {busy === 'solve'
                      ? 'retrying…'
                      : `relax ${RELAX_LABEL[blocker.relaxable] || blocker.relaxable} & retry${blocker.wouldYield ? ` (${blocker.wouldYield})` : ''} →`}
                  </button>
                ) : (
                  <p className="mt-4 text-caption text-cream-muted">
                    ask <span className="text-cream">{creator?.username || 'the host'}</span> to loosen a filter.
                  </p>
                )}
              </div>
            ) : null}
          </div>
        )}

        {/* ── DECIDED ── */}
        {status === 'decided' && group?.finalPick && (
          <div className="flex flex-col gap-5">
            <div className="surface px-5 py-6 text-center">
              <span className="sticker bg-acid text-canvas inline-flex mb-3" style={{ '--sticker-tilt': '-3deg' }}>
                <Check size={11} aria-hidden /> decided
              </span>
              <p className="display text-h2 tight">it&apos;s settled.</p>
            </div>

            <PickList
              api={api}
              slugs={[group.finalPick]}
              hasAllergens={groupHasAllergens}
              votes={group?.votes}
              myDeviceId={myDeviceId}
              onVote={doVote}
            />

            <button
              onClick={() => shareFinal(group.finalPick)}
              className="btn-pill w-full bg-flame text-canvas hover:bg-flame-500 shadow-glow-flame"
            >
              ↗ let's go · share
            </button>

            <button
              onClick={() => openStoryShare(group.finalPick)}
              className="btn-pill w-full bg-canvas-700 text-cream hover:bg-canvas-600"
            >
              <Camera size={14} aria-hidden /> share where we're going
            </button>

            {isCreator ? (
              <>
                <button
                  onClick={doReopen}
                  disabled={busy === 'reopen'}
                  className="btn-pill w-full bg-canvas-700 text-cream hover:bg-canvas-600 disabled:text-cream-dim"
                >
                  {busy === 'reopen' ? 'reopening…' : 'reopen the vote'}
                </button>
                {group?.pendingRequests?.reopen?.length > 0 && (
                  <p className="font-mono text-micro uppercase tracking-[0.16em] text-acid text-center">
                    {/* bell */}<Bell size={13} aria-hidden /> {group.pendingRequests.reopen.length} friend{group.pendingRequests.reopen.length > 1 ? 's' : ''} want to reopen
                  </p>
                )}
              </>
            ) : (
              <button
                onClick={() => doNudge('reopen')}
                disabled={busy === 'nudge'}
                className="btn-pill w-full bg-canvas-700 text-cream hover:bg-canvas-600 disabled:text-cream-dim"
              >
                {busy === 'nudge' ? 'asking…' : 'ask to reopen'}
              </button>
            )}
          </div>
        )}

        {error && <p className="text-caption text-magenta">{error}</p>}

        {/* Chat is always available in the room */}
        <ChatPanel messages={messages} myDeviceId={myDeviceId} onSend={sendChat} />
      </div>

      <ShareStorySheet
        open={!!shareDoc}
        onClose={() => setShareDoc(null)}
        doc={shareDoc}
        defaultTag={occasionToTag(group?.occasion)}
      />
    </section>
  )
}
