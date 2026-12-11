/**
 * The Chotu page.
 *
 * ── What Chotu is ─────────────────────────────────────────────────────────
 *
 * Not a voice command line. The design spec
 * (`docs/superpowers/specs/2026-08-12-chotu-person-centric-voice-spine-design.md`)
 * opens by rejecting exactly that: every earlier build treated voice as a
 * property of a *screen* — a mic on the POS page, a mic on the KDS — and Chotu
 * only ever answered through the device you spoke into, only ever after you
 * spoke first.
 *
 * The thing being built addresses *people*. Everyone wears one earpiece on
 * their own phone. Chotu speaks first, by name, and manages the question until
 * it is answered or he hands it to a human. The spec calls him "he" throughout,
 * and so does this page.
 *
 * ── The honesty rule, which is not mine ───────────────────────────────────
 *
 * `docs/superpowers/specs/2026-07-18-website-revamp-design.md` already binds
 * this site: "Copy commits only to what demos live today (wake word, voice
 * order punch, settle/print). Undeployed capabilities are phrased as
 * demo-able, never as installed-base fact."
 *
 * So every beat below carries a `state`, and the page prints it:
 *   live    — demo-able today, piloted at a real store
 *   built   — code written and unit-tested, not yet switched on against orders
 *   design  — specified, not built
 *
 * That distinction is load-bearing. The S0 spine is genuinely built — the
 * dialog machine, the whisper service, the kitchen consumer, 49 passing tests
 * — but only `attachVoiceSession` has a production call site. The proactive
 * kitchen loop runs in tests, not against live tickets. Writing "Chotu asks
 * your chef if the naan is ready" as an installed fact would be false.
 */

/** Who is in the story. `char` resolves in components/site/characters.jsx. */
export const CAST = [
  { id: 'captain', char: 'waiter', name: 'The captain', where: 'On the floor' },
  { id: 'ramesh', char: 'cook', name: 'Ramesh', where: 'At the tandoor' },
  { id: 'head', char: 'headchef', name: 'The head chef', where: 'On the pass' },
];

/**
 * One dinner ticket, from the floor to the kitchen and back.
 *
 * `audio` names a file in public/chotu — these are the real Bulbul-rendered
 * lines bundled in the Android app, not a re-recording. Only the six fixed
 * phrases have files: the lines carrying live content (dish names, tables,
 * minutes) are rendered by TTS at the moment they are spoken, so there is
 * nothing to ship and nothing here pretends otherwise.
 */
