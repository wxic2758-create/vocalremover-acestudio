import { AnalyticsPreference } from "../AnalyticsPreference";
import { normalizeRoutePath } from "../../lib/site-config";
import type { NativeRouteProps } from "./registry";
import { InlineCopy, PageChrome } from "./VocalPages";

export default function LegalPage({ route, content, config }: NativeRouteProps) {
  return <PageChrome config={config} pathname={normalizeRoutePath(route.path)} showAccount={false}>
    <article className="studio-document">
      <header><h1>{content.h1}</h1><p><InlineCopy text={content.heroText} /></p></header>
      {content.sections.map(section => <section key={section.id} id={section.id}>
        <h2>{section.title}</h2><p><InlineCopy text={section.body} /></p>
        {section.id === "usage" && <AnalyticsPreference />}
      </section>)}
    </article>
  </PageChrome>;
}
