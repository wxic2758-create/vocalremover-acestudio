import type { NativeRouteProps } from "./registry";
import { isPreviewDeployment } from "../../lib/site-config";
import ContactForm from "./ContactForm";
import { InlineCopy, PageChrome } from "./VocalPages";

export default function ContactPage({ config, content }: NativeRouteProps) {
  const preview = isPreviewDeployment() && process.env.NEXT_PUBLIC_STUDIO_PREVIEW === "1";
  const [checks, ...sections] = content.sections;
  return <PageChrome config={config} pathname="/contact" showAccount={false}>
    <article className="studio-document">
      <header><h1>{content.h1}</h1><p><InlineCopy text={content.heroText} /></p></header>
      {checks && <section><h2>{checks.title}</h2><p><InlineCopy text={checks.body} /></p></section>}
      <section className="studio-support-form"><h2>Contact support</h2>
        <p>Email <a href="mailto:hello@trackvocal.com">hello@trackvocal.com</a> or use the form below.</p>
        {preview && <p>Message delivery is disabled in this isolated preview.</p>}
        <ContactForm preview={preview} />
      </section>
      {sections.map(section => <section key={section.id} id={section.id}>
        <h2>{section.title}</h2><p><InlineCopy text={section.body} /></p>
        {section.items?.map(item => <div key={item.title}><h3>{item.title}</h3><p><InlineCopy text={item.body} /></p></div>)}
      </section>)}
    </article>
  </PageChrome>;
}
