import mobile from "./iphone-en.json";
import { AnalyticsPreference } from "../AnalyticsPreference";
import { normalizeRoutePath } from "../../lib/site-config";
import type { NativeRouteProps } from "./registry";
import { InlineCopy, PageChrome } from "./VocalPages";

export default function LegalPage({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  const isEnglishPrivacy = pathname === normalizeRoutePath("/privacy/")
    && route.contentKey === "privacy"
    && /^en(?:-|$)/i.test(config.language || "en")
    && !config.locales?.some(locale => locale.routes.includes(route));
  const iphone = mobile.privacy;
  const intro = <p><InlineCopy text={content.heroText} /></p>;

  const header = isEnglishPrivacy ? <>
        <header><h1>{content.h1}</h1></header>
        <section id={iphone.id}>
          <h2>{iphone.title}</h2>
          <p><InlineCopy text={iphone.body} /></p>
          {iphone.items?.map(item => <div key={item.title}>
            <h3>{item.title}</h3><p><InlineCopy text={item.body} /></p>
          </div>)}
          <p><a data-prose-link="" href="mailto:hello@trackvocal.com">hello@trackvocal.com</a></p>
        </section>
        <section id="web-privacy">
          <h2>TrackVocal on the web</h2>
          {intro}
        </section>
      </> : <header><h1>{content.h1}</h1>{intro}</header>;

  return <PageChrome config={config} pathname={pathname} showAccount={false}>
    <article className="studio-document">
      {header}
      {content.sections.map(section => <section key={section.id} id={section.id}>
        <h2>{section.title}</h2><p><InlineCopy text={section.body} /></p>
        {section.id === "usage" && <AnalyticsPreference />}
      </section>)}
    </article>
  </PageChrome>;
}
