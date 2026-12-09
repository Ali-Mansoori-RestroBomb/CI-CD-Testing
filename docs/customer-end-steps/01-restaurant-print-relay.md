# Restaurant setup: cloud API + LAN thermal printer (print relay)

Use this when your RestroBomb API runs in the **cloud** but the **thermal printer is only on the restaurant Wi‑Fi**. A small program on a PC or mini PC on that network polls the cloud and sends jobs to the printer.

---

## Step 1 — Server (hosting / DevOps)

1. In the API’s environment, set:
   - `PRINT_MODE=relay`
2. Deploy or restart the API so this variable is active.
3. Confirm the API base URL you will use (example: `https://your-domain.com/api/v1`).

You do **not** need the cloud server to reach the printer’s IP. The relay machine will.

---

## Step 2 — Dashboard (owner or manager)

1. Log in to the **owner dashboard**.
2. Open **Settings** → **Receipt printer**.
3. Choose **LAN thermal (ESC/POS)** and enter the printer’s **IP** and **port** (usually `9100`) if you also print from the browser for other flows; for relay-only cloud mode, the important part is still “thermal / ESC/POS” style jobs from the product, which enqueue to the relay.
4. Scroll to **Print relay (cloud)**.
5. Click **Generate relay key**. Copy the `rbpr_…` secret **immediately** — it is shown **once**.
6. (Optional) Give the key a **label** (e.g. “Counter PC”) before generating so you can tell keys apart later.
7. If a device is lost or a key leaks, **Revoke** the old key in the same section and generate a new one.

---

## Step 3 — Relay computer (on restaurant LAN)

**Requirements:** Node.js 18+ (or 20+), same Wi‑Fi/LAN as the printer, outbound HTTPS to your API.

1. Copy the **`tools`** folder from the RestroBomb repo (at least `print-relay.js`), **or** copy only `tools/print-relay.js` into a folder of your choice.
2. Create **`.env`** in **`tools/`** (next to `print-relay.js`) **or** in the **directory you run Node from** (e.g. repo root if you use `node tools/print-relay.js`). The script loads both, in that order; see `tools/.env.example`. Minimum:

   Use the **same API host** as in the owner dashboard (check `VITE_API_BASE_URL`). On the stock nginx layout that is usually `https://app.yourdomain.com/api/v1`, not the customer/marketing subdomain.

   ```env
   API_URL=https://YOUR_APP_HOST/api/v1
   PRINT_RELAY_KEY=rbpr_paste_the_key_from_dashboard_here
   PRINTER_IP=192.168.x.x
   PRINTER_PORT=9100
   POLL_INTERVAL=3
   ```

3. Set **`PRINTER_IP`** to the thermal printer’s address on the local network (check the printer’s network settings or router DHCP list).
4. Open a terminal in that folder and run:

   ```bash
   node print-relay.js
   ```

5. Leave this process running (or install as a Windows service / systemd user unit / PM2 — your choice for production).

You should see log lines when jobs are printed. If you see repeated auth errors, check `API_URL`, `PRINT_RELAY_KEY`, and that the key was not revoked.

---

## Step 4 — Smoke test

1. From the dashboard, trigger a **test print** or print a receipt from **Orders** (whatever you normally use for LAN thermal).
2. With `PRINT_MODE=relay` on the server, the job should be **queued** and the relay should **pick it up** and send it to `PRINTER_IP`.

---

## Checklist (copy for each venue)

- [ ] `PRINT_MODE=relay` on production API  
- [ ] Relay key generated and stored only on the relay machine’s `.env`  
- [ ] `.env` has correct `API_URL`, `PRINT_RELAY_KEY`, `PRINTER_IP`  
- [ ] `node print-relay.js` runs 24/7 on venue LAN  
- [ ] Test print succeeded  

---

## Troubleshooting (short)

| Symptom | What to check |
|--------|----------------|
| `401` / invalid token | `PRINT_RELAY_KEY` typo, revoked key, or wrong `API_URL`. |
| `Unexpected token '<'` / HTML | `API_URL` points at the **customer** or **marketing** site instead of the Node API. Use the app/dashboard host + `/api/v1`. |
| No jobs | Server not on `relay` mode, or nothing triggering print. |
| Jobs fail at printer / “No response from printer…” | Relay PC must sit on the **same network** as the thermal printer (often Ethernet or venue Wi‑Fi — not a phone hotspot only on the PC). Confirm the printer’s IP (test print / router DHCP). From the relay machine run `nc -zv PRINTER_IP 9100` or `telnet PRINTER_IP 9100` — it must connect. Some printers use a different raw port; check the manual. |
