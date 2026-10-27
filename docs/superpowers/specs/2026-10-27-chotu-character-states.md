# Chotu — the character, six states (B6.1, #212)

**Component:** `client/src/components/chotu/Chotu.jsx`
**Tests:** `client/src/components/chotu/__tests__/Chotu.test.jsx` (46, snapshot per state)
**Contract:** C7 — there is ONE Chotu. Every surface renders this component; nothing draws its
own face, and nothing anywhere uses an emoji for him.

## Why a component and not an image

Chotu is the product's face: the pill on the dashboard, the follower on the notebook page, the
strip, the Android WebView. A PNG or an emoji would mean six slightly different Chotus and a
network fetch on a counter tablet with a bad connection. This is inline `<svg>` — no `<img>`,
no icon font, no request. The whole file is ~190 lines and renders in one pass.

## The six states

| State | What it means | How you can tell, standing still |
|---|---|---|
| `idle` | Nothing to say, still here | Open eyes, small smile |
| `alert` | "Boss, dekho" — something needs you | Wide eyes, **arched** brows, round open mouth, a ring around the head |
| `happy` | A good thing landed | Squeezed-shut grin arcs, filled smile, cheeks |
| `think` | Working something out | Eyes up and left, one raised brow, flat mouth, a trail of three dots |
| `listen` | Mic is open, he is hearing you | Open eyes, small open mouth, three arcs beside the head |
| `sleep` | Shift over / out of hours | Closed eye arcs curving down, tiny mouth |

**The brows on `alert` arch upward on purpose.** Brows angled down at the inner end read as a
scowl, and Chotu is never cross with the person using the app — he is surprised, not annoyed.
The first draft got this wrong and it was only visible once the faces were rendered and looked
at; the snapshot tests were perfectly green while the face was angry.

## Reduced motion is a correctness rule, not a nicety

Each state carries its meaning in the **resting pose**. When `prefers-reduced-motion: reduce` is
set, every animation is dropped — no `animation` style, no `@keyframes` block at all — and what
is left must still be six distinguishable faces. That is why `think` keeps its dots and `listen`
keeps its arcs: without them the two states are the same drawing. A test pins exactly this
(`still tells the six states apart with every animation stripped`).

The query is asked through `window.matchMedia` and re-asked on change, so a reader who flips the
system setting while the dashboard is open sees it take effect. A browser with no `matchMedia`
at all (an old WebView) gets the animated face rather than a crash.

## Props

| Prop | Default | Notes |
|---|---|---|
| `state` | `'idle'` | Anything outside `CHOTU_STATES` falls back to `idle` rather than throwing |
| `size` | `48` | Pixels, square; the canvas is `viewBox="0 0 64 64"` |
| `label` | per-state Hinglish | `aria-label`; the surface may override it with something more specific |
| `decorative` | `false` | `true` → `aria-hidden`, no role, no label — for when the surface already says it |
| `idPrefix` | `useId()` | Only for tests/snapshots; makes the gradient id deterministic |
| `className`, `style` | — | Passed to the `<svg>` |

## Looking at it

The snapshots prove the drawing does not change by accident. They prove nothing about whether it
looks like a face — that needs eyes. To re-render the sheet of all six states at 120px and at
pill size:

```bash
cd client
npx esbuild --bundle --platform=node --format=cjs --loader:.jsx=jsx --jsx=automatic \
  scripts/chotu-preview.jsx --outfile=/tmp/chotu-preview.cjs
node /tmp/chotu-preview.cjs /tmp/chotu.html
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --window-size=1000,620 --screenshot=/tmp/chotu.png file:///tmp/chotu.html
```

(`format=cjs` matters — `react-dom/server` pulls in `stream` and an ESM bundle of it dies on the
dynamic require.)

## Not in this slice

The swap of `SlingBubble.jsx`'s emoji orb for this component is **not done here.** It waits on
**#200 (B1.2), built in #233** — `Restaurant.flags.chotuNotes`, the `chotuFull` plan feature and
`services/chotu/tier.js`. A grep of the merged tree finds none of them, because that stack is
still open behind #232; the swap has nothing to ask yet.

**Gate it on the tier, not on the pair.** `chotuFull` is light-vs-full, not a second gate: light
Chotu runs on every plan, and `flags.chotuNotes` alone is the switch. So the face appears when
`tier !== 'off'` and the orb stays when it is `off`. Requiring both would leave every Starter
store faceless, which is the opposite of the intent.
