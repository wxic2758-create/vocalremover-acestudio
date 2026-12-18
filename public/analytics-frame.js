(() => {
  const origin = "https://trackvocal.com";
  if (window === parent || !window.credentialless || !window.isSecureContext || !window.cookieStore) return;
  let initializing = false;
  let active = false;
  window.addEventListener("message", async e => {
    if (e.source !== parent || e.origin !== origin) return;
    if (active) {
      if (["task_start", "task_complete", "export", "plan_prompt", "plan_interest"].includes(e.data)) gtag("event", e.data);
      return;
    }
    if (initializing || !e.data || !/^G-[A-Z0-9]+$/.test(e.data.id) || !["/", "/about/", "/terms/"].includes(e.data.path)) return;
    initializing = true;
    // Confirm the browser actually isolates storage before loading the vendor.
    const probe = { name: "__Host-tv_usage_probe", path: "/", sameSite: "none", partitioned: true };
    try {
      await window.cookieStore.set({ ...probe, value: "1" });
      const cookie = await window.cookieStore.get(probe.name);
      await window.cookieStore.set({ ...probe, value: "", expires: 0 });
      if (!cookie?.partitioned || !cookie.secure || await window.cookieStore.get(probe.name)) return;
    } catch { return; }
    active = true;
    start(e.data.id, e.data.path);
    parent.postMessage("started", origin);
  });
  parent.postMessage("ready", origin);
  window.dataLayer = [];
  function gtag() { window.dataLayer.push(arguments); }
  function start(id, path) {
    gtag("consent", "default", { analytics_storage: "denied", ad_storage: "denied",
      ad_user_data: "denied", ad_personalization: "denied" });
    gtag("consent", "update", { analytics_storage: "granted" });
    // The Google tag also initializes its linked destination as it loads.
    // Set shared page metadata before either destination can emit a page view.
    gtag("set", { cookie_domain: "none", cookie_expires: 0, cookie_flags: "SameSite=None;Secure;Partitioned",
      send_page_view: false, page_location: origin + path,
      content_group: path === "/" ? "home" : path.split("/")[1],
      page_title: "TrackVocal", page_referrer: "", allow_google_signals: false,
      allow_ad_personalization_signals: false, ignore_referrer: true });
    gtag("js", new Date());
    gtag("config", id);
    gtag("event", "page_view", { send_to: id });
    const tag = document.createElement("script");
    tag.src = "https://www.googletagmanager.com/gtag/js?id=" + id;
    document.head.append(tag);
  }
})();
