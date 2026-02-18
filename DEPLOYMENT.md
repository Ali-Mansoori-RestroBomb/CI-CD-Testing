# Deploying RestroBomb to Ubuntu with Nginx

This guide covers uploading and running the full stack (API, dashboard, customer PWA) on a dedicated Ubuntu server with Nginx as the reverse proxy.

### Before you start

Run `npm audit` in `server`, `client`, and `customer-pwa`; run `npm audit fix` (without `--force`) where applicable. For remaining issues (e.g. server AWS SDK / fast-xml-parser), see [SECURITY.md](SECURITY.md).

---

## 1. Prerequisites on the server

- **Ubuntu** 22.04 or 24.04 (minimal or with SSH).
- **Node.js 20+** (LTS).
- **MongoDB** 6+ (or a hosted MongoDB URI).
- **Nginx**.
- **PM2** (to run the Node API).
- A **domain** pointing to the server (e.g. `app.example.com`, `order.example.com`).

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
CLIENT_URL=https://app.example.com
# Used in emails for login links
LOGIN_URL=https://app.example.com

SUPERADMIN_USERNAME=tableos_admin
SUPERADMIN_PASSWORD=change-me-in-production

# Optional: SMTP for emails
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
SMTP_FROM=noreply@example.com

# Optional: DO Spaces, Web Push, Twilio (see server/.env.example)
```

Use your real domain for `CLIENT_URL` and `LOGIN_URL`. If the customer PWA is on a different host (e.g. `https://order.example.com`), add that origin to CORS in `server/src/app.js` and `server/server.js` (see step 6).

### 3.2 Dashboard client (build-time)

Create `client/.env.production` (or set env when running `npm run build`):

```env
VITE_API_BASE_URL=https://app.example.com/api/v1
VITE_SOCKET_URL=https://app.example.com
```

Replace `app.example.com` with your actual dashboard domain.

### 3.3 Customer PWA (build-time)

Create `customer-pwa/.env.production`:

```env
VITE_API_BASE_URL=https://app.example.com/api/v1
```

If the PWA is served at a different domain (e.g. `https://order.example.com`), use that for the PWA’s API base so requests go to the same API origin or your proxy.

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

- **Dashboard (client)** at `https://app.example.com/`
- **Customer PWA** at `https://app.example.com/order/` (or use a separate server block for `https://order.example.com`)
- **API** at `https://app.example.com/api/v1`
- **Socket.IO** at `https://app.example.com/socket.io`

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
#     server_name app.example.com order.example.com;
#     return 301 https://$host$request_uri;
# }

server {
    listen 80;
    # listen 443 ssl http2;   # Uncomment when using SSL
    # ssl_certificate /etc/letsencrypt/live/app.example.com/fullchain.pem;
    # ssl_certificate_key /etc/letsencrypt/live/app.example.com/privkey.pem;
    server_name app.example.com;

    root /var/www/restrobomb/client/dist;
    index index.html;

    # Dashboard SPA: all non-file requests -> index.html
    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
    }

    # Customer PWA under /order/
    location /order/ {
        alias /var/www/restrobomb/customer-pwa/dist/;
        try_files $uri $uri/ /order/index.html;
        add_header Cache-Control "no-cache";
    }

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

If you use a **separate domain for the PWA** (e.g. `order.example.com`), add a second server block:

```nginx
server {
    listen 80;
    server_name order.example.com;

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

## 7. PWA base path (if under `/order/`)

If the customer app is served at `https://app.example.com/order/`, the PWA must be built with base path `/order/`.

In `customer-pwa/vite.config.js`:

```js
export default defineConfig({
  plugins: [react()],
  base: '/order/',
  server: { port: 5174 },
  build: { outDir: 'dist', sourcemap: false },
});
```

Then rebuild:

```bash
cd /var/www/restrobomb/customer-pwa
npm run build
```

Ensure any QR codes or links that open the PWA use the full URL (e.g. `https://app.example.com/order/r/<restaurantId>/t/<tableToken>`).

---

## 8. SSL with Let’s Encrypt (recommended)

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d app.example.com
# If using order.example.com:
# sudo certbot --nginx -d app.example.com -d order.example.com
```

Then uncomment the `listen 443 ssl http2` and `ssl_*` lines in the Nginx config, and the HTTP→HTTPS redirect block, and reload Nginx.

---

## 9. CORS and Socket.IO origins

The server uses `CLIENT_URL` for CORS and Socket.IO. If you add another origin (e.g. customer PWA on `https://order.example.com`), update:

**`server/src/app.js`** – add to `allowedOrigins`:

```js
const allowedOrigins = [
  process.env.CLIENT_URL,
  process.env.PWA_URL,  // e.g. https://order.example.com
  // ...
].filter(Boolean);
```

**`server/server.js`** – add the same to `socketOrigins` so Socket.IO accepts the PWA origin.

Set in `server/.env`:

```env
PWA_URL=https://order.example.com
```

---

## 10. Checklist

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
| 8 | If PWA is under `/order/`, set `base: '/order/'` in customer-pwa vite.config and rebuild |
| 9 | Enable SSL with certbot and reload Nginx |
| 10 | Optionally seed superadmin and set a strong `SUPERADMIN_PASSWORD` |

---

## 11. Updating the app

```bash
cd /var/www/restrobomb
git pull   # or rsync again

cd server && npm ci --omit=dev && pm2 restart restrobomb-api
cd ../client && npm ci && npm run build
cd ../customer-pwa && npm ci && npm run build
```

No need to restart Nginx after frontend-only builds; Nginx serves the new files from `dist/` immediately.
