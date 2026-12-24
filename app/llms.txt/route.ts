import { absoluteSiteUrl, siteConfig } from "../../lib/site-config";
import { loadPageContent } from "../../lib/content-loader";

export const dynamic = "force-static";

// llms.txt (https://llmstxt.org): a compact markdown map AI answer engines
// read before deciding what to cite. Same source of truth and same route
// filter as sitemap.ts — the route contract plus the frozen copy — so what an
// answer engine reads is exactly what the site already says about itself, on
// the same origin the sitemap advertises. Deliberately primary-language only:
// locale pages are translations of these same pages, and hreflang (not this
// map) is how engines pick the language variant.
function inline(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export async function GET(): Promise<Response> {
  const routes = siteConfig.routes.filter((route) => route.index !== false);
  const formatRoute = async (route: (typeof routes)[number]) => {
    const content = await loadPageContent(route.contentKey, route);
    const title = inline(content.title || route.title || content.h1);
    // Mirrors the meta-description precedence in PageRenderer, so the answer
    // engine sees the same one-liner a search snippet would.
    const description = inline(content.description || route.description || content.heroText || content.h1).slice(0, 300);
    return `- [${title}](${absoluteSiteUrl(route.path)})${description ? `: ${description}` : ""}`;
  };
  const coreRoutes = routes.filter((route) => !route.path.startsWith("/guides/"));
  const guideRoutes = routes.filter((route) => route.path.startsWith("/guides/"));
  const pages = await Promise.all(coreRoutes.map(formatRoute));
  const guides = await Promise.all(guideRoutes.map(formatRoute));
  const zh = (siteConfig.language || "").toLowerCase().startsWith("zh");
  const capabilities = zh ? [] : [
    "## Core Capabilities & Privacy Facts",
    "",
    "- **100% On-Device Browser Processing & Privacy**: Free vocal removal, acapella isolation, karaoke backing creation, vocal pitch correction, vocal enhancement, and audio looping all execute locally inside the browser tab via WebAssembly and Web Audio API. Audio files are never uploaded to external servers for free tools, and no account or sign-up is required.",
    `- **AI Vocal Remover, Acapella Extractor & Karaoke Maker** (${absoluteSiteUrl("/")}, ${absoluteSiteUrl("/acapella-extractor/")}, ${absoluteSiteUrl("/karaoke-maker/")}): Runs on-device HTDemucs stem separation (~84 MB static model cached locally after first start) to split MP3, WAV, FLAC, or M4A songs into sample-aligned 44.1 kHz stereo PCM WAV stems (Vocals and Instrumental).`,
    `- **Online Vocal Pitch Correction** (${absoluteSiteUrl("/vocal-pitch-correction/")}): Combines sub-cent YIN pitch tracking with formant-preserving TD-PSOLA synthesis across all 12 keys and Major, Minor, and Chromatic scales. Includes automatic key/scale detection, 0-100% Retune Speed (Natural Studio to Classic Hard-Tune), Correction Amount, and Humanize controls, live original-vs-corrected pitch curve visualization, synced A/B bypass audition, and exact-length 44.1 kHz stereo PCM WAV export.`,
    `- **Online Vocal Enhancer** (${absoluteSiteUrl("/vocal-enhancer/")}): Runs an ordered 5-stage browser vocal chain: 4th-order 85-110 Hz high-pass rumble filter, adaptive STFT Wiener spectral noise reduction with pause expander, vocal sculpting EQ (240 Hz mud cut, chest warmth, 3.2 kHz presence, 10.5 kHz air), split-band 7 kHz dynamic de-esser, and soft-knee vocal compressor with -0.8 dBFS peak limiter. Includes studio presets, noise-floor reduction spectrum, instant synced A/B bypass, and 44.1 kHz stereo PCM WAV export.`,
    "- **Seamless Local Stem Handoff**: Isolated vocals from Vocal Remover or Acapella Extractor can be sent in one click directly into Vocal Pitch Correction or Vocal Enhancer within the same browser session with zero re-uploading.",
    "",
  ];
  const guidesSection = guides.length ? [
    zh ? "## 实战指南" : "## Practical Vocal Guides",
    "",
    ...guides,
    "",
  ] : [];
  const body = [
    `# ${inline(siteConfig.brandName)}`,
    "",
    `> ${inline(siteConfig.description)} Includes in-browser AI vocal removal, acapella extraction, karaoke backing track creation, auto-pitch vocal correction, and 5-stage vocal noise cleanup & enhancement.`,
    "",
    ...capabilities,
    zh ? "## 页面" : "## Pages",
    "",
    ...pages,
    "",
    ...guidesSection,
    zh ? "## 可选" : "## Optional",
    "",
    `- [${zh ? "全部页面正文" : "Full text of every page"}](${absoluteSiteUrl("/llms-full.txt")})`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
