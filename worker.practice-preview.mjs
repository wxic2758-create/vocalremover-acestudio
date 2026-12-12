// Dedicated, static-only rehearsal. Never bind production services here.
import site from "./worker.mjs";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!["GET", "HEAD"].includes(request.method) || pathname.startsWith("/api/") || pathname === "/usage-frame") {
      return new Response(null, { status: 404, headers: { "X-Robots-Tag": "noindex, nofollow" } });
    }
    const response = await site.fetch(request, { ASSETS: env.ASSETS, SHIPSITE_ENVIRONMENT: "preview" });
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    headers.append("Cache-Control", "no-transform");
    headers.set("Content-Security-Policy", "base-uri 'self'; object-src 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:");
    return new Response(response.body, { status: response.status, headers });
  },
};
