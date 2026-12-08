import type { NativeRouteProps } from './registry';
import ContactForm from './ContactForm';
import { policyText } from './LegalPage';

export default function ContactPage({ config, content }: NativeRouteProps) {
  return <main style={{ maxWidth: '70ch', margin: '2rem auto', padding: '1.5rem', background: '#fffefa', color: '#24251f', fontFamily: 'system-ui, sans-serif', lineHeight: 1.6, borderTop: '4px solid #184d43' }}>
    <a href="/">{config.brandName}</a>
    <h1>{content.h1}</h1><p>{content.heroText}</p>
    <ContactForm />
    {content.sections.map(section => <section key={section.id} id={section.id}>
      <h2>{section.title}</h2><p>{policyText(section.body)}</p>
      {section.items?.map(item => <div key={item.title}><h3>{item.title}</h3><p>{policyText(item.body)}</p></div>)}
    </section>)}
  </main>;
}
