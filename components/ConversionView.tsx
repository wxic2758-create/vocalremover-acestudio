'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { consented, conversion } from '../lib/conversion';

// Only an offer actually in view counts. A billing-cycle switch is not a purchase click.
export default function ConversionView() {
  const path = usePathname().replace(/^\/[a-z]{2,3}(?:-[A-Za-z]{2,4})?(?=\/)/, '');
  useEffect(() => {
    let counted = false;
    function view() {
      if(!counted && consented()) { counted = true; conversion('page_view'); }
    }
    view();
    const seen = new Set<string>();
    function offer(element: Element) {
      const offer_id = element.getAttribute('data-count-offer');
      const moment = element.getAttribute('data-count-moment') === 'limit' ? 'limit' : 'pricing';
      return offer_id ? { offer_id, moment } : null;
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!consented() || !entry.isIntersecting || !entry.target.isConnected || document.hidden) continue;
        const data = offer(entry.target);
        if (!data) continue;
        const key = data.moment + ':' + data.offer_id;
        if (seen.has(key)) continue;
        seen.add(key);
        conversion('paywall_shown', data);
      }
    });
    function watch() {
      observer?.disconnect();
      document.querySelectorAll('[data-count-offer]').forEach(el => observer?.observe(el));
    }
    function click(event: MouseEvent) {
      const el = event.target instanceof Element ? event.target.closest('[data-count-buy]') : null;
      if (!el || el.matches(':disabled')) return;
      const offer_id = el.getAttribute('data-count-buy');
      if (offer_id) conversion('cta_click', { offer_id, moment: el.closest('[data-count-moment="limit"]') ? 'limit' : 'pricing' });
    }
    const changes = new MutationObserver(entries => {
      for (const e of entries) {
        if (e.type === 'attributes') {
          observer?.unobserve(e.target as Element);
          if ((e.target as Element).hasAttribute('data-count-offer')) observer?.observe(e.target as Element);
        }
        for (const n of Array.from(e.addedNodes)) {
          if (!(n instanceof Element)) continue;
          if (n.matches('[data-count-offer]')) observer?.observe(n);
          n.querySelectorAll('[data-count-offer]').forEach(el => observer?.observe(el));
        }
        for (const n of Array.from(e.removedNodes)) {
          if (!(n instanceof Element)) continue;
          observer?.unobserve(n);
          n.querySelectorAll('[data-count-offer]').forEach(el => observer?.unobserve(el));
        }
      }
    });
    changes.observe(document.body, { attributes: true, childList: true, subtree: true, attributeFilter: ['data-count-offer'] });
    function sync() { view(); watch(); }
    window.addEventListener('trackvocal-consent', sync);
    window.addEventListener('storage', sync);
    watch();
    document.addEventListener('visibilitychange', watch);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('trackvocal-consent', sync);
      window.removeEventListener('storage', sync);
      observer?.disconnect(); changes.disconnect();
      document.removeEventListener('visibilitychange', watch);
      document.removeEventListener('click', click, true);
    };
  }, [path]);
  return null;
}
