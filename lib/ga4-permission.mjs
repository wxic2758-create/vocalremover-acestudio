// The decision is computed on the current request and never cached.
const priorConsentCountries = new Set(
  "AT BE BG BR CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK".split(" ")
);

export function ga4Permission(request) {
  const privacySignal = /^(?:1|yes)$/i.test(request.headers.get("DNT") || "") ||
    request.headers.get("Sec-GPC") === "1";
  const country = request.cf?.country;
  const defaultAllowed = /^[A-Z]{2}$/.test(country || "") &&
    !["XX", "T1"].includes(country) && request.cf?.isEUCountry !== "1" &&
    !priorConsentCountries.has(country);
  return {
    available: !privacySignal,
    defaultAllowed: !privacySignal && defaultAllowed,
  };
}
