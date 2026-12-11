# Account UI localization review

Scope: the six `auth*` runtime strings added for the account control and sign-in error states. English is the source; source text SHA-256 (newline joined in key order) is `61ee98b106e99fc6e18a96f8adb50baea2a31a0e641531e83804fd2a219f9943`.

On 2026-12-11, an AI translation pass supplied the 35 secondary language/region entries. A separate AI review pass checked the six source strings and every target entry for login versus registration, Google naming, cancellation versus general failure, retry wording, writing system, punctuation and regional usage. That pass revised Danish, Mexican Spanish, Hebrew, Indonesian and Romanian wording. No human review was requested or performed. Status for these six keys across all 36 entries: `ai-reviewed`.

The structural check `npm run check:auth-locales` verifies all six nonempty values and exact locale coverage: `en, ar, ca, cs, da, de, el, es-ES, es-MX, fi, fr-FR, fr-CA, he, hi, hr, hu, id, it, ja, ko, ms, nl, no, pl, pt-BR, pt-PT, ro, ru, sk, sv, th, tr, uk, vi, zh-CN, zh-TW`.

For this integration, a temporary local Next route rendered the real `AccountArea` component with `uiStringsFor(code)` for every one of the 36 entries and displayed all six resources. Browser checks on 2026-12-11 verified each locale's `lang` and RTL direction where applicable, nonempty values, the component's unavailable and cancellation text, and lack of viewport overflow. Arabic and German screenshots were inspected at desktop width; Arabic, German and Portuguese (Portugal) were checked at 390 px mobile width; the actual English homepage's cancellation state was also inspected at desktop and mobile widths. The temporary route was removed after QA and is not in the release.

The inherited site has `language: en` and `locales: []`; its existing pages and earlier UI strings are English only. This PR adds complete account-control resources for the 36-item target but does not expose untranslated locale pages. Full-site localization and 36-locale production-page visual QA remain outside this integration change, so the site is not claimed as 36-language release ready.
