import { events as recordConversion } from './backend/conversion.mjs';
// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
const cspManifestCache = new WeakMap();

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  if (status !== 200 && status !== 304) return null;
  const immutable = pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")
    || /^\/audio-engine\/weights-[0-9a-f]{12}\/\d+\.bin$/.test(pathname);
  return immutable ? "public, max-age=31536000, immutable" : null;
}

import { contact } from './backend/contact.mjs';
import { auth } from './backend/auth.mjs';
import { billing } from './backend/billing/index.mjs';
import { ga4Permission } from './lib/ga4-permission.mjs';

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === '/api/_site/events') return recordConversion(request,env);
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    const url = new URL(request.url);
    if (url.origin === 'https://trackvocal.com' && url.pathname === '/api/clarity-permission' &&
        !url.search && request.method === 'HEAD' && env.SHIPSITE_ENVIRONMENT === 'production') {
      const { available, defaultAllowed } = ga4Permission(request);
      return new Response(null, { status: available ? 204 : 404, headers: {
        'Cache-Control': 'private, no-store',
        'X-Clarity-Region': available && defaultAllowed ? 'default' : 'consent',
      } });
    }
    if (url.origin === 'https://trackvocal.com' && url.pathname === '/api/ga4-permission' &&
        !url.search && request.method === 'HEAD' && env.SHIPSITE_ENVIRONMENT === 'production') {
      const { available, defaultAllowed } = ga4Permission(request);
      const signedIn = /(?:^|;\s*)(?:__Host-)?tv_session(?:_hint)?=/.test(request.headers.get('Cookie') || '');
      return new Response(null, { status: 204, headers: {
        'Cache-Control': 'private, no-store',
        'X-GA4-Available': available && !signedIn ? '1' : '0',
        'X-GA4-Default': defaultAllowed && !signedIn ? '1' : '0',
      } });
    }
    if (url.hostname.toLowerCase() === "www.trackvocal.com") {
      return new Response(null, {
        status: httpsRedirectStatus(request.method),
        headers: {
          Location: `https://trackvocal.com${url.pathname}${url.search}`,
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
    const usageOrigin = "https://shipsite-site-prj-7b4de2fe-73d-vocalremover-ac.wxic2758.workers.dev";
    if (url.pathname === "/usage-frame" && url.origin === usageOrigin && !url.search && request.method === "GET") {
      return new Response('<!doctype html><html lang="en"><meta charset="utf-8"><title>TrackVocal</title><script src="/analytics-frame.js"></script></html>', {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": "default-src 'none'; script-src 'self' https://www.googletagmanager.com; connect-src https://*.google-analytics.com; img-src https://*.google-analytics.com; frame-ancestors https://trackvocal.com; base-uri 'none'; form-action 'none'",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Robots-Tag": "noindex, nofollow",
          "X-Content-Type-Options": "nosniff",
          "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
        },
      });
    }
    const refundAlias = (url.pathname === "/refund" || url.pathname === "/refund/") &&
      (request.method === "GET" || request.method === "HEAD");
    const response = refundAlias
      ? Response.redirect(new URL(`/terms/${url.search}#refund`, url.origin), 308)
      : url.pathname === '/api/_site/contact' ? await contact(request, env)
        : url.pathname.startsWith('/api/auth/') ? await auth(request, env)
          : url.pathname === "/api/plans" || url.pathname.startsWith("/api/billing/") ?
            await billing(request, env.TV_WAFFO_MODE === "test" ? {} : env)
            : await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    const html = headers.get("Content-Type").toLowerCase().startsWith("text/html");
    const api = url.pathname === "/api" || url.pathname.startsWith("/api/");
    const errorReturn = url.searchParams.has("authError") ||
      url.searchParams.has("autocheckout") ||
      ((url.pathname === "/pricing" || url.pathname === "/pricing/") && url.searchParams.has("checkout"));
    if (errorReturn) headers.set("Cache-Control", "private, no-store");
    if (preview || env.SHIPSITE_ENVIRONMENT === "billing-test" || api || errorReturn ||
        (html && url.hostname !== "trackvocal.com")) {
      headers.set("X-Robots-Tag", "noindex, nofollow");
    }
    if (!preview && html) {
      // Keep the CDN from adding its automatic analytics beacon outside the site's consent flow.
      headers.append("Cache-Control", "no-transform");
    }
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com ${usageOrigin}/usage-frame; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    if (env.TV_WAFFO_MODE && headers.get("Content-Type")?.startsWith("text/html"))
      headers.set("Content-Security-Policy", headers.get("Content-Security-Policy") + " https://pancake.waffo.ai https://checkout.waffo.ai");
    headers.set("Referrer-Policy", url.hostname === "trackvocal.com" || env.SHIPSITE_ENVIRONMENT === "billing-test" ? "no-referrer" : referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const status = permanentRedirectStatus(response.status);
    // Serve the same public HTML bytes compressed at the origin. Keep
    // no-transform intact so intermediaries cannot inject a beacon.
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD") &&
        (status === 304 || (status === 200 && headers.get("Content-Type")?.startsWith("text/html"))) &&
        !headers.has("Content-Encoding") && !headers.has("Content-Range")) {
      headers.append("Vary", "Accept-Encoding");
      const accepted = request.cf?.clientAcceptEncoding ?? request.headers.get("Accept-Encoding") ?? "";
      // A single weak validator covers the identity and gzip representations.
      const tag = headers.get("ETag");
      if (tag?.startsWith('"')) headers.set("ETag", "W/" + tag);
      if (status === 200 && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(accepted)) {
        headers.delete("Content-Length");
        headers.set("Content-Encoding", "gzip");
        const compressed = response.body?.pipeThrough(new CompressionStream("gzip")) ?? null;
        return new Response(compressed, { status, headers, encodeBody: "manual" });
      }
    }
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
