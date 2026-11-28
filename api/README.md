# James Corkery Electric lead API

This repository hosts a static GitHub Pages site. The API runs separately on Cloudflare Workers, with D1 for lead records and R2 for uploaded photos.

## Provision infrastructure

1. Install Wrangler and authenticate with Cloudflare.
2. Create a D1 database named `jce-leads` and an R2 bucket named `jce-lead-photos`.
3. Put the D1 database ID in `wrangler.toml`.
4. Apply the schema: `wrangler d1 migrations apply jce-leads --remote`.
5. Configure secrets:
   - `ADMIN_API_TOKEN` (long random secret)
   - `RESEND_API_KEY`, `FROM_EMAIL`, `NOTIFY_EMAIL`
   - Optional SMS: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM`, `NOTIFY_PHONE`
6. Set `ALLOWED_ORIGIN` to the exact deployed site origin.
7. Deploy with `wrangler deploy`, then set `window.JCE_API_BASE = "https://YOUR-WORKER.workers.dev"` before the main page's form script (or add it to the site's deployment configuration).

## Endpoints

- `GET /health` health check
- `POST /api/leads` multipart lead submission; supports up to five JPG/PNG/WebP photos, 5 MB each
- `GET /api/admin/leads` bearer-token protected lead list

## Security notes

- Never put the admin token or provider API keys in browser code.
- Configure secrets with Wrangler, not in source control.
- Restrict CORS to the deployed Pages origin.
- Use a unique, high-entropy admin token and rotate it if exposed.
- This starter API does not yet include lead editing, status updates, audit history, or image viewing endpoints.
- Email/SMS notifications are best-effort; provider responses and delivery events should be monitored in their respective consoles.
