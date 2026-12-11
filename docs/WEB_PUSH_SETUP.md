# Web Push Notifications – Setup Checklist

Push is already wired in the app: the customer PWA subscribes after placing an order, and the server sends a push when the order becomes **Ready** or **Out for delivery**. To make it work end-to-end, complete these steps.

---

## 1. Generate VAPID keys

From the **server** directory:

```bash
cd server
npx web-push generate-vapid-keys
```

You get two keys (e.g. `BEl62iU...` and `UU0...`). Use them in the next steps.

---

## 2. Server environment

In **`server/.env`** set:

```env
VAPID_PUBLIC_KEY=<paste the first key (public)>
VAPID_PRIVATE_KEY=<paste the second key (private)>
```

Restart the server so it picks up the new env. The server uses these in `push.service.js` to send notifications.

---

## 3. Customer PWA environment

In **`customer-pwa/.env`** (and for production **`customer-pwa/.env.production`**) set:

```env
VITE_VAPID_PUBLIC_KEY=<same value as VAPID_PUBLIC_KEY from step 2>
```

Use the **exact same public key** as on the server. Rebuild the PWA after changing env:

```bash
cd customer-pwa
npm run build
```

---

## 4. Restaurant plan

Push is only enabled for **Growth** (and above) plans. In `server/src/config/plans.js`, the `push` feature is `true` for Growth and above and `false` for Starter. Ensure the restaurant’s plan has `push: true` (e.g. set plan in DB or via your billing/plan logic).

---

## 5. HTTPS and service worker

- Web Push requires a **secure context**: **HTTPS** or **localhost**.
- The PWA registers the service worker only in **production** (`import.meta.env.PROD`). So:
  - **Production:** Deploy the PWA over HTTPS; push will work once the user grants permission.
  - **Local testing:** Use a **production build** served over HTTPS (e.g. build the PWA and serve the `dist` folder with a local HTTPS server), or the browser will not register the worker and no permission/subscription will happen.

---

## 6. Flow check

1. **Customer** scans QR, lands on menu, places an order (or water order).
2. After order creation, the app calls **`tryRegisterPushForOrder(orderId)`**:
   - If `VITE_VAPID_PUBLIC_KEY` is set and the app is in a secure context with the SW registered, the browser may show the **notification permission** prompt.
3. If the user allows, the PWA subscribes and sends the subscription to **`POST /api/v1/public/orders/:orderId/push-subscription`**.
4. When staff marks the order **Ready** (or **Out for delivery** for delivery orders), the server calls **`sendPushForOrder(orderId, title, body)`** and the user gets a push (e.g. “Order ready”, “Your order is on the way.”).

---

## Troubleshooting

| Symptom | Check |
|--------|--------|
| No permission prompt | PWA must be served over HTTPS (or localhost) and built for production so `/sw.js` is registered. Confirm `VITE_VAPID_PUBLIC_KEY` is set and present in the built app. |
| 503 “Push notifications not configured” | Server env: `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` must both be set and server restarted. |
| 403 on save subscription | Restaurant plan must have the `push` feature (Growth or above). |
| Subscription saved but no push when order ready | Server logs: `sendPushForOrder` may log errors (e.g. invalid/expired subscription). Check that the order ID used when saving the subscription is the same as the one whose status is updated to Ready. |

---

## Summary

1. Generate VAPID keys with `npx web-push generate-vapid-keys` in `server`.
2. Set **server** `.env`: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`.
3. Set **customer-pwa** `.env` (and `.env.production`): `VITE_VAPID_PUBLIC_KEY` = same as `VAPID_PUBLIC_KEY`.
4. Ensure restaurant is on a plan with **push** enabled (Growth+).
5. Serve PWA over **HTTPS** and use a **production build** so the service worker is registered and push can work.
