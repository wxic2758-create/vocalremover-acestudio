// Runs before hydration so authentication redirects cannot erase their query first.
(() => {
  const { ga4, clarity } = document.currentScript.dataset;
  const origin = "https://trackvocal.com";
  const paths = ["/", "/about/", "/terms/"];
  const preference = "trackvocal.analytics";
  function allowed() {
    try {
      return location.origin === origin && paths.includes(location.pathname) &&
        !location.search && !location.hash && !document.referrer &&
        !document.cookie.split(";").some(item => item.trim() === "tv_session_hint=1") &&
        navigator.doNotTrack !== "1" && !navigator.globalPrivacyControl &&
        localStorage.getItem(preference) === "allow";
    } catch { return false; }
  }
  if (!allowed()) return;
  let frame;
  const queue = [];
  let ready = false;
  if (/^G-[A-Z0-9]+$/.test(ga4 || "")) {
    // Opaque sandbox: the vendor cannot read the parent DOM, files, cookies or storage.
    frame = document.createElement("iframe");
    frame.hidden = true;
    frame.sandbox.add("allow-scripts");
    frame.referrerPolicy = "no-referrer";
    frame.srcdoc = '<meta name="referrer" content="no-referrer"><script src="' + origin +
      '/analytics-frame.js" data-id="' + ga4 + '" data-path="' + location.pathname + '"></script>';
    window.addEventListener("message", e => {
      if (!allowed() || e.source !== frame.contentWindow || e.data !== "ready") return;
      ready = true;
      for (const name of queue.splice(0)) frame.contentWindow.postMessage(name, "*");
    });
    window.addEventListener("trackvocal-usage", e => {
      if (!allowed() || !["task_start", "task_complete", "export"].includes(e.detail)) return;
      if (ready) frame.contentWindow.postMessage(e.detail, "*");
      else queue.push(e.detail);
    });
    document.documentElement.append(frame);
  }
  // The legal page contains only static public copy, without uploads, forms or accounts.
  if (location.pathname === "/terms/" && /^[a-z0-9]+$/.test(clarity || "")) {
    window.clarity = function () { (window.clarity.q ||= []).push(arguments); };
    window.clarity("consentv2", { analytics_Storage: "denied", ad_Storage: "denied" });
    const tag = document.createElement("script");
    tag.src = "https://www.clarity.ms/tag/" + clarity;
    tag.referrerPolicy = "no-referrer";
    document.head.append(tag);
  }
  function refresh() { if (!allowed()) location.reload(); }
  window.addEventListener("storage", refresh);
  window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });
})();
