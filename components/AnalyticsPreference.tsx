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
    try {
      const sync = () => {
        const saved = localStorage.getItem(key);
        const google = localStorage.getItem("trackvocal.ga4");
        setGoogleOff(google === "off" || (google === null && saved !== null && saved !== "session-v2"));
        const privacySignal = [navigator.doNotTrack, (window as Window & { doNotTrack?: string }).doNotTrack]
          .some(value => value === "1" || value === "yes") ||
          (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
        setAvailable(!privacySignal || saved === "session-v2");
        setEnabled(saved === "session-v2" ||
          (!privacySignal && saved === null && document.documentElement.dataset.siteReplayRegion === "default"));
      };
      sync();
      window.addEventListener("storage", sync);
      window.addEventListener("trackvocal-replay-ready", sync);
      return () => {
        window.removeEventListener("storage", sync);
        window.removeEventListener("trackvocal-replay-ready", sync);
      };
    } catch { /* Storage is disabled. */ }
  }, []);
  return <><label lang={locale} dir={["ar", "he"].includes(locale) ? "rtl" : "ltr"}>
    <input type="checkbox" disabled={!available} checked={enabled} onChange={event => {
      const next = event.target.checked;
      try {
        localStorage.setItem(key, next ? "session-v2" : "deny");
        localStorage.setItem("trackvocal.clarity-consent-v3", next ? "granted" : "denied");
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
