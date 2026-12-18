import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script = readFileSync(new URL("../public/analytics.js", import.meta.url), "utf8");
async function visit(path = "/", options = {}) {
  const nodes = [];
  const handlers = {};
  const document = {
    currentScript: { dataset: { ga4: "G-TEST", clarity: "testing" } },
    cookie: options.cookie || "", referrer: options.referrer || "",
    createElement: () => ({ sandbox: { add() {} }, setAttribute() {}, contentWindow: {} }),
    documentElement: { append: node => nodes.push(node) }, head: { append: node => nodes.push(node) },
  };
  vm.runInNewContext(script, {
    HTMLIFrameElement: { prototype: options.unsupported ? {} : { credentialless: true } },
    document, location: new URL(path, options.origin || "https://trackvocal.com"),
    navigator: options.navigator || {},
    localStorage: { getItem: key => key === 'trackvocal.analytics' ? options.preference ?? null : null },
    fetch: async () => new Response(null, { status: 204, headers: {
      'X-GA4-Available': options.serverBlocked ? '0' : '1',
      'X-GA4-Default': options.regionRequiresConsent ? '0' : '1',
    } }),
    window: { addEventListener: (name, fn) => { handlers[name] = fn; } },
  });
  await new Promise(resolve => setImmediate(resolve));
  return { nodes, handlers };
}

test("default GA4 is limited to eligible anonymous visitors on a clean public production URL", async () => {
  for (const path of ["/contact/", "/api/auth/google/callback?code=private", "/privacy/", "/profile/", "/pricing/", "/?authError=denied", "/#private"]) {
    assert.equal((await visit(path, { preference: "session-v2" })).nodes.length, 0);
  }
  for (const options of [{ preference: "allow" }, { unsupported: true }, { preference: null, regionRequiresConsent: true },
    { preference: "deny" }, { serverBlocked: true }, { origin: "https://preview.example" },
    { cookie: "tv_session_hint=1" }, { navigator: { globalPrivacyControl: true } },
    { navigator: { doNotTrack: "1" } }, { referrer: "https://example.com/private" }]) {
    assert.equal((await visit("/", { preference: "session-v2", ...options })).nodes.length, 0);
  }
  const firstVisit = await visit("/terms/");
  assert.equal(firstVisit.nodes.length, 1);
  assert.match(firstVisit.nodes[0].src, /\/usage-frame$/);
});

test("only allowlisted core events enter the frame and only opted-in public terms loads Clarity", async () => {
  const { nodes, handlers } = await visit("/", { preference: "session-v2" });
  assert.equal(nodes.length, 1);
  const sent = [];
  nodes[0].contentWindow.postMessage = value => sent.push(value);
  handlers["trackvocal-usage"]({ detail: "task_start" });
  handlers.message({ source: nodes[0].contentWindow, origin: new URL(nodes[0].src).origin, data: "ready" });
  handlers.message({ source: nodes[0].contentWindow, origin: new URL(nodes[0].src).origin, data: "started" });
  for (const detail of ["task_complete", "plan_prompt", "plan_interest", "purchase", { filename: "private.wav" }, "private@example.test", "export"]) {
    handlers["trackvocal-usage"]({ detail });
  }
  assert.equal(sent.shift().path, "/");
  assert.deepEqual(sent, ["task_start", "task_complete", "plan_prompt", "plan_interest", "export"]);
  const clarity = (await visit("/terms/", { preference: "session-v2" })).nodes[0];
  assert.equal(clarity.src, "https://www.clarity.ms/tag/testing");
  assert.equal(clarity.async, true);
});

test("the frame applies consent and canonical page defaults before initialization", async () => {
  const origin = "https://trackvocal.com";
  const frameScript = readFileSync(new URL("../public/analytics-frame.js", import.meta.url), "utf8");
  let message;
  const parent = { postMessage() {} };
  const loaded = [];
  let probe = null;
  const cookieStore = {
    async set(cookie) { probe = cookie.expires === 0 ? null : { ...cookie, secure: true }; },
    async get() { return probe; },
  };
  const window = { cookieStore, credentialless: true, isSecureContext: true, addEventListener: (_, handler) => { message = handler; } };
  const document = {
    createElement: () => ({}),
    head: { append: node => loaded.push(node.src) },
  };
  vm.runInNewContext(frameScript, { window, parent, document });
  const data = { id: "G-TEST", path: "/about/" };
  message({ origin: "https://preview.example", source: parent, data });
  assert.equal(loaded.length, 0);
  await message({ origin, source: parent, data });
  assert.deepEqual(Array.from(window.dataLayer, command => command[0]), ["consent", "consent", "set", "js", "config", "event"]);
  const [consent, update, defaults, , destination, event] = window.dataLayer;
  assert.equal(consent[1], "default");
  for (const key of ["analytics_storage", "ad_storage", "ad_user_data", "ad_personalization"]) {
    assert.equal(consent[2][key], "denied");
  }
  assert.deepEqual(Object.keys(update[2]), ["analytics_storage"]);
  assert.equal(update[2].analytics_storage, "granted");
  assert.equal(defaults[1].cookie_domain, "none");
  assert.equal(defaults[1].cookie_expires, 0);
  assert.equal(defaults[1].cookie_flags, "SameSite=None;Secure;Partitioned");
  assert.equal(defaults[1].page_location, origin + "/about/");
  assert.equal(defaults[1].page_referrer, "");
  assert.equal(defaults[1].send_page_view, false);
  assert.equal(destination[1], data.id);
  assert.equal(event[1], "page_view");
  assert.deepEqual(loaded, ["https://www.googletagmanager.com/gtag/js?id=G-TEST"]);
});
