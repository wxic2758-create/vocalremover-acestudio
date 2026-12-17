"use client";

import { useEffect, useState } from "react";
import { preferredUiLocale, uiStringsFor } from "../lib/ui-strings";

export function AnalyticsPreference() {
  const [locale, setLocale] = useState("en");
  const [enabled, setEnabled] = useState(false);
  const [available, setAvailable] = useState(false);
  const key = "trackvocal.analytics";
  useEffect(() => {
    setLocale(preferredUiLocale(navigator.languages));
    if (navigator.doNotTrack === "1" || ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)) return;
    try {
      const sync = () => setEnabled(localStorage.getItem(key) === "session-v2");
      sync();
      setAvailable(true);
      window.addEventListener("storage", sync);
      return () => window.removeEventListener("storage", sync);
    } catch { /* Storage is disabled. */ }
  }, []);
  return <label lang={locale} dir={["ar", "he"].includes(locale) ? "rtl" : "ltr"}>
    <input type="checkbox" disabled={!available} checked={enabled} onChange={event => {
      const next = event.target.checked;
      try {
        localStorage.setItem(key, next ? "session-v2" : "deny");
        setEnabled(next);
        window.dispatchEvent(new Event('trackvocal-consent'));
      } catch { setAvailable(false); }
    }} /> {uiStringsFor(locale).analyticsConsent}
  </label>;
}
