import type { NativeRouteProps } from './registry.tsx';
import ContactForm from './ContactForm.tsx';
import { policyText } from './LegalPage.tsx';

export default function ContactPage({ config, content }: NativeRouteProps) {
  return <main style={{ maxWidth: '70ch', margin: '2rem auto', padding: '1.5rem', background: '#fffefa', color: '#24251f', fontFamily: 'system-ui, sans-serif', lineHeight: 1.6, borderTop: '4px solid #184d43' }}>
    <a href="/">{config.brandName}</a>
    <h1>{content.h1}</h1><p>{renderCopy(content.heroText)}</p>
    <ContactForm />
    {content.sections.map(section => <section key={section.id} id={section.id}>
      <h2>{section.title}</h2><p>{policyText(section.body)}</p>
      {section.items?.map(item => <div key={item.title}><h3>{item.title}</h3><p>{policyText(item.body)}</p></div>)}
    </section>)}
  </main>;
}


function renderCopy(value: string) {
  const text = String(value ?? "");
  const chunks = text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g);
  return chunks.map((chunk, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(chunk);
    if (bold) return <strong key={index}>{bold[1]}</strong>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(chunk);
    if (!link) return chunk;
    const label = link[1];
    const href = link[2];
    if (href.startsWith("https://")) {
      return <a key={index} href={href} data-prose-link="" rel="nofollow noopener" target="_blank">{label}</a>;
    }
    return <a key={index} href={href} data-prose-link="">{label}</a>;
  });
}
