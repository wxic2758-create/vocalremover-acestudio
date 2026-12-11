import type { ReactNode } from "react";
import { Cards, Closing, Container, Points, Section } from "../Layout";
import { resolveHref, type PageContent, type PageImage, type PageSection } from "../../lib/content";
import { imageDerivatives } from "../../lib/images";
import { isPreviewDeployment, normalizeRoutePath, type SiteConfig } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { PreviewSignInNotice } from "./StudioNotices";
import { SongSplitter } from "./SongSplitter";
import { AccountArea } from "../AccountArea";
import type { NativeRouteProps } from "./registry";
import "./vocal-pages.css";

export function InlineCopy({ text }: { text: string }) {
  return text.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/g).map((part, index) => {
    const strong = /^\*\*([^*]+)\*\*$/.exec(part);
    const link = /^\[([^\]]+)\]\(([^\s)]+)\)$/.exec(part);
    if (strong) return <strong key={index}>{strong[1]}</strong>;
    if (link && /^(?:https:\/\/|\/(?!\/)|#)/.test(link[2])) {
      return <a key={index} href={link[2]} data-prose-link="">{link[1]}</a>;
    }
    return part;
  });
}

export function PageChrome({ config, pathname, children, showAccount = true }: {
  config: SiteConfig;
  pathname: string;
  children: ReactNode;
  showAccount?: boolean;
}) {
  const t = uiStringsFor(config.language);
  return (
    <div className="vocal-site">
      <a className="vocal-skip" href="#main-content">{t.skipToContent}</a>
      <header className="vocal-header">
        <Container className="vocal-header-inner">
          <a href="/" className="vocal-brand">
            {config.brandLogo ? <img className="brand-logo" src={config.brandLogo} alt="" width="31" height="31" /> : null}
            <span>{config.brandName}</span>
          </a>
          <nav aria-label={t.primaryNavigation}>
            {config.nav.map((link) => (
              <a key={link.href} href={link.href} aria-current={normalizeRoutePath(link.href) === pathname ? "page" : undefined}>
                {link.label}
              </a>
            ))}
          </nav>
          {showAccount && (isPreviewDeployment() && process.env.NEXT_PUBLIC_STUDIO_PREVIEW === "1" ? (
            <PreviewSignInNotice />
          ) : <AccountArea t={t} />)}
        </Container>
      </header>
      <main id="main-content" tabIndex={-1}>{children}</main>
      <footer className="vocal-footer">
        <Container className="vocal-footer-inner">
          <div>
            <a className="vocal-brand" href="/">{config.brandName}</a>
            {config.footerNote ? <p><InlineCopy text={config.footerNote} /></p> : null}
          </div>
          {config.footerGroups?.map((group) => (
            <nav key={group.title} aria-label={group.title}>
              <h2>{group.title}</h2>
              <ul>{group.links.map((link) => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
            </nav>
          ))}
        </Container>
      </footer>
    </div>
  );
}

function PageActions({ content, config }: { content: PageContent; config: SiteConfig }) {
  return content.ctas.filter((cta) => !cta.action || cta.action === "link").map((cta) => (
    <a className="vocal-action" key={cta.href} href={cta.href.startsWith("#") ? cta.href : resolveHref(cta.href, config.routes)}>
      {cta.label}
    </a>
  ));
}

function PageArt({ image, eager = false }: { image: PageImage; eager?: boolean }) {
  const derived = imageDerivatives(image.src);
  return (
    <figure className="vocal-art">
      <picture>
        {derived?.sources.map(({ type, srcSet }) => (
          <source type={type} srcSet={srcSet} sizes="(max-width: 720px) 90vw, 460px" key={type} />
        ))}
        <img
          src={image.src}
          alt={image.alt}
          width={derived?.width}
          height={derived?.height}
          loading={eager ? "eager" : "lazy"}
        />
      </picture>
      {image.caption ? <figcaption>{image.caption}</figcaption> : null}
    </figure>
  );
}

function plannedImage(config: SiteConfig, path: string, sectionId?: string): PageImage | undefined {
  const asset = config.assetPlan?.find((entry) => (
    entry.route && normalizeRoutePath(entry.route) === normalizeRoutePath(path) && (sectionId
      ? entry.role === "section-media" && entry.sectionId === sectionId
      : entry.role === "hero-subject")
  ));
  return asset ? { src: asset.path, alt: asset.alt } : undefined;
}

function PageIntro({ content, config, image }: { content: PageContent; config: SiteConfig; image?: PageImage }) {
  return (
    <section className="vocal-hero" aria-labelledby="vocal-title">
      <Container className={image ? "vocal-hero-grid" : undefined}>
        <div className="vocal-hero-content">
          <h1 id="vocal-title">{content.h1}</h1>
          <p><InlineCopy text={content.heroText} /></p>
          <div className="vocal-actions"><PageActions content={content} config={config} /></div>
        </div>
        {image ? <PageArt image={image} eager /> : null}
      </Container>
    </section>
  );
}

function SectionTable({ table }: { table: NonNullable<PageSection["table"]> }) {
  return (
    <div className="vocal-table-wrap">
      <table>
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead><tr>{table.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr></thead>
        <tbody>{table.rows.map(({ recordKey, cells }) => (
          <tr key={recordKey ?? cells[0]}>
            <th scope="row"><InlineCopy text={cells[0]} /></th>
            {cells.slice(1).map((cell, index) => <td key={table.columns[index + 1]}><InlineCopy text={cell} /></td>)}
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function PlanCards({ items }: { items: NonNullable<PageSection["items"]> }) {
  const plans = new Map<string, string[]>();
  for (const item of items) {
    plans.set(item.title, [...(plans.get(item.title) ?? []), item.body]);
  }
  return (
    <Cards className="vocal-plans">
      {[...plans].map(([title, paragraphs]) => (
        <article key={title} className="vocal-plan">
          <h3>{title}</h3>
          {paragraphs.map((body) => <p key={body}><InlineCopy text={body} /></p>)}
        </article>
      ))}
    </Cards>
  );
}

function ArticleSections({ content, config, pathname }: { content: PageContent; config: SiteConfig; pathname: string }) {
  const t = uiStringsFor(config.language);
  return (
    <div className="vocal-editorial">
      {content.sections.map((section) => {
        if (pathname === "/" && section.id === "next-song") {
          return <Closing
            key={section.id}
            id={section.id}
            title={section.title}
            line={<InlineCopy text={section.body} />}
            action={<PageActions content={content} config={config} />}
          />;
        }
        const art = section.image ?? plannedImage(config, pathname, section.id);
        const pricingPlans = pathname === "/pricing" && section.id === "plans" && section.items?.length;
        const faq = section.id === "faq" && content.faq?.length ? content.faq : null;
        return (
          <Section key={section.id} id={section.id} title={section.title} lead={<InlineCopy text={section.body} />}
            aside={art ? <PageArt image={art} /> : undefined}>
            {pricingPlans ? <PlanCards items={section.items ?? []} /> : <Points
              items={(section.items ?? []).map((point) => ({ title: point.title, text: <InlineCopy text={point.body} /> }))}
            />}
            {section.steps?.length ? <Points ordered
              items={section.steps.map((step) => ({ title: step.title, text: <InlineCopy text={step.body} /> }))}
            /> : null}
            {section.table ? <SectionTable table={section.table} /> : null}
            {faq ? <Faq entries={faq} /> : null}
          </Section>
        );
      })}
      {content.faq?.length && !content.sections.some((section) => section.id === "faq") ? (
        <Section id="faq" title={t.faqHeading}><Faq entries={content.faq} /></Section>
      ) : null}
    </div>
  );
}

function Faq({ entries }: { entries: NonNullable<PageContent["faq"]> }) {
  return (
    <div className="vocal-faq">
      {entries.map(({ question, answer }) => (
        <details key={question}>
          <summary>{question}</summary>
          <p><InlineCopy text={answer} /></p>
        </details>
      ))}
    </div>
  );
}

export function VocalHome({ content, config, route }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  const t = uiStringsFor(config.language);
  const spec = config.toolSpecs?.find(({ id }) => id === "split-song");
  return (
    <PageChrome config={config} pathname={pathname}>
      <div className="studio-shell">
        <Container>
          <div className="studio-intro">
            <div><h1>{content.h1}</h1><p>{content.heroText}</p></div>
            <picture><source srcSet="/images/derived/listening.w480.avif" type="image/avif" /><img src="/images/derived/listening.w480.webp" alt="" width="330" height="190" /></picture>
          </div>
          {spec ? <SongSplitter t={t} initialStem={pathname === "/acapella-extractor" ? "vocals" : "instrumental"} /> : null}
        </Container>
      </div>
      <section className="studio-directory" id="audio-tools" aria-labelledby="audio-tools-title">
        <Container>
          <h2 id="audio-tools-title">Audio tools</h2>
          <div className="studio-tool-links">
            {[
              ["/", "Vocal Remover", "Compare voice and backing side by side."],
              ["/acapella-extractor/", "Acapella Extractor", "Study the phrasing of a vocal in isolation."],
              ["/karaoke-maker/", "Karaoke Maker", "Rehearse with backing and a quiet guide."],
            ].map(([href, name, description]) => (
              <a key={href} href={href} aria-current={normalizeRoutePath(href) === pathname ? "page" : undefined}>
                <strong>{name}</strong><span>{description}</span>
              </a>
            ))}
          </div>
        </Container>
      </section>
      <ArticleSections content={content} config={config} pathname={pathname} />
    </PageChrome>
  );
}

export function VocalArticle({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  return (
    <PageChrome config={config} pathname={pathname}>
      <PageIntro content={content} config={config} image={content.hero ?? plannedImage(config, pathname)} />
      <ArticleSections content={content} config={config} pathname={pathname} />
    </PageChrome>
  );
}
