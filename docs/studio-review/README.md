# TrackVocal studio preview

[Open the isolated studio](https://trackvocal-studio-pr3.wxic2758.workers.dev/). Choose **Use practice clip**, select **Remove vocals** or **Extract vocals**, then press **Separate tracks**. The five-second input contains an original eSpeak-NG spoken phrase and generated stereo tones. The browser generates both outputs from the MP3 on demand. A first run needs an internet connection for the model.

See the [follow-up cold/warm measurements, screenshots and regression results](performance.md) for the current preview. The initial review below records the first preview version.

## Initial interaction review

| Before | After | Why |
| --- | --- | --- |
| A large introductory illustration and a second CTA preceded the file control. | The opening screen presents the mode, file picker and limits together. The desktop photograph comes from TrackVocal's existing assets. | Users can start with a recording and see what their browser will process. |
| Both results had separate play buttons. | A shared Web Audio clock starts all three buffers at the same sample offset. The selected stem starts soloed. | Switching to the source or adjusting either stem keeps the listener on the same phrase. |
| The file picker supplied little feedback. | The session shows the filename, size, model transfer, inference progress, errors, retry, cancel and reset. | Each stage has a visible outcome and recovery action. |
| Explanatory copy repeated the same split across the page. | One canonical tool covers vocal removal, acapella extraction, instrumental preparation and karaoke practice. | The shared engine has two distinct audition defaults. The rehearsal mix and each isolated WAV have separate purposes. |

The interaction research covered Mubert’s public [Vocal Remover](https://mubert.com/render/tools/vocal-remover), [Stem Splitter](https://mubert.com/render/tools/stem-splitter) and [Track Editor](https://mubert.com/render/track-editor). The first two expose input intent before selection. The editor describes arrangement changes for music generated on Mubert. Research used public pages without competing-service accounts, audio submissions or copied assets.

## Evidence

| Surface | Before | Preview |
| --- | --- | --- |
| Desktop, 1440 × 900 | [Production](before-1440.png) | [Studio](after-1440.png) · [Mixer](mixer-1440.png) |
| Mobile viewport, 390 × 844 | [Production](before-390.png) | [Studio](after-390.png) · [Mixer](mixer-390.png) |
| Existing account localization | | [German](account-de-390.png) · [Arabic RTL](account-rtl-390.png) |

Chrome drove the public preview with original synthetic audio. One WAV fixture mixed a synthesized speaking voice and stereo tones. Both downloads contained 220,500 stereo PCM16 frames at 44,100 Hz, exactly five seconds each. Their RMS amplitudes were 0.07434 for vocals and 0.12389 for accompaniment. Cross-correlation of their sum with the input peaked at zero frame offset over the tested ±12-frame window. The summed-stem RMS error was 1.55% of source RMS on this fixture. These measurements describe alignment and reconstruction for that recording.

On the first public preview, the built-in practice clip completed from a fresh browser in 302 seconds on this connection, including first-use model transfer. All observed model requests went to the preview origin. Both downloaded WAVs contained 220,500 aligned frames. Comparing the outputs to the separately synthesized sources yielded a vocal-to-voice correlation of 0.9892 and instrumental-to-backing correlation of 0.9973. The cross-correlations with the opposite sources were 0.0066 and 0.0154. These figures apply to this synthetic clip.

The browser checks covered file selection and drag/drop, empty and unsupported files, decoder rejection, oversized input, long filenames, cancellation and immediate retry. Chrome’s actual gain nodes were sampled during playback. Vocal solo produced gains of 0/1/0 for backing/voice/original, source comparison produced 0/0/1, and fader plus mute adjustments produced 0.01/0/0. All three sources received identical start times and offsets after play and keyboard seek. Both WAV downloads came from browser download events. Changing files removed the previous mixer.

The first preview used the existing 36-language account control. German and Arabic account text fit the 390px layout, with RTL applied to the Arabic control. Browser navigation covered home, about, pricing, terms, privacy, contact and the refund redirect. Each resolved to its production canonical with one H1 and a preview noindex header. The keyboard skip link was the first tab stop. Preview navigation and the desktop audio flow produced zero GA4 or Clarity requests.

A failure-injection run against the original single-file model delivery rejected the model request once. Retry made a fresh GET, finished the real inference and returned playable results. Clearing the playing session revoked both export URLs. On this run the 84 MB transfer took about 173 seconds while several tests shared the connection. Inference then reported real progress from 0 to 1 over about 15 seconds. These times are observations on this machine. A separate 390px WebKit iPhone 13 profile opened the example, decoded it, entered model loading and cancelled successfully.

The mobile Chrome test dragged a long-named synthetic MP3 into the studio, double-clicked the start action, reached the mixer with its instrumental solo active, played it and cleared the session. A 301-second WAV and a four-channel WAV both triggered the documented input limit.

## Engine and deployment

The existing WASM engine runs HTDemucs locally. It estimates drums, bass, other and vocals internally. The tool exports two files by combining the three accompaniment sources. File selection accepts MP3 and PCM WAV. One mono or stereo recording is limited to five minutes and 80 MiB, with memory and processing time dependent on the device. First use retrieves the pinned 83,994,361-byte model and verifies its SHA-256. The isolated preview serves six losslessly packed, immutable fragments from its own static assets. Standard builds retain the existing model-provider URL. Audio stays in the browser. Separate instrument exports, pitch/tempo editing and cloud inference remain outside the studio.

The isolated Worker has a static assets binding and a preview environment flag. Its configuration declares zero routes and has no database, OAuth secrets or observability binding. Preview HTML omits the analytics bootstrap. A separate local production build verified the expected analytics IDs on home, about and terms, and their absence on privacy, contact and pricing. The authentication regression suite and the 36-locale account-copy check pass. OAuth availability in this preview is deliberately disabled. Mobile evidence uses viewport and touch emulation on this machine.

Rebuild the dedicated preview with `NEXT_PUBLIC_STUDIO_PREVIEW=1 npm run build` and `node scripts/stage-studio-model.mjs`, then deploy with `npx wrangler deploy -c wrangler.studio-preview.toml`. The staging script also accepts a local copy of the pinned weights and verifies the same digest. The chunks live in the ignored build directory. The license and model provenance ship under `/audio-engine/`. The model publisher identifies the converted weights as MIT. [Model card](https://huggingface.co/datasets/Retrobear/demucs.cpp)

The [audio tools and inner-page report](pages.md) covers the subsequent Acapella Extractor, Karaoke Maker, support pages, navigation and isolated four-source experiment.
