import type { NativeRouteProps } from './registry';

export function policyText(text: string) {
  return text.split(/(\[[^\]]+\]\(\/(?!\/)[^)]*\))/g).map((part, i) => {
    const link = /^\[([^\]]+)\]\((\/[^)]*)\)$/.exec(part);
    return link ? <a key={i} href={link[2]}>{link[1]}</a> : part;
  });
}

export default function LegalPage({ content, config }: NativeRouteProps) {
  return <main style={{ maxWidth: '70ch', margin: '2rem auto', padding: '1.5rem', background: '#fffefa', color: '#24251f', fontFamily: 'system-ui, sans-serif', lineHeight: 1.6, borderTop: '4px solid #184d43' }}>
    <a href="/">{config.brandName}</a>
    <h1>{content.h1}</h1><p>{content.heroText}</p>
    {content.sections.map(section => <section key={section.id} id={section.id}>
      <h2>{section.title}</h2><p>{policyText(section.body)}</p>
    </section>)}
  </main>;
}
