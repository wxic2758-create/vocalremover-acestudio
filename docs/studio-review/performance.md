# Model delivery and first screen

[Try the isolated preview](https://trackvocal-studio-pr3.wxic2758.workers.dev/). The deployment is Worker version `543e41f4-40af-4bbd-b8ce-50c3a17fc6eb`. The production domain was read only.

## Public cold and warm runs

One five-second MP3, Chrome 158 headless, macOS 26.6.2, Apple M4 Pro, 48 GiB RAM. The tests ran one separation at a time through this Mac’s system proxy. Each pair started with a new persistent browser profile. Warm means a page reload, new worker and the same profile. Browser cache was cold on the first run. CDN caches, upstream throttling and other traffic on the physical network were outside the test’s control. Mobile screenshots and WebKit checks used emulation on this Mac.

The harness fetched each origin’s deployed worker, added local timing hooks, resolved script/model URLs against that origin and passed the same decoded clip to its normal message handler. Total starts before audio decoding and ends at receipt of the two WAVs. It excludes page navigation and benchmark script retrieval. The payload column spans model load entry through the last payload byte, including cache lookup, request scheduling and stalls. Reassembly, verification and heap copy can overlap transfer. The tail column shows the remaining time until model initialization begins. WASM boot and model initialization were separately instrumented. Times are seconds.

| Deployment | Run | Payload or cache read | Verify / rebuild tail | WASM boot | Model init | Inference | Total |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Production | 1 cold | 396.74 | 0.07 | 0.33 | 0.15 | 14.75 | 412.37 |
| Production | 1 warm | worker returned an error | — | — | — | — | no output |
| Production | 2 cold | 54.74 | 0.07 | 1.55 | 0.16 | 17.55 | 74.46 |
| Production | 2 warm | 45.87 | 0.10 | 0.29 | 0.16 | 16.29 | 62.94 |
| Initial preview | 1 cold | 53.85 | 0.06 | 1.41 | 0.16 | 14.57 | 70.54 |
| Initial preview | 1 warm | 0.08 | 0.04 | 0.20 | 0.15 | 14.20 | 14.88 |
| Initial preview | 2 cold | 66.06 | 0.07 | 0.24 | 0.15 | 14.68 | 81.45 |
| Initial preview | 2 warm | 0.08 | 0.04 | 0.20 | 0.15 | 14.50 | 15.18 |
| Updated preview | 1 cold | 51.34 | 0.16 | 1.17 | 0.16 | 15.29 | 68.36 |
| Updated preview | 1 warm | 0.27 | 0.18 | 0.27 | 0.15 | 15.37 | 16.47 |
| Updated preview | 2 cold | 40.63 | 0.15 | 0.26 | 0.16 | 14.93 | 56.35 |
| Updated preview | 2 warm | 0.28 | 0.20 | 0.28 | 0.15 | 14.05 | 15.16 |

The first preview previously took 302 seconds from click to playable result on this connection. That run had a different timing boundary and network conditions. On the two new public pairs, cold preview worker totals went from 70.54 / 81.45 seconds to 68.36 / 56.35 seconds. Warm totals were 14.88 / 15.18 seconds before and 16.47 / 15.16 seconds after. The WAN sample is small, and the production provider alone varied from 54.74 to 396.74 seconds for model acquisition. Its first warm attempt failed; the original harness did not capture an underlying cause. On the second production pair a reload spent 45.87 seconds acquiring the model. Cross-origin transfer byte counts were unavailable.

## Fixed-bandwidth comparison

A local server served the actual before/after preview workers and their exact payloads, with one shared round-robin allowance of 32 KiB per 10 ms across all fragment requests (nominal ceiling 26.2 Mbit/s). One Chrome session ran at a time, in the order old, new, new, old. Both variants used the same server and device. This isolates transport size and client work from the public CDN. Actual throughput was slightly below the ceiling due to scheduling overhead.

| Cold pair | Original payload read | Updated payload read | Original total | Updated total |
| --- | ---: | ---: | ---: | ---: |
| 1 | 28.51 s | 24.93 s | 44.17 s | 40.66 s |
| 2 | 28.66 s | 24.83 s | 44.24 s | 40.18 s |

The two-run mean saved 3.7 seconds acquiring the weights and 3.8 seconds end to end. The public timings vary much more than this controlled difference. Browser-cache reads in the new version take somewhat longer because each fragment is checked and inflated; compute dominates a repeat split.

## What changed

- Model transfer on the preview fell from 83,994,361 to 72,689,873 bytes (13.46%). Each of six parts reversibly groups the two byte lanes before gzip. At most three same-origin fetches run at once. The old preview launched six simultaneously. Production currently uses one external file and browser HTTP caching. A standard build of this PR still uses that URL; the packed delivery requires the staging step.
- Each packed fragment has a SHA-256 cache key. The worker checks its size and hash on read, saves verified data in Cache Storage when available, reconstructs the original bytes and verifies the project-pinned whole-model hash before initialization. A fallback inflater also reconstructed all 83,994,361 bytes exactly. Available browser storage and eviction determine reuse. Only model weights are saved in this cache.
- Prior warm preview runs made six fetch calls served by HTTP cache with zero transfer bytes. Updated warm runs read all 72,689,873 bytes from Cache Storage and made zero model fetch calls. Both still initialize a fresh engine and perform real inference on each split. Local corruption plus one failed network request was tested in Chrome: Retry fetched the one missing fragment and reused the other five.
- The file picker and example selection leave model loading idle. After the visitor starts a split, the interface reports payload bytes ready, bytes supplied by the model cache, initialization and inference progress. First-use copy explains network cost, possible minutes of waiting and local audio processing.
- The isolated preview displays a localized sign-in notice. On the live endpoints, production reported `sign_in_ready: true` and the preview reported `false`. The production worker script matched its pre-deployment bytes. Production login code and analytics consent code have no changes in this follow-up.

## First screen

| Viewport | Mode, initial → current | File picker, initial → current | Captures |
| --- | ---: | ---: | --- |
| Desktop, 1440 × 900 | 585 → 270 px | 714 → 374 px | [Initial](initial-preview-1440.png) · [Updated](compact-1440.png) |
| Mobile, 390 × 844 | 459 → 263 px | 651 → 444 px | [Initial](initial-preview-390.png) · [Updated](compact-390.png) |

Offsets are measured from the viewport top with English selected and zero scroll. A shorter heading line, smaller desktop photo and tighter panel spacing bring file selection up 340 px on desktop and 207 px on mobile. The studio retains the warm paper, green session panel and yellow file control.

## Regressions

On the public preview, Chrome downloaded two 220,500-frame, stereo 44.1 kHz PCM16 WAVs from the practice MP3. Both files were byte-identical to the previous preview outputs. Correlation against the synthetic voice and backing references was 0.98915 and 0.99733 respectively. With a separate spoken WAV input, the summed tracks peaked at zero-frame lag and had 1.66% relative RMS reconstruction error. These fixtures measure alignment and repeatability on known sources.

Desktop keyboard seeking kept all three playback sources aligned. Comparing the original, solo, mute and a volume adjustment produced the expected Web Audio gains. Retrying decoder failure, cancelling then restarting, replacing a file, the 301-second and four-channel limits, oversized input, mobile drag/drop and clearing both export URLs were exercised. A WebKit iPhone 13 profile decoded and cancelled the example. Seven public routes passed canonical/noindex checks. Preview playback and navigation tests observed zero GA4 or Clarity requests and no audio POSTs.

The five changed loading/preview messages were translated and AI-reviewed in 36 locales, with number units formatted for the browser language. German and Arabic mobile notices fit. Account controls in a separate production build retained their localized Google sign-in link. The website’s existing editorial pages remain English. All six authentication/analytics tests and the 36-locale key check passed. Production and preview builds were checked for the correct analytics script on each existing route.

[Raw timing marks and model request sizes](timing.json)

An additional uninstrumented public browser run measured 67.24 s from clicking **Separate tracks** to an enabled mixer and 17.37 s after reloading. It observed six model GETs cold, zero warm and zero POSTs. Selecting the practice clip made zero model requests.

A build-time Brotli quality-5 trial on the same byte lanes yielded 72,023,997 bytes and reconstructed the same SHA-256. It would save only another 0.67 MB. The larger opportunity is testing a second geographic network and a physical lower-memory phone, then deciding whether to stage these same-origin assets in a future production release. Warm runs spend most of their time inside the unchanged Demucs inference call.
