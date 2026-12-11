import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const script = readFileSync(new URL("../public/analytics.js", import.meta.url), "utf8");
function visit(path = "/", options = {}) {
  const nodes = [];
  const handlers = {};
  const document = {
    currentScript: { dataset: { ga4: "G-TEST", clarity: "testing" } },
    cookie: options.cookie || "", referrer: options.referrer || "",
    createElement: () => ({ sandbox: { add() {} }, setAttribute() {}, contentWindow: {} }),
    documentElement: { append: node => nodes.push(node) }, head: { append: node => nodes.push(node) },
  };
  vm.runInNewContext(script, {
    document, location: new URL(path, options.origin || "https://trackvocal.com"),
    navigator: options.navigator || {}, localStorage: { getItem: () => options.preference },
    window: { addEventListener: (name, fn) => { handlers[name] = fn; } },
  });
  return { nodes, handlers };
}

test("analytics requires an opted-in anonymous visitor on a clean public production URL", () => {
  for (const path of ["/contact/", "/api/auth/google/callback?code=private", "/privacy/", "/profile/", "/pricing/", "/?authError=denied", "/#private"]) {
    assert.equal(visit(path, { preference: "allow" }).nodes.length, 0);
  }
  for (const options of [{ preference: null }, { preference: "deny" }, { origin: "https://preview.example" },
    { cookie: "tv_session_hint=1" }, { navigator: { globalPrivacyControl: true } },
    { navigator: { doNotTrack: "1" } }, { referrer: "https://example.com/private" }]) {
    assert.equal(visit("/", { preference: "allow", ...options }).nodes.length, 0);
  }
});

test("only allowlisted core events enter the frame and only public terms loads Clarity", () => {
  const { nodes, handlers } = visit("/", { preference: "allow" });
  assert.equal(nodes.length, 1);
  const sent = [];
  nodes[0].contentWindow.postMessage = value => sent.push(value);
  handlers["trackvocal-usage"]({ detail: "task_start" });
  handlers.message({ source: nodes[0].contentWindow, origin: new URL(nodes[0].src).origin, data: "ready" });
  for (const detail of ["task_complete", { filename: "private.wav" }, "private@example.test", "export"]) {
    handlers["trackvocal-usage"]({ detail });
  }
  assert.equal(sent.shift().path, "/");
  assert.deepEqual(sent, ["task_start", "task_complete", "export"]);
  assert.equal(visit("/terms/", { preference: "allow" }).nodes[1].src, "https://www.clarity.ms/tag/testing");
});
