# Security overview (pre–cloud deployment)

This document summarizes vulnerability checks relevant to the recent React/cryptojacking news and general hardening before moving to production.

---

## 1. React2Shell / CVE-2025-55182 (React cryptojacking RCE) — **not applicable**

**What it is:** CVE-2025-55182 (“React2Shell”) is a critical RCE in **React Server Components (RSC)** — unsafe deserialization in the Flight protocol. It has been exploited for cryptojacking (e.g. XMRig) and other malware. It affects React **19.x** when using RSC (e.g. `react-server-dom-webpack`, Next.js App Router, etc.).

**This project:**

- Uses **React 18.3.1** (not 19.x).
- Uses **Vite** with **client-side only** rendering. There are **no React Server Components**.
- No Next.js, no RSC runtimes, no Flight protocol in use.

**Conclusion:** This codebase is **not affected** by React2Shell or the related React 19 RSC cryptojacking vector. No change required for this CVE.

---

## 2. Application code (XSS / script injection)

We do **not** use unsafe patterns that could allow script injection or cryptojacking via the app:

- **No `dangerouslySetInnerHTML`** in `client/src` or `customer-pwa/src`.
- **No `eval()`**, **no `innerHTML`**, **no `document.write`** in app source.
- React’s built-in escaping is used for rendered content.

**Recommendation:** Keep it that way. If you ever need to render HTML, sanitize it (e.g. DOMPurify) and use `dangerouslySetInnerHTML` only for that sanitized output.

---

## 3. Dependency audit (`npm audit`)

### Client & customer-pwa (Vite / esbuild)

- **Advisory:** esbuild dev server (GHSA-67mh-4wv8-2f99) — “any website can send requests to the development server and read the response.”
- **Impact:** **Development only.** In production you serve **static built files** (`npm run build` → `dist/`). The Vite dev server is not used in production, so this does not affect your cloud deployment.
- **Action:** Optional: upgrade Vite when a non‑breaking fix is available. Do not run `npm run dev` in production.

### Server (fast-xml-parser / AWS SDK)

- **Advisory:** fast-xml-parser DoS via entity expansion in DOCTYPE (GHSA-jmr7-xgp7-cmfj). Brought in by **@aws-sdk/client-s3** (and related AWS packages).
- **Impact:** **High** severity in audit; in practice this is **XML parsing DoS** (e.g. malicious XML in S3 responses). Risk is lower if you control the S3 bucket and don’t parse untrusted XML.
- **Action:**  
  - Run `npm audit` and `npm audit fix` (without `--force`) periodically.  
  - Before deploy, run `npm audit` and `npm audit fix` in the server; if high/critical remain, consider `npm audit fix --force` only after testing (see npm docs for the breaking change).  
  - A full fix currently requires `npm audit fix --force` (downgrades AWS SDK, possible breaking changes). Only do that after testing.  
  - Prefer upgrading when AWS SDK ships a patched fast-xml-parser; check [GHSA-jmr7-xgp7-cmfj](https://github.com/advisories/GHSA-jmr7-xgp7-cmfj) and AWS SDK release notes.

---

## 4. Server-side security (already in place)

- **Helmet** is used (`server/src/app.js`) — sets security headers (e.g. X-Frame-Options, X-Content-Type-Options, CSP for default-src, etc.).
- **CORS** is restricted to `CLIENT_URL` (and optional PWA origin).
- **Rate limiting** (express-rate-limit) is applied.
- **JWT** for auth; ensure `JWT_SECRET` is strong and not committed.

---

## 5. Pre–cloud deployment checklist

| Check | Action |
|-------|--------|
| React2Shell / cryptojacking | Confirmed not applicable (React 18, no RSC). |
| XSS / unsafe HTML | No `dangerouslySetInnerHTML` or eval in app code. |
| Client/customer-pwa audit | Vite/esbuild issue is dev-only; production uses static build. |
| Server audit | Run `npm audit` and `npm audit fix`; track fast-xml-parser/AWS SDK for fixes. |
| Secrets | No `.env` in git; use strong `JWT_SECRET` and `SUPERADMIN_PASSWORD` in production. |
| HTTPS | Use TLS in production (e.g. Let’s Encrypt); set `CLIENT_URL`/`LOGIN_URL` to `https://`. |
| Headers | Helmet enabled; optionally add stricter CSP or HSTS in Nginx. |

---

## 6. Optional: stricter CSP for the frontend

The API already sends a CSP via Helmet. If you serve the dashboard and PWA through Nginx, you can add or tighten CSP (and other headers) there; see your Nginx config in `DEPLOYMENT.md`. For example, restrict `script-src` to your origin and (if needed) trusted CDNs (e.g. fonts), and avoid `'unsafe-inline'` where possible.

---

**Summary:** You are **not** affected by the recent React Server Components cryptojacking/RCE (React2Shell). The only notable audit findings are a **dev-only** Vite/esbuild issue and a **server-side** XML DoS in the AWS SDK dependency; both are documented above with concrete actions. Safe to proceed to cloud deployment after applying the checklist and keeping dependencies updated.