export const SCENE = [
  {
    t: '20:41',
    from: 'captain',
    to: 'chotu',
    say: 'Suno Chotu — table 4. Do butter naan, ek paneer tikka.',
    note: 'Hands full, order pad nowhere. The wake phrase is two words on purpose: “Chotu” alone is a real name in half the kitchens in India, and a bare wake word collided with it constantly.',
    state: 'live',
  },
  {
    t: '20:41',
    from: 'chotu',
    to: 'captain',
    say: 'Theek hai.',
    audio: 'ack_ok',
    note: 'Punched, KOT fired, exactly as if somebody had tapped it. Voice returns an action descriptor and the same handler a button uses applies it — the bill never depends on speech recognition being right.',
    state: 'live',
  },
  {
    t: '20:41',
    from: 'chotu',
    to: 'ramesh',
    say: 'Butter naan banao, table 4.',
    note: 'Here is the turn nothing else does. Chotu speaks first, into one person’s ear, chosen because Ramesh is on the tandoor station and his session says free.',
    state: 'built',
  },
  {
    t: '20:42',
    from: 'ramesh',
    to: 'chotu',
    say: 'Shuru kar diya.',
    note: 'No wake word. Chotu asked, so the next thing Ramesh says is the answer — a 90-second reply window in the kitchen, because a chef with his hands in a tandoor does not answer in eight.',
    state: 'built',
  },
  {
    t: '20:49',
    from: 'chotu',
    to: 'ramesh',
    say: 'Ready hai kya?',
    audio: 'ask_item_ready',
    note: 'Asked when the dish could plausibly be done, not when it was punched. Asking at punch time would only teach the kitchen to ignore him.',
    state: 'built',
  },
  {
    t: '20:50',
    from: 'ramesh',
    to: 'chotu',
    say: 'Ek jal gayi.',
    note: 'One burnt. Because the naan carries a recipe, this is meant to deduct the flour, the butter and the ghee — not write a note nobody reads. Nobody logs one burnt naan today, because logging it means walking to a screen.',
    state: 'design',
  },
  {
    t: '20:51',
    from: 'chotu',
    to: 'ramesh',
    say: '— silence —',
    note: 'The second naan goes unanswered. He re-asks on doubling gaps — 60 seconds, then 120, then 240 — so three reminders spread across the rest of the cook time instead of landing inside one minute.',
    state: 'built',
    silence: true,
  },
  {
    t: '20:56',
    from: 'chotu',
    to: 'head',
    say: 'Jawab nahi mila.',
    audio: 'escalate_no_answer',
    note: 'Four asks, no answer, so it goes to a human. The status stays explicitly unknown — he will not guess “ready”. The comment in the code reads: going quiet is the one outcome never allowed.',
    state: 'built',
  },
  {
    t: '20:57',
    from: 'captain',
    to: 'chotu',
    say: 'Chotu, table 4 kitna time?',
    note: 'The walk to the pass to ask this is one of the most repeated wasted trips in a service. Everything needed to answer it is already in the system.',
    state: 'built',
  },
  {
    t: '20:57',
    from: 'chotu',
    to: 'captain',
    say: 'Butter naan 4 minute mein.',
    note: 'And it rounds up. Promising early is worse than promising late, because the guest starts counting from whatever number the captain repeats to them.',
    state: 'built',
  },
  {
    t: '21:00',
    from: 'chotu',
    to: 'captain',
    say: 'Table 4 ka butter naan ready hai.',
    note: 'Back to the floor, in the ear, without the captain looking at anything. Routine lines wait while your own mic hears you talking — but this one interrupts, because a swallowed “table 4 ready” is worse than a late one.',
    state: 'built',
  },
];

/** The claims the page makes about how it behaves, each traceable to code. */
export const RULES = [
  {
    art: 'switch',
    title: 'One wake, one command',
    line: 'There used to be a 22-second listening window. A pilot at a real store caught a guest’s own speech being executed as orders — and a voiceprint cannot fix that, because a waiter talking to a guest is still the waiter’s voice. Every command is addressed individually now.',
  },
  {
    art: 'note',
    title: 'He can only change what he asked about',
    line: 'A chef saying “ho gaya” into the air does nothing. The reply has to match an open question, and it has to come from the person that question was put to.',
  },
  {
    art: 'stock',
    title: '“Ready nahi” can never mean ready',
    line: 'The grammar carries an explicit negation guard — nahi, nahin, nai, mat, not — so a denial can never be matched as a confirmation. “Punch” is only ever read as a whole utterance, because “paanch” is the number five.',
  },
  {
    art: 'rupee',
    title: 'Money is confirmed out loud',
    line: 'Settling asks twice. “Total ₹840. Cash, UPI ya card?” then “₹840 cash — settle kar doon? Haan ya na.” Negatives always beat affirmatives, so a muttered “nahi” can never be read as a yes.',
  },
  {
    art: 'people',
    title: 'It knows it is you, on your phone',
    line: 'Your voiceprint is a non-reversible embedding computed on the handset. Raw audio never leaves it. Writes need the wake word, your voice and a matching command; listening stays liberal, because the worst case there is an unneeded whisper.',
  },
  {
    art: 'ledger',
    title: 'Nothing bypasses the visible record',
    line: 'Every voice write lands on a screen where a human can see it and undo it. If voice is slow or down the buttons are still there — the worst case is that voice did not help, never that the POS is stuck.',
  },
];

