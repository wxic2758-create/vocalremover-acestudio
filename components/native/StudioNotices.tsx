"use client";

import { useEffect, useState } from "react";
import { preferredUiLocale, uiStringsFor } from "../../lib/ui-strings";

export function useStudioNotices() {
  const [locale, setLocale] = useState("en");
  useEffect(() => setLocale(preferredUiLocale(navigator.languages)), []);
  return { locale, messages: uiStringsFor(locale), dir: locale === "ar" || locale === "he" ? "rtl" : "ltr" };
}

export function PreviewSignInNotice() {
  const { locale, messages, dir } = useStudioNotices();
  return <small className="studio-preview-account" lang={locale} dir={dir}>{messages.previewSignIn}</small>;
}
