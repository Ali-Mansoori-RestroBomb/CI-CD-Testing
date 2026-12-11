# Service Model — Design Spec

**Date:** 2026-07-12
**Status:** Draft (design agreed in conversation; two decisions defaulted below, owner may override)

## Problem

A store's operating style (seated table service vs. self-order token pickup) today is
only *implied* by which surfaces happen to be enabled (`kiosk.enabled`, `fastPos`,
tables, delivery). There is no single switch that says "this is a self-order,
sit-anywhere, token-based store," so the dashboard still leads with a Table-Map that a
food-court/QSR store never uses, and onboarding a kiosk-only store means toggling several
features by hand and hoping they line up.

We want one coordinating setting — the **service model** — that flips a coherent set of
behaviors at once, while the detailed per-feature configs stay where they are.

## The setting

Add to `Restaurant.settings`:

```
serviceModel: {
  mode: 'table_service' | 'counter_token' | 'hybrid',   // the switch (default derived from segment)
  seating: 'assigned' | 'free',        // seat-you vs sit-anywhere        (default per mode)
  callBy:  'table' | 'token',          // how food reaches the guest      (default per mode)
  dineInLabel: 'Dine-in' | 'Eat-in',   // wording on kiosk/PWA            (default per mode)
  defaultDashboard: 'tablemap' | 'tokens' | 'orders',   //               (default per mode)
}
```

`mode` is the real switch. The other four are its defaults and remain individually
editable, so a store can deviate (e.g. a `counter_token` store that still wants the word
"Dine-in").

## What each mode does

| Behavior | `table_service` | `counter_token` | `hybrid` |
|---|---|---|---|
| Tables / floor map | On (QR per table) | **Off** | On |
| Primary intake | QR-scan PWA | **Kiosk + Fast POS** | All |
| Order tagging | `dine_in`, bound to a seat | **`counter` + `tokenNumber`** | mixed |
| Seating | assigned table | **sit anywhere** | either |
| Fulfillment / handoff | served to the table | **token called on board** | both |
| Dashboard home | Table-Map | **Token board + KDS** | Orders |
| Pickup screen (TV) | not needed | **TokenDisplay fullscreen** | optional |
| Payment | pay at table / counter | **counter or self-pay QR** | per-order |
| Customer identity | table session | **name/phone for the token** | mixed |
| Reports channel | dine-in | **counter** | split |

`counter_token` is the "self-order kiosk, sit anywhere, fully token" store: no table map,
kiosk (± Fast POS) as intake, every order is `counter` + `tokenNumber`, dashboard leads
with the token queue, a TV runs the "now serving" board.

## Orchestrates, does not absorb

The service model only decides *which* configs are relevant; the detail stays in each
feature's own panel:

- `settings.kiosk` — kiosk config (payment mode, order types, branding, exit PIN).
- `settings.fastPos` / `settings.fastPosFlow` — staff till config.
- `TokenDisplay` — the "now serving" board (already exists; fullscreen + chime).
- Payment gateway config — unchanged.

Nothing about the order pipeline changes: kiosk orders already flow as `counter` +
`tokenNumber` through KDS → `order:ready` → TokenDisplay. The service model changes
**presentation and defaults**, not the order model.

## Defaults by segment (onboarding)

- `cafe`, `restro`, `bar_restro`, `restro_hotel`, `bar_restro_hotel` → `table_service`
  (→ `hybrid` if kiosk is enabled at onboarding)
- `qsr`, `cloud_kitchen` → `counter_token`
- `other` / null → `table_service`

Per-mode field defaults:

| Field | table_service | counter_token | hybrid |
|---|---|---|---|
| seating | assigned | free | assigned |
| callBy | table | token | table |
| dineInLabel | Dine-in | Eat-in | Dine-in |
| defaultDashboard | tablemap | tokens | orders |

## Decisions (defaulted — override if you disagree)

1. **Who sets `mode`?** → **Superadmin sets it at onboarding; owner may tweak the four
   sub-fields.** Rationale: `mode` reshapes the whole dashboard and is a
   plan/segment-level decision, not a daily toggle. (Alternative: fully owner-editable.)
2. **`hybrid` dashboard?** → **Staff switches** between Table-Map and Token board via a
   segmented control on the dashboard header (not both side-by-side, which is noisy on
   smaller screens). Remembered per device.

## Implementation scope

1. **Backend:** add `settings.serviceModel` to `Restaurant` model with the shape above;
   a migration/backfill that derives `mode` from `segment` (+ `kiosk.enabled`) for existing
   stores; expose in the settings GET/PATCH and in the public kiosk-config where the
   label/callBy affect the customer UI.
2. **Dashboard bifurcation:** when `mode === 'counter_token'`, hide Table-Map from nav and
   set the token board (KDS + `TokenDisplay`) as the home route; `hybrid` shows the
   segmented switch; `table_service` unchanged.
3. **Kiosk/PWA labels:** use `serviceModel.dineInLabel` for the "Dine-in" order-type tile.
4. **Superadmin:** a `mode` selector on the restaurant setup screen; owner Settings exposes
   the four sub-fields (gated so `mode` itself is superadmin-only per decision 1).

## Non-goals

- No change to the order pipeline, KDS, receipts, or reports beyond channel labeling.
- No new payment logic (self-pay QR remains as-is).
- Tip persistence (separate backlog item — `Order.tip`).
