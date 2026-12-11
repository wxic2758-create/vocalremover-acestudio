# TrackVocal integrations

This site is a static Next export in `dist/`, served by the existing Cloudflare Worker in `worker.mjs`. The production Worker is `shipsite-site-prj-7b4de2fe-73d-vocalremover-ac`; its D1 binding is `DB`. The `npm run deploy` script targets an older OpenNext path and is not the release command for this static export.

## Google sign-in

The Worker serves `/api/auth/config`, `/api/auth/google/start`, `/api/auth/google/callback`, `/api/auth/me`, and `/api/auth/logout`. It requests only `openid email`. The start flow uses a random state cookie, nonce and PKCE challenge. The callback consumes the flow once, checks the cookie and state, exchanges the code with the verifier, verifies the Google ID token signature and identity claims, then issues a random session cookie. D1 stores hashes of flow state and session tokens; logout revokes the session. The seven-day session cookie is `Secure`, `HttpOnly`, `SameSite=Lax` and host-only on HTTPS.

Required production bindings:

- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: protected Worker secrets for the web OAuth client in the existing TrackVocal Google Cloud project. Keep both out of files, Git, logs, screenshots and PRs.
- `NEXT_PUBLIC_SITE_URL=https://trackvocal.com` and the existing `DB` binding.

The only authorized Google callback is `https://trackvocal.com/api/auth/google/callback`. Register `https://trackvocal.com` as the JavaScript origin. The account control stays disabled until both client credentials are present. The Worker accepts active auth requests only on the canonical origin.

## Optional analytics

The privacy page stores the visitor’s opt-in on this device. Analytics defaults to off. The production bootstrap checks the canonical host, public route, query, fragment, referrer, session hint and browser privacy signals before loading either provider. GA4 runs in a sandboxed frame on the existing Worker’s separate origin. Its message interface accepts three fixed event names for separation start, completion and export. Microsoft Clarity runs only on the static terms page and receives denied storage signals. The contact, privacy and authentication routes do not load the bootstrap.

Use the TrackVocal IDs in the site configuration. Check them against the official provider dashboards and the project-specific Shipsite analytics record. Record provider requests and dashboard receipt separately during release verification.

## Release sequence

Read the current Worker deployment, production secret names and D1 migration status before deployment. Build with `NEXT_PUBLIC_BUILD_ENV=production npm run build`, deploy the verified merge with `npx wrangler deploy --env production` and retain the prior deployment ID for rollback. On December 11 the production origin and deployment history both reported `24ff0552-ec51-4528-960d-b0f140aa7072`, the Google secrets were bound, and the remote D1 migration registry was current.

Verify opt-in and withdrawal, sensitive-page exclusions, page and core event requests, provider receipt, real Google login and logout, and separation through both WAV exports. For a severe regression restore the recorded pre-release deployment and recheck HTTPS, authentication and separation. Leave the additive auth tables in place.

## Local checks

Run `npm run check:auth-locales`, `npm run test:auth`, `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and `npx wrangler d1 migrations apply DB --local`. For a local UI preview, use `npx wrangler dev --local --port 8799`. Do not pass `--env production` to local dev: Wrangler's custom-domain emulation loops redirects for this configuration.
