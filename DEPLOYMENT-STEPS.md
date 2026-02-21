# RestroBomb deployment — step by step

One path, in order. Domain: **restrobomb.com**. Dashboard at **app.restrobomb.com**, customer PWA at **restaurantname.restrobomb.com** (e.g. joes-pizza.restrobomb.com).

---

## How the restaurant subdomain (slug) works

- Each **restaurant** has a **slug** (e.g. `joes-pizza`) stored in the database. It is set automatically when the restaurant is created (from the restaurant name; superadmin or owner register).
- When **table QR codes** are generated (or PDFs downloaded), the server builds the scan URL as **`https://<slug>.restrobomb.com/r/<restaurantId>/t/<tableToken>`** so the customer opens the PWA on that restaurant’s subdomain.
- **Server env:** `PWA_DOMAIN=restrobomb.com` (see Step 4). With that set, all QR URLs and waitlist QR URLs use the subdomain. Without it, URLs use `PWA_URL` or `CLIENT_URL` (single domain).
- **Existing restaurants** already have a slug from creation. **Existing tables** get the new subdomain URL the next time you download the QR PDF or create new tables; stored `table.qrUrl` is updated when tables are created.

---

## Step 1: Install software on the server (Ubuntu)

SSH into your server and run:

```bash
# Node.js 20
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

# Nginx and PM2
sudo apt-get update
sudo apt-get install -y nginx
sudo npm install -g pm2
```

