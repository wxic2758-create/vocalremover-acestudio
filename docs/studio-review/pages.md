# Audio tools and supporting pages

[Open the isolated preview](https://trackvocal-studio-pr3.wxic2758.workers.dev/). The performance checkpoint was commit `00754a9`. The expanded preview is Worker version `d1099e04-2667-40da-b47d-fe655a9e0dd9` with static assets, a preview flag and no production route or database binding. The two new tool pages reuse the same worker, model cache, playback transport and WAV exporters.

| Page | Experience | Browser captures |
| --- | --- | --- |
| [Vocal Remover](https://trackvocal-studio-pr3.wxic2758.workers.dev/) | Start with the backing soloed. The Audio tools link opens the three-entry directory. | [Desktop](pages/home-1440.png) · [Mobile](pages/home-390.png) |
| [Acapella Extractor](https://trackvocal-studio-pr3.wxic2758.workers.dev/acapella-extractor/) | Extract is selected on arrival. Listen to the vocal entrance in the spoken example, compare the original and download the isolated vocal. | [Desktop](pages/acapella-extractor-1440.png) · [Mobile](pages/acapella-extractor-390.png) · [Mixer](pages/acapella-extractor-mixer.png) |
| [Karaoke Maker](https://trackvocal-studio-pr3.wxic2758.workers.dev/karaoke-maker/) | Remove starts with accompaniment soloed. Lower the vocal fader and release the instrumental solo for a guide. WAV downloads retain the full isolated signals. | [Desktop](pages/karaoke-maker-1440.png) · [Mobile](pages/karaoke-maker-390.png) · [Mixer](pages/karaoke-maker-mixer.png) |
| [About](https://trackvocal-studio-pr3.wxic2758.workers.dev/about/) | Local processing, supported files, first-use model and a chorus listening check. | [Desktop](pages/about-1440.png) · [Mobile](pages/about-390.png) |
| [Pricing](https://trackvocal-studio-pr3.wxic2758.workers.dev/pricing/) | Free studio available now. Rehearsal and Setlist retain their planned prices, allowances and coming-soon status. | [Desktop](pages/pricing-1440.png) · [Mobile](pages/pricing-390.png) |
| [Help and contact](https://trackvocal-studio-pr3.wxic2758.workers.dev/contact/) | Troubleshooting before the reply-email form. The preview disables delivery; production retains the existing handler and validation. | [Desktop](pages/contact-1440.png) · [Mobile](pages/contact-390.png) |
| [Privacy](https://trackvocal-studio-pr3.wxic2758.workers.dev/privacy/) | Model storage, local audio, optional verified Google identity/session and opt-in analytics with withdrawal on the device. | [Desktop](pages/privacy-1440.png) · [Mobile](pages/privacy-390.png) |
| [Terms](https://trackvocal-studio-pr3.wxic2758.workers.dev/terms/) | Shared navigation and readable legal layout. Rights, billing and refund terms preserved, without adding an account control to the analytics-eligible legal page. | [Desktop](pages/terms-1440.png) · [Mobile](pages/terms-390.png) |

## Product research

Mubert gives its extraction and karaoke pages different starting modes. Here, the two pages use distinct audition tasks and the original TrackVocal demo. Moises’s practice player combines muting with looping, tempo and key controls. LALAL separates instrument requests into distinct extraction tasks. Those products’ claims and track counts do not establish quality or capability for this engine. [Mubert Acapella](https://mubert.com/render/tools/acapella-extractor) · [Mubert Karaoke](https://mubert.com/render/tools/karaoke-maker) · [Moises Play](https://moises.ai/products/moises-play/) · [LALAL Stem Splitter](https://www.lalal.ai/stem-splitter/)

## Four-source feasibility

A temporary localhost worker exposed the four stereo float pairs returned by the unmodified HTDemucs WASM call. On the five-second practice clip the same single inference took 14.65 s. Serializing four PCM16 WAVs and measuring their samples took 12.3 ms. Each file contained 220,500 frames and occupied 882,044 bytes. Float RMS for drums, bass, other and vocals was 0.00603, 0.00060, 0.11697 and 0.05829. This fixture has reference voice and backing only. Individual drum and bass quality cannot be established with it.

The WASM linear heap exposed 1,961,033,728 bytes of address space in this run. This measures heap capacity, not resident memory. Four five-minute stereo WAVs at 44.1 kHz would hold approximately 212 MB of PCM alone, before browser decoding, waveform data and the engine. Dedicated four-stem evaluation needs licensed four-source references, timing and memory on physical phones and longer inputs, and per-stem bleed/reconstruction checks. Four-source export remains confined to this experiment.

## Next tools

1. **MP3 → WAV** can reuse browser decoding and a PCM writer. It needs a standalone route with no separation worker or model fetch. Test mono, stereo, sample-rate conversion and longer inputs.
2. **A/B loop practice** fits the current shared clock. It needs two accessible boundaries, synchronized restart and tests for seeking and clicks at the join.
3. **Trim** can reuse WAV serialization once sample-accurate endpoints, duration limits and export behavior are established.
4. **Independent pitch and tempo** need a validated time-stretch/pitch-shift implementation, performance tests and listening comparisons. The current mixer plays at the original pitch and tempo.

## Release checks

Existing legal commitments include seven-day site security logs and deletion of closed support correspondence within 90 days, subject to the stated dispute exception. The repository does not demonstrate that those operational deletions are enforced. The owner should confirm them before release. The verified seven-day OAuth session lifetime is separate. The signed-out public consent rules, existing account implementation, future billing terms and privacy-page preference key are unchanged. A standard production build still fetches the external model; deploying the tested same-origin package would require explicitly adding its staging step.

Visible-browser-surface tests used real headless Chrome at 1440 × 900 and 390 × 844. All eight pages returned HTTP 200, one H1, distinct titles/descriptions, their production-domain canonical, a keyboard-first skip link and a noindex response. The layout fit both widths. Public sitemap entries are Home, Pricing, Acapella and Karaoke. Production currently returns 404 for the two new routes. Instrumental Maker and Stem Splitter remain absent from both deployments.

Chrome navigated from About through the Audio tools directory, ran the five-second practice clip on both new pages, checked the initial solo, played each result and downloaded both WAVs. Every export was byte-identical to the previously verified fixture. The karaoke guide was adjusted and muted during playback. The two route runs reused the existing model cache with zero model fetches, audio POSTs or analytics requests. Mobile touch emulation separately dragged a long-named MP3 into Karaoke, rejected an oversized file, handled a double-click on Separate, played and cleared both export URLs. Chrome also toggled Privacy consent on and off and read back the stored preference. Billing had no checkout controls and the preview support form disabled delivery. No real support message, checkout or OAuth flow was started.

The standard production build and isolated build passed the existing six auth/analytics tests and the 36-locale copy check. Separately, all eight pages’ build artifacts were inspected for matching robots and analytics behavior; legal and support pages contain no account widget. The web editorial scope remains English and existing localized account, consent and model notices remain in place. The initial public test encountered intermittent system-proxy errors while retrieving assets. Final captures used fresh pages with stylesheet and font readiness checks.
