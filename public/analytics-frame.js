(() => {
  const { id, path } = document.currentScript.dataset;
  if (parent === window || !/^G-[A-Z0-9]+$/.test(id) || !["/", "/about/", "/terms/"].includes(path)) return;
  const origin = "https://trackvocal.com";
  window.dataLayer = [];
  function gtag() { window.dataLayer.push(arguments); }
  gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied",
    ad_user_data: "denied", ad_personalization: "denied" });
  gtag("js", new Date());
  gtag("config", id, { send_page_view: false, page_location: origin + path,
    page_title: "TrackVocal", page_referrer: "", allow_google_signals: false,
    allow_ad_personalization_signals: false, ignore_referrer: true });
  gtag("event", "page_view");
  window.addEventListener("message", e => {
    if (e.source === parent && e.origin === origin && ["task_start", "task_complete", "export"].includes(e.data)) {
      gtag("event", e.data);
    }
  });
  const tag = document.createElement("script");
  tag.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
  document.head.append(tag);
  parent.postMessage("ready", origin);
})();