Install MongoDB (local or use [MongoDB Atlas](https://www.mongodb.com/cloud/atlas) and get a connection string).

**Done when:** `node -v` shows v20.x and `nginx -v` works.

---

## Step 2: Point your domain to the server

In **GoDaddy** (or your DNS provider):

1. **A record** for **app** (or “app.restrobomb.com”):  
   - Name: `app`  
   - Value: your server’s **public IP**  
   - Save.

2. **A record** for **wildcard** (so any subdomain works):  
   - Name: `*`  
   - Value: same **public IP**  
   - Save.

**Done when:** `ping app.restrobomb.com` and `ping test.restrobomb.com` resolve to your IP (may take a few minutes).

---

## Step 3: Put the project on the server

On the server:

```bash
sudo mkdir -p /var/www
sudo chown "$USER:$USER" /var/www
cd /var/www
git clone https://github.com/YOUR_USERNAME/restrobomb.git restrobomb
cd restrobomb
```

(Replace the URL with your repo. Or upload the folder with rsync/scp.)

**Done when:** You see `server/`, `client/`, `customer-pwa/` in `/var/www/restrobomb`.

---

## Step 4: Create server environment file

```bash
cd /var/www/restrobomb/server
cp .env.example .env
nano .env
```

Set at least:

- `NODE_ENV=production`
- `PORT=8000`
- `MONGODB_URI=` your MongoDB connection string
- `JWT_SECRET=` a long random string (32+ characters)
- `CLIENT_URL=https://app.restrobomb.com`
- `LOGIN_URL=https://app.restrobomb.com`
- `PWA_DOMAIN=restrobomb.com`
- `SUPERADMIN_USERNAME=` and `SUPERADMIN_PASSWORD=` (choose strong values)

Save and exit (Ctrl+O, Enter, Ctrl+X).

**Done when:** `server/.env` exists with the values above.

---

## Step 5: Create client and PWA environment files

**Dashboard (client)** — these URLs are baked into the build. If you build without them (or with wrong values), the admin will call localhost:5000:

```bash
cd /var/www/restrobomb/client
echo 'VITE_API_BASE_URL=https://app.restrobomb.com/api/v1
VITE_SOCKET_URL=https://app.restrobomb.com' > .env.production
```

**Customer PWA:**

```bash
cd /var/www/restrobomb/customer-pwa
echo 'VITE_API_BASE_URL=https://app.restrobomb.com/api/v1' > .env.production
```

**Done when:** `client/.env.production` and `customer-pwa/.env.production` exist. You must run Step 6 (build) **after** this so the built files use these URLs.

---

## Step 6: Build the dashboard and PWA

```bash
cd /var/www/restrobomb/client
npm ci
npm run build

cd /var/www/restrobomb/customer-pwa
npm ci
npm run build
```

**Done when:** `client/dist/` and `customer-pwa/dist/` exist and have files.

---

## Step 7: Start the API with PM2

```bash
cd /var/www/restrobomb/server
npm ci --omit=dev
pm2 start server.js --name restrobomb-api
pm2 save
pm2 startup
```

(Optional) Create superadmin user:

```bash
cd /var/www/restrobomb/server
node src/scripts/seedAdmin.js
```

**Done when:** `pm2 list` shows `restrobomb-api` as “online”.

---

## Step 8: Add Nginx config (HTTP only first)

Create the site file:

```bash
sudo nano /etc/nginx/sites-available/restrobomb
```

Paste this **entire** block (replace nothing for now):

```nginx
upstream restrobomb_api {
    server 127.0.0.1:8000;
    keepalive 64;
}

# Dashboard + API at app.restrobomb.com (HTTP for now)
server {
    listen 80;
    server_name app.restrobomb.com;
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
}

# PWA at any subdomain EXCEPT app (e.g. joes-pizza.restrobomb.com) (HTTP for now)
# Must use regex so "app" is excluded; otherwise *.restrobomb.com would match app and win over exact name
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

Enable and test:

```bash
sudo ln -sf /etc/nginx/sites-available/restrobomb /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
```

**Done when:** In a browser, `http://app.restrobomb.com` loads the dashboard (login page). No SSL yet.

---

## Step 9: Get SSL for app.restrobomb.com

```bash
sudo apt-get install -y certbot python3-certbot-nginx
sudo certbot --nginx -d app.restrobomb.com
```

Follow the prompts (email, agree to terms). Certbot will add HTTPS for app.restrobomb.com.

**Done when:** `https://app.restrobomb.com` loads in the browser.

---

## Step 10: Get SSL for *.restrobomb.com (wildcard)

This uses a DNS check, not HTTP.

1. On the server, run:

```bash
sudo certbot certonly --manual -d "*.restrobomb.com" -d restrobomb.com --preferred-challenges dns
```

2. Certbot will print a **TXT value** (e.g. `abc123xyz...`). **Do not press Enter yet.**

3. In **GoDaddy**: My Products → restrobomb.com → DNS → Add.
   - Type: **TXT**
   - Name: **`_acme-challenge`** (only that; no .restrobomb.com)
   - Value: paste the **exact** value Certbot showed
   - TTL: 600 → Save

4. Wait **3–5 minutes**, then check (on server or your laptop):

```bash
dig TXT _acme-challenge.restrobomb.com +short
```

You should see the value in quotes. If empty, wait and try again.

5. When `dig` shows the value, go back to the Certbot window and **press Enter**. Certbot will finish and put the cert in `/etc/letsencrypt/live/restrobomb.com/`.

**If it says “Another instance of Certbot is already running”:**  
- Use the other terminal where Certbot is waiting and press Enter there, or  
- Run: `sudo rm -f /var/lib/letsencrypt/.certbot.lock` and run the certbot command again.

**Done when:** You see “Successfully received certificate” and no errors.

---

## Step 11: Switch Nginx to HTTPS (full config)

Replace the Nginx config with the final one that uses both certificates and redirects HTTP → HTTPS:

```bash
sudo nano /etc/nginx/sites-available/restrobomb
```

Delete everything and paste this:

```nginx
upstream restrobomb_api {
    server 127.0.0.1:8000;
    keepalive 64;
}

# app.restrobomb.com: redirect HTTP -> HTTPS
server {
    listen 80;
    server_name app.restrobomb.com;
    return 301 https://$host$request_uri;
}

# app.restrobomb.com: dashboard + API + Socket.IO (HTTPS)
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

# *.restrobomb.com (except app): redirect HTTP -> HTTPS
# Regex excludes "app" so app.restrobomb.com is only handled by the dashboard blocks above
server {
    listen 80;
    server_name ~^(?!app\.)[a-z0-9][a-z0-9-]*\.restrobomb\.com$;
    return 301 https://$host$request_uri;
}

# *.restrobomb.com (except app): PWA (HTTPS)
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

Test and reload:

```bash
sudo nginx -t
sudo systemctl reload nginx
```

**Done when:**  
- `https://app.restrobomb.com` = dashboard  
- `https://anything.restrobomb.com` (e.g. `https://joes-pizza.restrobomb.com`) = customer PWA (landing or scan page)

---

## If the admin dashboard calls localhost:5000

The client is built with the API/Socket URLs at **build time**. If `client/.env.production` was missing or wrong when you ran `npm run build`, the built JS still points to localhost.

**Fix on the server:**

```bash
cd /var/www/restrobomb/client
echo 'VITE_API_BASE_URL=https://app.restrobomb.com/api/v1
VITE_SOCKET_URL=https://app.restrobomb.com' > .env.production
npm run build
```

Then reload the site in your browser (hard refresh or clear cache). The dashboard will now call `https://app.restrobomb.com/api/v1` and connect Socket.IO to `https://app.restrobomb.com`.

---

## Step 12: Quick checklist

- [ ] Dashboard: https://app.restrobomb.com
- [ ] PWA (any subdomain): https://something.restrobomb.com
- [ ] API: https://app.restrobomb.com/api/v1/health returns `{"status":"ok","db":"..."}`
- [ ] Superadmin: log in at https://app.restrobomb.com/superadmin/login with the username/password from `server/.env`

---

## Updating the app later

```bash
cd /var/www/restrobomb
git pull

cd server && npm ci --omit=dev && pm2 restart restrobomb-api
cd ../client && npm ci && npm run build
cd ../customer-pwa && npm ci && npm run build
```

No Nginx restart needed for frontend-only updates.

---

For more detail (security, SMTP, troubleshooting), see [DEPLOYMENT.md](DEPLOYMENT.md).
