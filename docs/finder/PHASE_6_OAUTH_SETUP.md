# Phase 6 — Google + Apple OAuth Setup

Operator runbook for enabling social login in finder-pwa.
Auth is handled entirely by Supabase Auth — no Google/Apple SDKs ship in the browser.

---

## Step 1 — Google Cloud Console

1. Open [Google Cloud Console](https://console.cloud.google.com/) → APIs & Services → Credentials.
2. Create Credentials → OAuth 2.0 Client ID → Application type: **Web application**.
3. Under **Authorised redirect URIs**, add:
   ```
   https://<your-project-ref>.supabase.co/auth/v1/callback
   ```
   Replace `<your-project-ref>` with the short ID in your Supabase project URL (e.g. `bjqlkbpiiiqfjypgagem`).
4. Note the **Client ID** and **Client secret**.

---

## Step 2 — Apple Developer

1. Open [developer.apple.com](https://developer.apple.com/) → Certificates, Identifiers & Profiles.
2. Create a **Services ID** (Identifiers → + → Services IDs). Enable "Sign In with Apple". Add the same Supabase callback URL as a **Return URL**:
   ```
   https://<your-project-ref>.supabase.co/auth/v1/callback
   ```
3. Create a **Sign In with Apple key** (Keys → +). Download the `.p8` file once — it cannot be re-downloaded.
4. Note your **Services ID** (format `com.example.finder`), **Team ID**, **Key ID**, and the `.p8` key content.

---

## Step 3 — Supabase Dashboard — Providers

1. Open your Supabase project → **Authentication** → **Providers**.
2. **Google:** toggle on, paste the Client ID and Client secret from Step 1.
3. **Apple:** toggle on, paste the Services ID, Team ID, Key ID, and the `.p8` key content from Step 2.
4. Save both.

---

## Step 4 — Supabase Dashboard — URL Configuration

1. Go to **Authentication** → **URL Configuration**.
2. Set **Site URL**:
   - Dev: `http://localhost:5180`
   - Prod: `https://your-finder-domain.com`
3. Under **Redirect URLs**, add:
   ```
   http://localhost:5180/auth/callback
   https://your-finder-domain.com/auth/callback
   ```

---

## Step 5 — Set env vars in finder-pwa

Copy `finder-pwa/.env.example` to `finder-pwa/.env` and fill in:

```
VITE_SUPABASE_URL=https://bjqlkbpiiiqfjypgagem.supabase.co
VITE_SUPABASE_ANON_KEY=<anon key from Supabase → Settings → API>
```

**Never paste the `service_role` key here.** That key lives only in `sling-agentic-module/.env`.

---

## Step 6 — Smoke test

```bash
cd finder-pwa && npm run dev
```

1. Open `http://localhost:5180` in a browser.
2. Run a search query, pick a restaurant, tap "i went here · tag it →", choose a vibe tag.
3. After the celebration card appears (≈1.2s), the login modal should slide up.
4. Click **continue with google** → Google OAuth redirect → lands back on `/auth/callback` → redirected to `/`.
5. Open browser DevTools → Application → Local Storage → confirm a Supabase session is present.
6. In the app, `useFinderAuth().user` should now be populated (verify in React DevTools or add a `console.log` temporarily).

---

## Notes

- "maybe later" sets `finder.loginDismissedAt` in localStorage — the prompt will not re-appear for 30 days.
- If `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are not set, the modal renders a "login coming soon" pill instead of the OAuth buttons. Dev without creds stays usable.
- The `service_role` key must never reach the browser. All Supabase server-side writes (RLS bypass) happen in `sling-agentic-module` only.
