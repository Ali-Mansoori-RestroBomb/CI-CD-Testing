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
