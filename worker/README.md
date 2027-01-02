# Universum Admin Worker

Backend for the static GitHub Pages admin panel.

## One-time Cloudflare setup

1. Create a KV namespace named `universum-admin-sessions`.
2. Copy its ID into `wrangler.toml` in place of `REPLACE_WITH_KV_NAMESPACE_ID`.
3. Create a GitHub OAuth App:
   - Homepage: `https://koranon71.github.io/midi-s/admin/`
   - Callback: `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/auth/callback`
4. In the Worker settings, add secrets:
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET`
5. Deploy from this directory with Wrangler:
   - `npx wrangler login`
   - `npx wrangler deploy`
6. Open `/admin/` on GitHub Pages and paste the Worker URL into the API field.

The Worker accepts the GitHub login configured in `ADMIN_GITHUB_LOGIN` only. It stores session tokens in KV and exposes them only through HttpOnly cookies. The browser receives only a short-lived opaque session ID in the URL fragment, then keeps it in sessionStorage. The actual GitHub access token remains in KV and is never sent to the browser.
