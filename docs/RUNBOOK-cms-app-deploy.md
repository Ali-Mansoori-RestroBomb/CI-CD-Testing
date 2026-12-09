# Runbook — CMS app (cms.restrobomb.com) deploy

**Superseded by [`MANUAL-cms-app-go-live.md`](MANUAL-cms-app-go-live.md)** — follow that.

The first version of this runbook pointed the CMS app at
`https://api.restrobomb.com/api/v1`. That host has no API server block on
production (it answers `/api/` with the dashboard's HTML), and it assumed a
fresh DNS record and certificate. The manual instead serves the CMS with its
own nginx server block that proxies `/api/` to the same upstream as
`app.restrobomb.com`, checks the wildcard DNS and certificate first, and adds
the read-only pre-flight checks, verification, onboarding and troubleshooting.
