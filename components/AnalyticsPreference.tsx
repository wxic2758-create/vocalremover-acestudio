"use client";

import { useEffect, useState } from "react";
import { preferredUiLocale, uiStringsFor } from "../lib/ui-strings";

export function AnalyticsPreference() {
  const [locale, setLocale] = useState("en");
  const [enabled, setEnabled] = useState(false);
  const [available, setAvailable] = useState(false);
  const [googleOff, setGoogleOff] = useState(false);
  const key = "trackvocal.analytics";
  useEffect(() => {
    setLocale(preferredUiLocale(navigator.languages));
    if (navigator.doNotTrack === "1" || ("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)) return;
    try {
      const sync = () => {
        const saved = localStorage.getItem(key);
        const google = localStorage.getItem("trackvocal.ga4");
        setEnabled(saved === "session-v2");
        setGoogleOff(google === "off" || (google === null && saved !== null && saved !== "session-v2"));
      };
      sync();
      setAvailable(true);
      window.addEventListener("storage", sync);
      return () => window.removeEventListener("storage", sync);
    } catch { /* Storage is disabled. */ }
  }, []);
  return <><label lang={locale} dir={["ar", "he"].includes(locale) ? "rtl" : "ltr"}>
    <input type="checkbox" disabled={!available} checked={enabled} onChange={event => {
      const next = event.target.checked;
      try {
        localStorage.setItem(key, next ? "session-v2" : "deny");
        if (!next) {
          localStorage.setItem("trackvocal.ga4", "off");
          setGoogleOff(true);
        }
        setEnabled(next);
        window.dispatchEvent(new Event('trackvocal-consent'));
      } catch { setAvailable(false); }
    }} /> {uiStringsFor(locale).analyticsConsent}
  </label><p><button type="button" disabled={!available} onClick={() => {
    try {
      localStorage.setItem("trackvocal.ga4", googleOff ? "on" : "off");
      setGoogleOff(!googleOff);
      window.dispatchEvent(new Event("trackvocal-consent"));
    } catch { setAvailable(false); }
  }}>{googleOff ? "Allow Google Analytics" : "Turn off Google Analytics"}</button></p></>;
}
