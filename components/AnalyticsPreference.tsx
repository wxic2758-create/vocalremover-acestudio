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
      setEnabled(localStorage.getItem(key) === "allow");
      setAvailable(true);
    } catch { /* Storage is disabled. */ }
  }, []);
  return <label lang={locale} dir={["ar", "he"].includes(locale) ? "rtl" : "ltr"}>
    <input type="checkbox" disabled={!available} checked={enabled} onChange={event => {
      const next = event.target.checked;
      try {
        localStorage.setItem(key, next ? "allow" : "deny");
        setEnabled(next);
      } catch { setAvailable(false); }
    }} /> {uiStringsFor(locale).analyticsConsent} (GA4, Microsoft Clarity)
  </label>;
}
