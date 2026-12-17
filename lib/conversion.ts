export const counterChoice = 'trackvocal.analytics';
export function consented() {
  try {
    return location.origin === 'https://trackvocal.com' && window.top === window.self &&
      !['1','yes'].includes(navigator.doNotTrack || '') &&
      !(navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl &&
      localStorage.getItem(counterChoice) === 'session-v2';
  } catch { return false; }
}
let viewed = false;
type Step = 'page_view'|'task_start'|'task_complete'|'paywall_shown'|'cta_click'|'export';
type Props = Record<string,string | boolean | number>;
export function conversion(name:Step, fields:Props = {}) {
  if (!consented() || typeof window === 'undefined' || location.origin !== 'https://trackvocal.com' ||
      ['yes','1'].includes(navigator.doNotTrack || '') || (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl) return;
  try {
    const props:Props={...fields};
    if (navigator.webdriver) props.probe=1;
    const path = location.pathname.replace(/\/?$/, '/');
    if (name === 'page_view') {
      const first = !viewed; viewed = true;
      const ref = document.referrer && new URL(document.referrer).origin;
      const type = (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type;
      if (first && ref !== location.origin && type !== 'reload') {
        props.entrance = true;
        const src = new URLSearchParams(location.search).get('utm_source');
        if (src && /^(google|bing|yahoo|duckduckgo|chatgpt|perplexity|reddit|facebook|youtube|instagram|x|newsletter|producthunt)$/i.test(src))
          props.utm_source = src.toLowerCase();
      }
    }
    void fetch('/api/_site/events', {
      method:'POST', keepalive:true, credentials:'omit', referrerPolicy:'origin', redirect:'error',
      headers:{'Content-Type':'application/json','X-Conversion-Consent':'allow-v1'},body:JSON.stringify({ name,path,props })
    }).catch(()=>{});
  } catch { /* Metrics cannot interrupt the tool. */ }
}
