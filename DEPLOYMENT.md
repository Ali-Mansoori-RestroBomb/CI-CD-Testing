# Deploying RestroBomb to Ubuntu with Nginx

**For a simple, linear guide:** use **[DEPLOYMENT-STEPS.md](DEPLOYMENT-STEPS.md)** — one step after another with copy-paste commands.

This document (DEPLOYMENT.md) is the full reference with all options, troubleshooting, and details.

### Before you start

Run `npm audit` in `server`, `client`, and `customer-pwa`; run `npm audit fix` (without `--force`) where applicable. For remaining issues (e.g. server AWS SDK / fast-xml-parser), see [SECURITY.md](SECURITY.md).

---

## 1. Prerequisites on the server

- **Ubuntu** 22.04 or 24.04 (minimal or with SSH).
- **Node.js 20+** (LTS).
- **MongoDB** 6+ (or a hosted MongoDB URI).
- **Nginx**.
- **PM2** (to run the Node API).
- A **domain** pointing to the server (e.g. `app.restrobomb.com`, `order.restrobomb.com`).

### Install Node.js 20 and npm

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v   # v20.x
```

### Install MongoDB (or use Atlas)

```bash
# Optional: local MongoDB
sudo apt-get install -y mongodb
# Or use MongoDB Atlas and set MONGODB_URI in .env
```

### Install Nginx and PM2

```bash
sudo apt-get update
sudo apt-get install -y nginx
sudo npm install -g pm2
```

---

## 2. Upload the project

From your machine, upload the repo (excluding `node_modules` and `.env` files if you prefer to create `.env` on the server).

**Option A – Git (recommended)**

On the server:

```bash
sudo mkdir -p /var/www
sudo chown "$USER:$USER" /var/www
cd /var/www
git clone <your-repo-url> restrobomb
cd restrobomb
```

**Option B – rsync from your laptop**

```bash
rsync -avz --exclude 'node_modules' --exclude '.git' --exclude 'e2e/node_modules' \
  ./restrobomb/ user@YOUR_SERVER_IP:/var/www/restrobomb/
```

Then SSH in and `cd /var/www/restrobomb`.

---

## 3. Environment variables

### 3.1 API server (`server/.env`)

Create `/var/www/restrobomb/server/.env` (copy from `server/.env.example` and set production values):

```env
NODE_ENV=production
PORT=8000
MONGODB_URI=mongodb://localhost:27017/tableos
# Or: MONGODB_URI=mongodb+srv://user:pass@cluster.mongodb.net/tableos

JWT_SECRET=your-strong-secret-min-32-chars
JWT_EXPIRES_IN=7d

# Must match the URL users use to open the dashboard (no trailing slash)
CLIENT_URL=https://app.restrobomb.com
# Used in emails for login links
LOGIN_URL=https://app.restrobomb.com

SUPERADMIN_USERNAME=tableos_admin
SUPERADMIN_PASSWORD=change-me-in-production

# Optional: SMTP for emails
SMTP_HOST=smtp.restrobomb.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@restrobomb.com

# Optional: DO Spaces, Web Push, Twilio (see server/.env.example)

# Marketing website (restrobomb.com) — for lead form CORS. Comma-separate if you use both www and non-www.
WEBSITE_URL=https://restrobomb.com,https://www.restrobomb.com
```

Use your real domain for `CLIENT_URL` and `LOGIN_URL`. Add `WEBSITE_URL` if your marketing site (restrobomb.com) is on a different domain than the dashboard — required for the lead form to submit. For per-restaurant PWA subdomains (`restaurantname.restrobomb.com`), set `PWA_DOMAIN=restrobomb.com` and see [§7](#7-per-restaurant-pwa-subdomains-restaurantnamerestrobombcom).

### 3.2 Dashboard client (build-time)

Create `client/.env.production` (or set env when running `npm run build`):

```env
VITE_API_BASE_URL=https://app.restrobomb.com/api/v1
VITE_SOCKET_URL=https://app.restrobomb.com
```

Replace `app.restrobomb.com` with your actual dashboard domain.

### 3.3 Customer PWA (build-time)

Create `customer-pwa/.env.production`:

```env
VITE_API_BASE_URL=https://app.restrobomb.com/api/v1
```

If the PWA is served at a different domain (e.g. `https://order.restrobomb.com`), use that for the PWA’s API base so requests go to the same API origin or your proxy.

