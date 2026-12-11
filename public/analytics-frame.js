(() => {
  const origin = "https://trackvocal.com";
  if (window === parent) return;
  let active = false;
  window.addEventListener("message", e => {
    if (e.source !== parent || e.origin !== origin) return;
    if (active) {
      if (["task_start", "task_complete", "export"].includes(e.data)) gtag("event", e.data);
      return;
    }
    if (!e.data || !/^G-[A-Z0-9]+$/.test(e.data.id) || !["/", "/about/", "/terms/"].includes(e.data.path)) return;
    active = true;
    start(e.data.id, e.data.path);
  });
  parent.postMessage("ready", origin);
  window.dataLayer = [];
  function gtag() { window.dataLayer.push(arguments); }
  function start(id, path) {
    gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied",
      ad_user_data: "denied", ad_personalization: "denied" });
    // The Google tag also initializes its linked destination as it loads.
    // Set shared page metadata before either destination can emit a page view.
    gtag("set", { send_page_view: false, page_location: origin + path,
      content_group: path === "/" ? "home" : path.split("/")[1],
      page_title: "TrackVocal", page_referrer: "", allow_google_signals: false,
      allow_ad_personalization_signals: false, ignore_referrer: true });
    gtag("js", new Date());
    gtag("config", id);
    gtag("event", "page_view");
    const tag = document.createElement("script");
    tag.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
    document.head.append(tag);
  }
})();