/** Why this is engineering rather than a marketing adjective. */
export const HINGLISH = [
  'The command grammar is around forty intents with hundreds of hand-written phrase variants, matched whole-word, then folded phonetically so accent and transcription drift resolve without listing every spelling.',
  'It reads the number words — ek, do, teen, chaar, paanch — the portion words, aadha and poora, the fillers people actually open with, haan, bhai, boss, and the imperatives they close with, kar do, de do, laga do.',
  'And it will never strip a bare “do” as a verb, because “do” is also the number two. That one line is the difference between two naan and no naan.',
];

/** Where this actually is. The section that keeps the rest of the page honest. */
export const STATUS = [
  {
    state: 'live',
    title: 'Working today, and demo-able',
    items: [
      'The “Suno Chotu” wake word, running on-device — a 1.1 MB model, no cloud round trip to hear you',
      'Taking an order by voice at the counter: add, modify, cancel, apply an offer',
      'Settling and printing by voice, with the two-step spoken confirmation',
      'Hinglish speech recognition tuned for Indian kitchens rather than adapted from English',
    ],
  },
  {
    state: 'built',
    title: 'Built and tested, not yet switched on',
    items: [
      'The dialog spine — open questions, widening re-asks, escalation to a human',
      'Directed whisper: one person, one earpiece, priority and deferral',
      'The kitchen consumer that picks which chef to ask',
      'The Android app that carries it in an apron pocket, on eight of nine milestones and not yet run on real hardware',
    ],
  },
  {
    state: 'design',
    title: 'Designed, not built',
    items: [
      'Waste by voice — “ek jal gayi” deducting the burnt naan’s ingredients through its recipe',
      'Guest-assist: menu answers whispered to a captain standing at the table',
      'Station rostering and load-aware routing across a full brigade',
      'Inventory by voice — raising a purchase order and receiving goods',
    ],
  },
];

export const CHOTU_FAQS = [
  {
    q: 'Does everyone need a headset?',
    a: 'One single-ear boom-arm headset per person, on their own phone. Single ear is not a cost decision — the captain still has to hear the guest and the chef still has to hear the kitchen. Always-on listening keeps the Bluetooth link open, which is what these headsets rate as talk time, so a long shift usually means a spare on charge. The headset button is wired to the same code path as the wake word, so a store that wants push-to-talk instead has it without a new build.',
  },
  {
    q: 'Does it work in a loud kitchen?',
    a: 'That is the environment it is designed for, and it is also the thing we have not yet measured. The wake model is trained with narrowband augmentation because Bluetooth headsets often negotiate an 8 kHz link, and the detector runs conservatively so it would rather miss a wake than fire on a clatter. We would rather tell you that plainly than quote you an accuracy number from a lab.',
  },
  {
    q: 'What happens when the wifi drops?',
    a: 'Hearing you is on-device, so the wake word does not need the network. Open questions live on the server, so a dropped phone loses no state — when it reconnects, Chotu re-states the one question still pending rather than replaying everything you missed. A dead phone’s session goes away on its own and the question escalates rather than being silently swallowed.',
  },
  {
    q: 'Is it recording my restaurant all day?',
    a: 'No. The wake word runs on the device against a rolling one-second window and nothing leaves the phone until it fires. Guest audio is transcribed and discarded, never stored. Voiceprints are non-reversible embeddings computed on the handset — the audio they are made from never leaves it, staff enrol themselves, and they can delete their own.',
  },
  {
    q: 'What if a member of staff has not enrolled?',
    a: 'They still work — being logged in on their own phone is enough to be addressed. Enrolling adds the check that stops someone standing near the counter from issuing a command in your name, which matters more at a roadside counter than in a kitchen: a kitchen is loud, but every voice in it is on your payroll.',
  },
  {
    q: 'When can we actually use it?',
    a: 'The counter half demos today and is running at a pilot store. The kitchen half is written and tested and needs to be switched on against live orders, which is a rollout decision rather than a build one. Ask us on a call where it is this month — we will tell you what is running rather than what is planned.',
  },
];
