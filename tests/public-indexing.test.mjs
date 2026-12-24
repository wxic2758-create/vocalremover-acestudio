import assert from "node:assert/strict";
import test from "node:test";
import worker from "../worker.mjs";

const origin = "https://trackvocal.com";
const ASSETS = {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/audio-looper") {
      url.pathname += "/";
      return Response.redirect(url, 307);
    }
    return new Response(request.method === "HEAD" ? null : "public page", {
      headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=0" },
    });
  },
};

function request(path, method = "GET", base = origin, environment = "production") {
  return worker.fetch(new Request(new URL(path, base), { method }), {
    ASSETS,
    SHIPSITE_ENVIRONMENT: environment,
  });
}

test("public pages on the canonical host have no noindex response header", async () => {
  for (const path of ["/about/", "/contact/", "/audio-looper/?utm_source=example", "/pricing/"]) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Robots-Tag"), null);
    assert.match(response.headers.get("Cache-Control"), /no-transform/);
  }
  for (const environment of ["preview", "billing-test"]) {
    const response = await request("/contact/", "GET", origin, environment);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow");
  }
  const alternate = await request("/about/", "GET", "https://example.workers.dev");
  assert.equal(alternate.headers.get("X-Robots-Tag"), "noindex, nofollow");
});

test("auth endpoints and error return URLs remain excluded and uncached", async () => {
  for (const [path, status] of [
    ["/api/auth/google/start", 302],
    ["/api/auth/google/callback", 302],
    ["/api/auth/config", 200],
    ["/?authError=cancelled", 200],
    ["/pricing/?checkout=unavailable", 200],
    ["/pricing/?autocheckout=yearly", 200],
  ]) {
    const response = await request(path);
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex, nofollow", path);
    assert.match(response.headers.get("Cache-Control"), /no-store/, path);
  }
});

test("public aliases redirect permanently and preserve query parameters", async () => {
  for (const method of ["GET", "HEAD"]) {
    for (const [path, target] of [
      ["/audio-looper?utm_source=example", "/audio-looper/?utm_source=example"],
      ["/refund?from=support", "/terms/?from=support#refund"],
      ["/refund/?from=support", "/terms/?from=support#refund"],
    ]) {
      const response = await request(path, method);
      assert.equal(response.status, 308);
      assert.equal(response.headers.get("Location"), origin + target);
    }
  }
  const insecure = await request("/contact/", "GET", "http://trackvocal.com");
  assert.equal(insecure.status, 301);
  assert.equal(insecure.headers.get("Location"), origin + "/contact/");
  const insecurePost = await request("/api/_site/contact", "POST", "http://trackvocal.com");
  assert.equal(insecurePost.status, 308);
  assert.equal(insecurePost.headers.get("Location"), origin + "/api/_site/contact");
});
