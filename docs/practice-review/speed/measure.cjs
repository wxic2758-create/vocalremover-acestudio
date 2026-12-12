// Run from the repository root with Playwright and Chrome installed.
// Only the bundled CC BY recording and its two local WAV derivatives are used.
const { chromium } = require("playwright");
const browser = () => chromium.launch({ channel: "chrome", headless: true });
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
const origin = "https://trackvocal-practice-3eeea76a.wxic2758.workers.dev";
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");
const dir = fs.mkdtempSync(
  join(require("node:os").tmpdir(), "trackvocal-check-"),
);
console.log("Local measurements", dir);
const samples = process.argv.slice(2);
if (!samples.length) samples.push("test", "mp3", "test", "test", "mp3", "mp3");
for (const sample of new Set(samples)) {
  assert(["test", "mp3", "long"].includes(sample));
  if (sample !== "mp3")
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-i",
      "public/examples/think.mp3",
      ...(sample === "long"
        ? ["-af", "aloop=loop=2:size=529200", "-t", "30"]
        : ["-t", "4"]),
      "-ar",
      "44100",
      "-ac",
      "2",
      join(dir, sample + ".wav"),
    ]);
}
const tag = "measure";
async function test(sample, i) {
  const b = await browser();
  try {
    const p = await b.newPage({
      viewport: { width: 1440, height: 900 },
      locale: "en-US",
    });
    const btn = (name) => p.getByRole("button", { name, exact: true });
    let req = [],
      marks = [],
      errs = [];
    p.on("pageerror", (e) => errs.push(String(e)));
    p.on("console", (m) => {
      if (m.text().startsWith("BENCH"))
        marks.push(JSON.parse(m.text().slice(5)));
      else if (["error", "warning"].includes(m.type()))
        console.log(m.text().slice(0, 180));
    });
    p.context().on("request", (r) => {
      if (/^https?:/.test(r.url())) {
        assert(r.url().startsWith(origin + "/") && r.method() === "GET");
        req.push(new URL(r.url()).pathname);
      }
    });
    p.on("worker", async (w) => {
      try {
        await w.evaluate(() => {
          const stamp = (k, v) =>
            console.log(
              "BENCH" +
                JSON.stringify([
                  k,
                  performance.timeOrigin + performance.now(),
                  v,
                ]),
            );
          // Local timing probe only. Keep all responses, caching, buffers and model calls intact.
          if (typeof prepareEngine !== "function") return;
          const prep = prepareEngine;
          prepareEngine = function (...args) {
            stamp(
              "prep",
              performance
                .getEntriesByType("resource")
                .map((r) => [
                  new URL(r.name).pathname,
                  performance.timeOrigin + r.startTime,
                  performance.timeOrigin + r.responseEnd,
                  r.transferSize,
                  r.encodedBodySize,
                  r.nextHopProtocol,
                ]),
            );
            const res = prep(...args);
            const e = args[0],
              demix = e._modelDemixSegment;
            e._modelDemixSegment = function (...a) {
              stamp("infer");
              const r = demix(...a);
              if (r?.then)
                return r.then((v) => {
                  stamp("inferred", e.HEAPU8.byteLength);
                  return v;
                });
              stamp("inferred", e.HEAPU8.byteLength);
              return r;
            };
            return res;
          };
          const originalWav = wav;
          wav = function (...args) {
            stamp("wav");
            return originalWav(...args);
          };
        });
      } catch (e) {
        console.log("hook", e.message.slice(0, 100));
      }
    });
    await p.addInitScript(() => {
      window.events = [];
      const mark = (e, x) =>
        events.push([e, performance.timeOrigin + performance.now(), x]);
      document.addEventListener(
        "change",
        (e) => {
          if (e.target.id === "song-input") mark("choose");
        },
        true,
      );
      document.addEventListener(
        "click",
        (e) => {
          if (e.target.closest("[data-operation=split-song]")) mark("start");
        },
        true,
      );
      const decode = OfflineAudioContext.prototype.decodeAudioData;
      OfflineAudioContext.prototype.decodeAudioData = function (...a) {
        mark("decode");
        return decode.apply(this, a).then((r) => {
          mark("decoded", r.length);
          return r;
        });
      };
      const W = Worker;
      window.Worker = class extends W {
        constructor(...a) {
          super(...a);
          mark("worker");
          this.addEventListener("message", ({ data: d }) => {
            if (d.stage) mark(d.stage, [d.ready, d.fromCache]);
            else if (d.msg === "PROGRESS_UPDATE") mark("progress", d.data);
            else if (
              d.msg === "WASM_LOG" &&
              /offset|segment_samples/.test(d.data)
            )
              mark("log", d.data);
          });
        }
      };
      new MutationObserver(() => {
        if (
          document.querySelector("[data-state=success]") &&
          document.querySelectorAll("#tool a[download]").length >= 2 &&
          !events.some((x) => x[0] === "ready")
        )
          mark("ready");
      }).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-state"],
      });
    });
    const res = await p.goto(origin);
    assert.equal(res.status(), 200);
    await p.waitForLoadState("networkidle");
    const env = await p.evaluate(() => ({
      hw: navigator.hardwareConcurrency,
      mem: navigator.deviceMemory,
      pre: performance.now(),
      transfer: [
        ...performance.getEntriesByType("navigation"),
        ...performance.getEntriesByType("resource"),
      ].reduce((s, r) => s + r.transferSize, 0),
    }));
    assert(!req.some((u) => u.includes("audio-engine")));
    console.log(new Date().toISOString(), tag, i, sample, b.version(), env);
    for (const mode of ["cold", "warm"]) {
      const startReq = req.length;
      await p.evaluate(() => (window.events = []));
      marks = [];
      await p
        .locator("#song-input")
        .setInputFiles(
          sample === "mp3"
            ? "public/examples/think.mp3"
            : dir + "/" + sample + ".wav",
        );
      await btn("Separate tracks").click();
      await p.waitForSelector("[data-state=success],[data-state=error]", {
        timeout: 600000,
      });
      if (await p.locator("#tool [role=alert]").count())
        throw Error(await p.locator("#tool [role=alert]").first().innerText());
      const events = await p.evaluate(() => window.events),
        t = events[0][1];
      assert(events.some((e) => e[0] === "ready"));
      assert.deepEqual(errs, []);
      const hashes = [];
      for (const k of ["vocals", "instrumental"]) {
        const [d] = await Promise.all([
          p.waitForEvent("download"),
          p.getByRole("link", { name: "Download " + k + " WAV" }).click(),
        ]);
        const a = fs.readFileSync(await d.path());
        assert.equal(a.readUInt32LE(24), 44100);
        assert.equal(a.readUInt16LE(34), 16);
        assert.equal(a.readUInt16LE(22), 2);
        assert(a.some((v, i) => i > 44 && v));
        hashes.push([
          (a.length - 44) / 4,
          crypto.createHash("sha256").update(a.subarray(44)).digest("hex"),
        ]);
      }
      await btn("Play mix").click();
      await p.waitForTimeout(350);
      assert(
        Number(
          await p
            .getByRole("slider", { name: "Playback position" })
            .inputValue(),
        ) > 0,
      );
      await btn("Pause").click();
      const data = {
        tag,
        i,
        sample,
        mode,
        env,
        version: b.version(),
        requests: req.slice(startReq),
        events,
        marks,
        hashes,
        errs,
      };
      fs.appendFileSync(
        dir + "/" + tag + ".jsonl",
        JSON.stringify(data) + "\n",
      );
      console.log(
        mode,
        events
          .filter((e) => !["progress", "loading", "log"].includes(e[0]))
          .map(([k, m]) => k + "=" + ((m - t) / 1000).toFixed(3))
          .join(" "),
        marks.map(([k, m]) => k + "=" + ((m - t) / 1000).toFixed(3)).join(" "),
        hashes,
        errs,
      );
      await btn("Clear session").click();
    }
  } finally {
    await b.close();
  }
}
(async () => {
  for (let i = 0; i < samples.length; i++) await test(samples[i], i);
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
