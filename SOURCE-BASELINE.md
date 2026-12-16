# TrackVocal production source

Cloudflare Workers version `056c841b-1972-4a7f-a3b8-248b506e3233`
serves source commit `63c68524504a18f5a43d65a9121a314376286014`.
Install the locked dependencies and use `npm run build` with
`NEXT_PUBLIC_SITE_URL=https://trackvocal.com`,
`NEXT_PUBLIC_BUILD_ENV=production` and `NEXT_PUBLIC_STUDIO_PREVIEW=0`.
`wrangler.toml` preserves the original binding template. Values for
the existing runtime secrets remain on the production Worker.
