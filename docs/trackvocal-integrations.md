# TrackVocal integrations

This site is a static Next export in `dist/`, served by the existing Cloudflare Worker in `worker.mjs`. The production Worker is `shipsite-site-prj-7b4de2fe-73d-vocalremover-ac`; its D1 binding is `DB`. The `npm run deploy` script targets an older OpenNext path and is not the release command for this static export.

## Google sign-in

The Worker serves `/api/auth/config`, `/api/auth/google/start`, `/api/auth/google/callback`, `/api/auth/me`, and `/api/auth/logout`. It requests only `openid email`. The start flow uses a random state cookie, nonce and PKCE challenge. The callback consumes the flow once, checks the cookie and state, exchanges the code with the verifier, verifies the Google ID token signature and identity claims, then issues a random session cookie. D1 stores hashes of flow state and session tokens; logout revokes the session. The seven-day session cookie is `Secure`, `HttpOnly`, `SameSite=Lax` and host-only on HTTPS.

Required production bindings:

- `GOOGLE_CLIENT_ID`: plain Worker variable for the web OAuth client in the existing TrackVocal Google Cloud project.
- `GOOGLE_CLIENT_SECRET`: protected Worker secret. Do not put it in files, Git, logs, screenshots or a PR.
- `NEXT_PUBLIC_SITE_URL=https://trackvocal.com` and the existing `DB` binding.

The only authorized Google callback is `https://trackvocal.com/api/auth/google/callback`. Register `https://trackvocal.com` as the JavaScript origin. The account control stays disabled until both client credentials are present. The Worker accepts active auth requests only on the canonical origin.

## Plausible

The production build emits `https://plausible.shipsolo.io/js/script.js` with `data-domain="trackvocal.com"`. Preview builds omit the tracker. The CSP manifest includes the self-hosted script origin. The existing Plausible dashboard must contain a `trackvocal.com` site before production analytics can be confirmed.

## Release sequence

Release requires explicit owner approval. Complete the Google consent-screen setup and Plausible site check in their existing projects first. Apply the additive D1 migrations, set `GOOGLE_CLIENT_ID` in the production Worker vars, build with `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and deploy with `npx wrangler deploy --env production`. Set `GOOGLE_CLIENT_SECRET` only through `npx wrangler secret put GOOGLE_CLIENT_SECRET --env production` during the approved release; that command can create/deploy a Worker version. Do not use the OpenNext `npm run deploy` script.

The remote D1 migration registry currently lists both `0001_contact.sql` and `0002_auth.sql` as pending, although the contact tables already exist. Both use `CREATE ... IF NOT EXISTS`. Confirm the migration list before applying and preserve existing contact data.

Verify the deployed build by checking the script load and a real `/api/event` request in a normal browser, Google login and denial with the owner's test account, `/api/auth/me`, logout, and replay failure. A local fake Google response or a script fetch alone does not establish production sign-in or tracking.

## Local checks

Run `npm run check:auth-locales`, `npm run test:auth`, `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and `npx wrangler d1 migrations apply DB --local`. For a local UI preview, use `npx wrangler dev --local --port 8799`. Do not pass `--env production` to local dev: Wrangler's custom-domain emulation loops redirects for this configuration.