### 3.4 Marketing website (build-time)

Create `website/.env.production` (or set in Vercel/hosting env):

```env
NEXT_PUBLIC_API_URL=https://app.restrobomb.com/api/v1
```

Required for the lead form to work in production. Without it, the form may post to localhost and fail. The server must also have `WEBSITE_URL` in CORS (see §3.1).

---

## 4. Build the frontends

On the server, from the project root:

```bash
cd /var/www/restrobomb/client
npm ci
npm run build
# Output: client/dist/

cd /var/www/restrobomb/customer-pwa
npm ci
npm run build
# Output: customer-pwa/dist/
```

---

## 5. Run the API with PM2

```bash
cd /var/www/restrobomb/server
npm ci --omit=dev
pm2 start server.js --name restrobomb-api
pm2 save
pm2 startup
```

The API will listen on `PORT` (e.g. 8000). Ensure the server firewall allows localhost only for this port; Nginx will proxy public traffic.

Optional: seed superadmin (if you use the seed script):

```bash
cd /var/www/restrobomb/server
node src/scripts/seedAdmin.js
```

---

## 6. Nginx configuration

We’ll serve:

- **Dashboard (client)** at `https://app.restrobomb.com/`
- **Customer PWA** at `https://<restaurant-slug>.restrobomb.com` (e.g. `joes-pizza.restrobomb.com`) — each restaurant has its own subdomain; see [§7](#7-per-restaurant-pwa-subdomains-restaurantnamerestrobombcom). We do **not** use `app.restrobomb.com/order/` in this setup.
- **API** at `https://app.restrobomb.com/api/v1`
- **Socket.IO** at `https://app.restrobomb.com/socket.io`

Create a site config (e.g. `/etc/nginx/sites-available/restrobomb`):

```nginx
# Upstream for the Node API (Socket.IO + HTTP)
upstream restrobomb_api {
    server 127.0.0.1:8000;
    keepalive 64;
}

# Redirect HTTP -> HTTPS (uncomment after SSL is set up)
# server {
#     listen 80;
#     server_name app.restrobomb.com order.restrobomb.com;
#     return 301 https://$host$request_uri;
# }

server {
    listen 80;
    # listen 443 ssl http2;   # Uncomment when using SSL
    # ssl_certificate /etc/letsencrypt/live/app.restrobomb.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/app.restrobomb.com/privkey.pem;
    server_name app.restrobomb.com;

    root /var/www/restrobomb/client/dist;
    index index.html;

    # Dashboard SPA: all non-file requests -> index.html
    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }

    # (Optional: only if you also serve PWA at app.restrobomb.com/order/. With per-restaurant subdomains we do not use this.)
    # location /order/ {
    #     alias /var/www/restrobomb/customer-pwa/dist/;
    #     try_files $uri $uri/ /order/index.html;
    #     add_header Cache-Control "no-cache";
    # }

    # API
    location /api/ {
        proxy_pass http://restrobomb_api;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Socket.IO
    location /socket.io/ {
        proxy_pass http://restrobomb_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Optional: serve uploads by Nginx (if you expose them)
    # location /uploads/ {
    #     alias /var/www/restrobomb/server/uploads/;
    # }
}
```

If you use a **single shared PWA domain** (e.g. `order.restrobomb.com`) instead of per-restaurant subdomains, add a second server block:

```nginx
server {
    listen 80;
    server_name order.restrobomb.com;

    root /var/www/restrobomb/customer-pwa/dist;
    index index.html;
    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }
}
```

Enable the site and reload Nginx:

```bash
sudo ln -sf /etc/nginx/sites-available/restrobomb /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

### Final Nginx config (HTTPS + dashboard + API + Socket.IO + per-restaurant PWA)

PWA is served only at **restaurantname.restrobomb.com** (wildcard). **app.restrobomb.com** serves only the dashboard, API, and Socket.IO — no `/order/` path.

Use this config once you have **both** certificates:

- **app.restrobomb.com** (e.g. `sudo certbot --nginx -d app.restrobomb.com`)
- **\*.restrobomb.com** (wildcard via DNS challenge; cert in `/etc/letsencrypt/live/restrobomb.com/`)

Path: `/etc/nginx/sites-available/restrobomb`. Then: `sudo nginx -t && sudo systemctl reload nginx`.

```nginx
# Upstream for the Node API (Socket.IO + HTTP)
upstream restrobomb_api {
    server 127.0.0.1:8000;
    keepalive 64;
}

# ----- app.restrobomb.com: dashboard + API + Socket.IO (no /order/) -----
# Redirect HTTP -> HTTPS
server {
    listen 80;
    server_name app.restrobomb.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name app.restrobomb.com;

    ssl_certificate /etc/letsencrypt/live/app.restrobomb.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/app.restrobomb.com/privkey.pem;

    root /var/www/restrobomb/client/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }

    location /api/ {
        proxy_pass http://restrobomb_api;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /socket.io/ {
        proxy_pass http://restrobomb_api;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}

# ----- *.restrobomb.com (except app): per-restaurant PWA -----
# Regex excludes "app" so app.restrobomb.com is only matched by the dashboard blocks above.
# Nginx gives wildcard higher priority than exact name, so *.restrobomb.com would otherwise catch app.
server {
    listen 80;
    server_name ~^(?!app\.)[a-z0-9][a-z0-9-]*\.restrobomb\.com$;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ~^(?!app\.)[a-z0-9][a-z0-9-]*\.restrobomb\.com$;

    ssl_certificate /etc/letsencrypt/live/restrobomb.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/restrobomb.com/privkey.pem;

    root /var/www/restrobomb/customer-pwa/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
}
```

**Note:** You need two certs. Dashboard: `sudo certbot --nginx -d app.restrobomb.com`. Wildcard: `sudo certbot certonly --manual -d "*.restrobomb.com" -d restrobomb.com --preferred-challenges dns` (then add TXT in GoDaddy and press Enter). Do **not** put `app.restrobomb.com` in the wildcard cert request; keep dashboard and wildcard separate.

### Optional: Security headers for dashboard and PWA

You can add security headers for the static frontends inside the main `server { ... }` block (for the HTTPS server block only, after SSL is enabled). Add to the block that has `listen 443 ssl http2`:

**Strict-Transport-Security** (enforces HTTPS for 1 year):

```nginx
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
```

**Content-Security-Policy** (optional; tune if you add more CDNs or inline scripts):

```nginx
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' https: 'unsafe-inline'; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' wss: https:; frame-ancestors 'self'; base-uri 'self';" always;
```

This example matches the current client (Inter from Google Fonts, Vite bundles, WebSocket). If you add more CDNs or inline scripts, adjust the directives accordingly.

---

## 7. Per-restaurant PWA subdomains (restaurantname.restrobomb.com)

Each restaurant can have its own PWA URL for branding and QR codes: **`<slug>.restrobomb.com`** (e.g. `joes-pizza.restrobomb.com`, `downtown-cafe.restrobomb.com`). The same customer PWA app is served for all; the path still uses `/r/:restaurantId/t/:tableToken`. QR codes then look like: `https://joes-pizza.restrobomb.com/r/<restaurantId>/t/<tableToken>`.

### 7.1 GoDaddy: DNS for wildcard subdomain

1. Log in at [GoDaddy](https://www.godaddy.com) → **My Products** → select domain **restrobomb.com** → **DNS** (or **Manage DNS**).
2. Add a **wildcard** record so *any* subdomain points to your server:
   - **Type:** `A`
   - **Name:** `*` (asterisk; some panels show it as “*.restrobomb.com” or “*.restrobomb”)
   - **Value:** your server’s **public IP**
   - **TTL:** 600 (or default)
   - **Save.**

   **Alternatively**, if you already have an A record for `app.restrobomb.com` and want the wildcard to follow it:
   - **Type:** `CNAME`
   - **Name:** `*`
   - **Value:** `app.restrobomb.com` (or the hostname that points to your server)
   - **Save.**

3. Optional: ensure `app.restrobomb.com` has an **A** record to the same IP (for the dashboard).
4. Wait for DNS to propagate (minutes to a few hours). Test: `ping joes-pizza.restrobomb.com` (should resolve to your server IP).

**Note:** With a wildcard, you do *not* need to add a DNS record per restaurant; any subdomain (e.g. `joes-pizza.restrobomb.com`) will resolve. Restaurant slugs are just used in the URL; the app does not need to “create” the subdomain in GoDaddy.

### 7.2 Nginx: wildcard server block for *.restrobomb.com

Add a **separate** server block that serves the customer PWA for *any* subdomain of `restrobomb.com`. Do **not** put `app.restrobomb.com` in this block (dashboard stays on the main block above).

Create or edit the same site file (e.g. `/etc/nginx/sites-available/restrobomb`) and add:

```nginx
# Per-restaurant PWA: subdomains of restrobomb.com EXCEPT app (e.g. joes-pizza.restrobomb.com)
# Use regex so "app" is excluded; Nginx gives wildcard higher priority than exact name, so
# server_name *.restrobomb.com would otherwise catch app.restrobomb.com and serve PWA there.
server {
    listen 80;
    server_name ~^(?!app\.)[a-z0-9][a-z0-9-]*\.restrobomb\.com$;

    root /var/www/restrobomb/customer-pwa/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }
}
```

**Important:** The PWA block must **not** match `app.restrobomb.com`. Using a regex that excludes `app` ensures the dashboard block (exact `server_name app.restrobomb.com`) is the only one that handles the admin site.

After adding the block:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

### 7.3 SSL: wildcard certificate for *.restrobomb.com

Let’s Encrypt does **not** issue wildcard certs via HTTP challenge; you must use a **DNS challenge**. On the server:

1. Install Certbot and the DNS plugin (e.g. for GoDaddy or manual DNS):

   ```bash
   sudo apt-get install -y certbot
   # If using GoDaddy API for automatic DNS (optional):
   # sudo apt-get install -y python3-certbot-dns-godaddy
   # Or use certbot's manual DNS (you add TXT records in GoDaddy when prompted).
   ```

2. **Option A – Manual DNS (works with any registrar):**

   ```bash
   sudo certbot certonly --manual -d "*.restrobomb.com" -d restrobomb.com --preferred-challenges dns
   ```

   Certbot will print a hostname and a value. You must add that **TXT** record in your DNS (e.g. GoDaddy) **before** pressing Enter.

   **GoDaddy – exact steps:**
   1. Go to [GoDaddy](https://www.godaddy.com) → **My Products** → click **restrobomb.com** → **DNS** (or **Manage DNS**).
   2. Click **Add** (or **Add New Record**).
   3. **Type:** select **TXT**.
   4. **Name:** enter **`_acme-challenge`** only (no `.restrobomb.com` – GoDaddy adds the domain). Some panels show “Host” or “Subdomain” – use `_acme-challenge`.
   5. **Value** (or “TXT Value”): paste the **exact** value Certbot showed (e.g. `3KYW-FuXRJyT9VCSCKR-BbQnXlijVvnTddgiGGWMh-s`). No quotes, no extra spaces.
   6. **TTL:** 600 seconds (or 1 Hour). Save.
   7. **Wait 3–5 minutes** for DNS to propagate (GoDaddy can take a few minutes).
   8. Verify from your server or laptop:  
      `dig TXT _acme-challenge.restrobomb.com +short`  
      You should see the same value in quotes. If it’s empty, wait longer and try again.
   9. **Then** go back to Certbot and press **Enter**. Do not press Enter before the TXT record is visible globally.

   Certificates will be in `/etc/letsencrypt/live/restrobomb.com/`.

   **Renewal:** Wildcard certs renewed with `--manual` will ask for DNS again. To automate, use a DNS plugin or a hook script that updates GoDaddy via API.

   **If you see "Another instance of Certbot is already running":** A previous run may be stuck or left a lock. Check for running certbot: `ps aux | grep certbot`. If another certbot is waiting for input in another terminal, use that one or close it (Ctrl+C). If no other certbot is running, remove the lock: `sudo rm -f /var/lib/letsencrypt/.certbot.lock` then run certbot again.

3. **Option B – GoDaddy DNS plugin (automated):**  
   If you use `certbot-dns-godaddy`, set your GoDaddy API key/secret in env and run:

   ```bash
   sudo certbot certonly --dns-godaddy -d "*.restrobomb.com" -d restrobomb.com --dns-godaddy-credentials /path/to/godaddy-credentials.ini
   ```

4. Point the wildcard Nginx server block to the cert:

   In the `server { server_name *.restrobomb.com; ... }` block, switch to HTTPS and set:

   ```nginx
   listen 443 ssl http2;
   ssl_certificate /etc/letsencrypt/live/restrobomb.com/fullchain.pem;
   ssl_certificate_key /etc/letsencrypt/live/restrobomb.com/privkey.pem;
   ```

   Reload Nginx. Add an HTTP→HTTPS redirect for `*.restrobomb.com` if desired (e.g. a separate `server { listen 80; server_name *.restrobomb.com; return 301 https://$host$request_uri; }`).

### 7.4 CORS and Socket.IO: allow *.restrobomb.com

The API and Socket.IO must accept requests from any PWA subdomain. Set in `server/.env`:

```env
# Allow all PWA subdomains (restaurantname.restrobomb.com)
PWA_DOMAIN=restrobomb.com
```

The server is already configured to allow origins whose hostname ends with `.restrobomb.com` when `PWA_DOMAIN` is set (see `server/src/app.js` and `server/server.js`). No need to list each subdomain.

QR codes and links: use `https://<restaurant-slug>.restrobomb.com/r/<restaurantId>/t/<tableToken>`. The dashboard can generate these URLs when assigning a slug to a restaurant (e.g. from `Restaurant.slug` or a dedicated “PWA subdomain” field).

---

## 8. PWA base path

With **per-restaurant subdomains** (`restaurantname.restrobomb.com`), the PWA is served at the **root** of each subdomain. Use **base `'/'`** (or omit `base`) in `customer-pwa/vite.config.js`:

```js
export default defineConfig({
  plugins: [react()],
  // base: '/',   // default — use this when PWA is at joes-pizza.restrobomb.com
  server: { port: 5174 },
  build: { outDir: 'dist', sourcemap: false },
});
```

Do **not** set `base: '/order/'` when the PWA is only at `restaurantname.restrobomb.com`. QR codes and links use e.g. `https://joes-pizza.restrobomb.com/r/<restaurantId>/t/<tableToken>`.

**If** you ever serve the PWA at `https://app.restrobomb.com/order/` as well, then set `base: '/order/'` and add the `/order/` location block to the app.restrobomb.com Nginx server.

---

## 9. SSL with Let’s Encrypt (recommended)

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d app.restrobomb.com
# If using order.restrobomb.com:
# sudo certbot --nginx -d app.restrobomb.com -d order.restrobomb.com
```

Then uncomment the `listen 443 ssl http2` and `ssl_*` lines in the Nginx config, and the HTTP→HTTPS redirect block, and reload Nginx.

---

## 10. CORS and Socket.IO origins

The server uses `CLIENT_URL` for the dashboard. For the customer PWA you can use either:

- **Single PWA domain** (e.g. `order.restrobomb.com`): set `PWA_URL=https://order.restrobomb.com` in `server/.env`. Add that value to `allowedOrigins` in `server/src/app.js` and to `socketOrigins` in `server/server.js` (if not already present).
- **Per-restaurant subdomains** (`restaurantname.restrobomb.com`): set `PWA_DOMAIN=restrobomb.com` in `server/.env`. The server allows any origin whose hostname ends with `.restrobomb.com` for CORS and Socket.IO (see §7.4).

---

## 11. Checklist

| Step | Action |
|------|--------|
| 0 | Run `npm audit` in server/client/customer-pwa; apply safe fixes (see [SECURITY.md](SECURITY.md)). |
| 1 | Install Node 20, MongoDB, Nginx, PM2 on Ubuntu |
| 2 | Clone or rsync project to `/var/www/restrobomb` |
| 3 | Create `server/.env` with production values and correct `CLIENT_URL` / `LOGIN_URL` |
| 4 | Create `client/.env.production` and `customer-pwa/.env.production` with API URLs |
| 5 | Build client and customer-pwa (`npm ci && npm run build`) |
| 6 | Run API with PM2: `pm2 start server.js --name restrobomb-api` |
| 7 | Add Nginx site, proxy `/api/` and `/socket.io/` to the API, serve dashboard and PWA |
| 8 | If using per-restaurant PWA subdomains: add GoDaddy wildcard `*` DNS, Nginx `*.restrobomb.com` server block, wildcard SSL (§7), and `PWA_DOMAIN=restrobomb.com` in server/.env. PWA vite `base` stays default (`/`) — no `/order/`. |
| 9 | Enable SSL with certbot and reload Nginx |
| 10 | Optionally seed superadmin and set a strong `SUPERADMIN_PASSWORD` |

---

## 12. Updating the app

```bash
cd /var/www/restrobomb
git pull   # or rsync again

cd server && npm ci --omit=dev && pm2 restart restrobomb-api
cd ../client && npm ci && npm run build
cd ../customer-pwa && npm ci && npm run build
```

No need to restart Nginx after frontend-only builds; Nginx serves the new files from `dist/` immediately.
