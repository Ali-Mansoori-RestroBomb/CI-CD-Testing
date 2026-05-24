This is the **RestroBomb marketing website** (Next.js 16, React 19, Tailwind 4). It is served at the main domain **restrobomb.com** and **www.restrobomb.com**.

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.js`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Build and deploy (restrobomb.com)

This app uses **static export** (`output: 'export'` in `next.config.mjs`). No Node server is needed in production.

- **Local build:** `npm run build` → outputs to `out/`.
- **Production:** Nginx serves the `out/` directory for `restrobomb.com` and `www.restrobomb.com`.

Full deployment steps (DNS, server setup, Nginx, SSL) are in the repo root: **[DEPLOYMENT-STEPS.md](../DEPLOYMENT-STEPS.md)**. The website is built in Step 6 and served by the config in Steps 8 and 11.

### Alternative: Vercel

You can also deploy this Next.js app to [Vercel](https://vercel.com); point your domain to Vercel and use their Next.js support. For the same server as the RestroBomb API and dashboard, use the static export + Nginx approach in DEPLOYMENT-STEPS.md.

## Cinematic scrollytelling architecture (`/` home page)

The home page is an 8-scene scrollytelling story (chaotic Friday night BEFORE RestroBomb → calm Friday night AFTER) with pinned-section choreography via Framer Motion.

- **Scenes config** — `app/(home)/_scenes/scene-config.js` (single source of truth)
- **Scene wrappers** — `app/(home)/_scenes/Scene{01..08}*.jsx`
- **Primitives** — `components/scrollytelling/{PinnedScene,SceneVideo,SceneStill,AmbientBackdrop,ParticleLayer,CopyReveal,ChapterMarker,SmashCutBreak,FinaleCTA}.jsx`

### Assets

- `public/images/scenes/scene-{01..08}-hero.webp` — 8 Higgsfield-generated stills (Seedream 4.5, 9:16)
- `public/videos/scenes/scene-{01,02,03,06,08}.{mp4,webm}` — 5 Higgsfield-generated videos (Seedance 1.5 Pro, 4s, 720p, 9:16), transcoded via ffmpeg:
  ```bash
  # H.264 MP4 (universal autoplay)
  ffmpeg -i raw.mp4 -c:v libx264 -crf 23 -preset slow -movflags +faststart -an scene-XX.mp4
  # AV1 WebM (modern browsers, ~40% smaller)
  ffmpeg -i raw.mp4 -c:v libsvtav1 -crf 35 -preset 6 -an scene-XX.webm
  ```
- `public/logo-{mark,wordmark}.svg` — current logo set (replaces removed `logo-{light,dark}.png`)

To regenerate any scene, see the design spec at `docs/superpowers/specs/2026-05-24-website-cinematic-scrollytelling-design.md` §7 (Higgsfield pipeline).

### Design tokens

The cinematic palette + motion easings live in the `@theme` block at the top of `app/globals.css`. Key utility classes:

- Surfaces: `bg-surface-base` (#050505), `bg-surface-raised` (#0d0d0d), `bg-surface-elevated` (#161616)
- Text: `text-text-primary` (#f5f5f5), `text-text-secondary` (#a3a3a3), `text-text-tertiary` (#6b6b6b)
- Brand: `bg-amber-500` / `text-amber-500` (#f59e0b) — primary CTA; `text-ember-500` (#d94a26) — Before-act accents
- Display font (cinematic copy + smash-cut + finale): `font-display` → Anton via `next/font/google`

### Accessibility

Each pinned scene includes a `sr-only <h2>` carrying the narrative copy (screen readers + JS-disabled crawlers see the full story). All `<video>` elements are `aria-hidden` (decorative). The whole scrollytelling layer respects `prefers-reduced-motion: reduce` — videos degrade to stills, particles hide, Ken Burns/parallax stop.

### Analytics

Plausible Analytics is wired in `app/layout.js` (cookieless, no consent banner needed). The finale form fires both `dataLayer.push({ event: 'demo_lead_submitted' })` (for any future GTM) and `window.plausible('demo_lead_submitted')` on successful submission.
