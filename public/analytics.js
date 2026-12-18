// Runs before hydration so authentication redirects cannot erase their query first.
(() => {
  const { ga4, clarity } = document.currentScript.dataset;
  const origin = "https://trackvocal.com";
  const paths = ["/", "/about/", "/terms/"];
  const preference = "trackvocal.analytics";
  const googlePreference = "trackvocal.ga4";
  function allowed() {
    try {
      return location.origin === origin && paths.includes(location.pathname) &&
        !location.search && !location.hash && !document.referrer &&
        !document.cookie.split(";").some(item => item.trim() === "tv_session_hint=1") &&
        !/^(1|yes)$/i.test(navigator.doNotTrack || "") && !navigator.globalPrivacyControl;
    } catch { return false; }
  }
  function choice() {
    try {
      const saved = localStorage.getItem(googlePreference);
      return saved ?? (localStorage.getItem(preference) === "session-v2" ? "on" : localStorage.getItem(preference) === null ? null : "off");
    } catch { return "off"; }
  }
  function optedIn() {
    try { return localStorage.getItem(preference) === "session-v2"; }
    catch { return false; }
  }
  if (!allowed()) return;
  let frame;
  let stopped = false;
  const queue = [];
  let ready = false;
  async function startGoogle() {
    if (choice() === "off" || !("credentialless" in HTMLIFrameElement.prototype) || !/^G-[A-Z0-9]+$/.test(ga4 || "")) return;
    const response = await fetch("/api/ga4-permission", {
      method: "HEAD", cache: "no-store", credentials: "same-origin", referrerPolicy: "no-referrer", redirect: "error",
    }).catch(() => null);
    if (stopped || !allowed() || response?.status !== 204 || response.headers.get("X-GA4-Available") !== "1" ||
        !(choice() === "on" || (choice() === null && response.headers.get("X-GA4-Default") === "1"))) return;
    const frameOrigin = "https://shipsite-site-prj-7b4de2fe-73d-vocalremover-ac.wxic2758.workers.dev";
    frame = document.createElement("iframe");
    frame.hidden = true;
    frame.sandbox.add("allow-scripts", "allow-same-origin");
    frame.setAttribute("credentialless", "");
    frame.referrerPolicy = "no-referrer";
    frame.src = frameOrigin + "/usage-frame";
    window.addEventListener("message", e => {
      if (stopped || !allowed() || e.origin !== frameOrigin || e.source !== frame.contentWindow || ready) return;
      if (e.data === "ready") {
        frame.contentWindow.postMessage({ path: location.pathname, id: ga4 }, frameOrigin);
        return;
      }
      if (e.data !== "started") return;
      ready = true;
      for (const name of queue.splice(0)) frame.contentWindow.postMessage(name, frameOrigin);
    });
    window.addEventListener("trackvocal-usage", e => {
      if (stopped || !allowed() || !optedIn() || !["task_start", "task_complete", "export", "plan_prompt", "plan_interest"].includes(e.detail)) return;
      if (ready) frame.contentWindow.postMessage(e.detail, frameOrigin);
      else queue.push(e.detail);
    });
    document.documentElement.append(frame);
  }
  // The legal page contains only static public copy, without uploads, forms or accounts.
  void startGoogle();
  if (optedIn() && location.pathname === "/terms/" && /^[a-z0-9]+$/.test(clarity || "")) {
    window.clarity = function () { (window.clarity.q ||= []).push(arguments); };
    window.clarity("consentv2", { analytics_Storage: "denied", ad_Storage: "denied" });
    const tag = document.createElement("script");
    // Mark the extra head script explicitly async so React skips it during hydration.
    tag.async = true;
    tag.src = "https://www.clarity.ms/tag/" + clarity;
    tag.referrerPolicy = "no-referrer";
    document.head.append(tag);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    queue.length = 0;
    frame?.remove();
  }
  function refresh(e) {
    if (choice() === "off" || !allowed()) stop();
    if (window.clarity && (!allowed() || !optedIn())) location.reload();
  }
  window.addEventListener("storage", refresh);
  window.addEventListener("trackvocal-consent", refresh);
  window.addEventListener("hashchange", refresh);
  window.addEventListener("popstate", refresh);
  window.addEventListener("focus", refresh);
  window.cookieStore?.addEventListener("change", refresh);
  window.addEventListener("pageshow", e => { if (e.persisted) stop(); });
})();
