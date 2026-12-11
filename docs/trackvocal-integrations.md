# TrackVocal integrations

This site is a static Next export in `dist/`, served by the existing Cloudflare Worker in `worker.mjs`. The production Worker is `shipsite-site-prj-7b4de2fe-73d-vocalremover-ac`; its D1 binding is `DB`. The `npm run deploy` script targets an older OpenNext path and is not the release command for this static export.

## Google sign-in

The Worker serves `/api/auth/config`, `/api/auth/google/start`, `/api/auth/google/callback`, `/api/auth/me`, and `/api/auth/logout`. It requests only `openid email`. The start flow uses a random state cookie, nonce and PKCE challenge. The callback consumes the flow once, checks the cookie and state, exchanges the code with the verifier, verifies the Google ID token signature and identity claims, then issues a random session cookie. D1 stores hashes of flow state and session tokens; logout revokes the session. The seven-day session cookie is `Secure`, `HttpOnly`, `SameSite=Lax` and host-only on HTTPS.

Required production bindings:

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: protected Worker secrets for the web OAuth client in the existing TrackVocal Google Cloud project. Keep both out of files, Git, logs, screenshots and PRs.
- `NEXT_PUBLIC_SITE_URL=https://trackvocal.com` and the existing `DB` binding.

The only authorized Google callback is `https://trackvocal.com/api/auth/google/callback`. Register `https://trackvocal.com` as the JavaScript origin. The account control stays disabled until both client credentials are present. The Worker accepts active auth requests only on the canonical origin.

## Plausible

The production build emits `https://plausible.shipsolo.io/js/script.js` with `data-domain="trackvocal.com"`. Preview builds omit the tracker. The CSP manifest includes the self-hosted script origin. The existing Plausible dashboard must contain a `trackvocal.com` site before production analytics can be confirmed.

## Release sequence

The owner approved a production release on 2026-12-11 after verification. Complete the Plausible site check in its existing installation and record the current Worker deployment version before changing code. Apply the additive D1 migrations, build with `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and deploy with `npx wrangler deploy --env production`. Both Google credential bindings were installed through `wrangler secret put` in the production environment; that command itself created Worker versions. Check `wrangler secret list --env production` for binding names only, never values. Do not use the OpenNext `npm run deploy` script.

The remote D1 migration registry currently lists both `0001_contact.sql` and `0002_auth.sql` as pending, although the contact tables already exist. Both use `CREATE ... IF NOT EXISTS`. Confirm the migration list before applying and preserve existing contact data.

Verify the deployed build by checking the script load and a real `/api/event` request in a normal browser, Google login and denial with the owner's test account, `/api/auth/me`, logout, and replay failure. A local fake Google response or a script fetch alone does not establish production sign-in or tracking.

For a bad code release, use the Cloudflare deployment history to restore the recorded pre-release version, then recheck HTTPS, the homepage, and the contact route. The auth migration only adds tables and indexes, so leave those tables in place during code rollback; deleting them could disrupt sessions or future deployments. The pre-release version before credential binding was `455078ff-f346-4366-a97e-57220815b84a` (2026-12-09); recheck the active version immediately before the code deploy. If a credential is suspected to be exposed, rotate it in Google Cloud and replace the protected Worker secret before resuming sign-in.

## Local checks

Run `npm run check:auth-locales`, `npm run test:auth`, `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and `npx wrangler d1 migrations apply DB --local`. For a local UI preview, use `npx wrangler dev --local --port 8799`. Do not pass `--env production` to local dev: Wrangler's custom-domain emulation loops redirects for this configuration.
