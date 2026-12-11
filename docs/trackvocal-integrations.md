# TrackVocal integrations

This site is a static Next export in `dist/`, served by the existing Cloudflare Worker in `worker.mjs`. The production Worker is `shipsite-site-prj-7b4de2fe-73d-vocalremover-ac`; its D1 binding is `DB`. The production build is `npm run build:production`. It exports indexable HTML, keeps production authentication and stages the verified model under the production origin.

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

Record the active Worker version from its response header and Cloudflare deployment history, and check secret names, D1 migrations and domain bindings. Run `npm ci` and `npm run build:production`. The build fetches the revision-pinned weights, or reads an existing copy from `TRACKVOCAL_MODEL_FILE`, and rejects a SHA-256 mismatch. It produces six gzip-packed files, the worker manifest with fragment hashes, licenses and a fallback inflater. Keep `dist` intact between dry-run, isolated QA and release. Run `npx wrangler deploy --env production --keep-vars --dry-run`, then `npx wrangler deploy --env production --keep-vars` to publish the checked artifacts. The convenience command `npm run deploy` rebuilds and publishes. Use `npx wrangler rollback <previous-version-id> --env production` to restore the recorded version if necessary. No D1 migration is required for the studio.

Verify opt-in and withdrawal, sensitive-page exclusions, page and core event requests, provider receipt, real Google login and logout, and separation through both WAV exports. For a severe regression restore the recorded pre-release deployment and recheck HTTPS, authentication and separation. Leave the additive auth tables in place.

## Local checks

Run `npm run check:auth-locales`, `npm run test:auth`, `NEXT_PUBLIC_BUILD_ENV=production npm run build`, and `npx wrangler d1 migrations apply DB --local`. For a local UI preview, use `npx wrangler dev --local --port 8799`. Do not pass `--env production` to local dev: Wrangler's custom-domain emulation loops redirects for this configuration.
