# Dyno Aggregator — Rollout Checklist

## Pre-deploy
- [ ] Add `DYNO_WEBHOOK_SECRET` to production env (shared with Dyno)
- [ ] Add `DYNO_BASE_URL` (default `https://api.dyno-apis.com`)
- [ ] Confirm `ENCRYPTION_KEY` is set and >= 32 chars
- [ ] Verify `client/public/sounds/aggregator-ring.mp3` is a real audio file (not placeholder)
- [ ] Run `server/src/scripts/` migration if any existing orders need backfill (none expected — feature is off)
- [ ] Verify node:test suite passes: `cd server && npm test`

## Dark launch
- [ ] Deploy both server + client
- [ ] `aggregatorSync: false` on every restaurant by default — feature is invisible to owners

## Pilot
- [ ] Pick one Dyno-connected cafe/QSR
- [ ] From superadmin: save `accessToken`, enable `aggregatorSync` feature
- [ ] Owner: visit `/settings/integrations/dyno`, enter `swiggyResId` / `zomatoResId`, click Test on each
- [ ] Owner: run mapping wizard from Menu page for each vendor
- [ ] Have Dyno software push a real order; verify ring modal + accept flow works
- [ ] Monitor superadmin `/superadmin/aggregator/health` for 24h

## Expand
- [ ] 5 more restaurants after 7 days of pilot
- [ ] Investigate any unmapped_item or parse_failed alerts that appear
- [ ] Consider flipping `autoAccept` default after gathering ring-UX feedback

## Known limitations
- Single-process only (notification ring) — do not run `npm run dev:cluster` in production until Redis lease is built
- Audio unlock requires user gesture per browser tab — owners may need one-time click
