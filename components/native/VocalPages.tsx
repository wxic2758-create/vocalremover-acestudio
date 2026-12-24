import type { ReactNode } from "react";
import { Closing, Container, Points, Section } from "../Layout";
import { resolveHref, type PageContent, type PageImage, type PageSection } from "../../lib/content";
import { imageDerivatives } from "../../lib/images";
import { isPreviewDeployment, normalizeRoutePath, type SiteConfig } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { PreviewSignInNotice } from "./StudioNotices";
import { Icon } from "./Icons";
import { StudioNav } from "./StudioNav";
import { ToolArt } from "./ToolArt";
import { toolLinks } from "../../lib/studio-tools";
import { Challenge } from "./Practice";
import { SongSplitter } from "./SongSplitter";
import { PitchCorrectionTool } from "./PitchCorrectionTool";
import { VocalEnhancerTool } from "./VocalEnhancerTool";
import { studioStart } from "./studio-start";
import { AccountArea } from "../AccountArea";
import type { NativeRouteProps } from "./registry";
import "./vocal-pages.css";
import "./audio-edit.css";
import "./vocal-tools.css";
import { Plans } from "./plans/Plans";
import "./plans/plans.css";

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
            {config.brandLogo ? <img className="brand-logo" src={config.brandLogo} alt="" width="38" height="38" /> : null}
            <span>{config.brandName}</span>
          </a>
          <StudioNav pathname={pathname==="/"?"/":pathname+"/"}/>
          {showAccount && (isPreviewDeployment() && process.env.NEXT_PUBLIC_STUDIO_PREVIEW === "1" ? (
            <PreviewSignInNotice />
          ) : <AccountArea t={t} />)}
        </Container>
      </header>
      <main id="main-content" tabIndex={-1}>{children}</main>
      <footer className="vocal-footer">
        <Container className="vocal-footer-inner">
          <div>
            <a className="vocal-brand" href="/"><img src="/brand/logo.svg" alt="" width="32" height="32"/>{config.brandName}</a>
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
      {cta.label}<Icon name="arrow" size={18}/>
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

function ArticleSections({ content, config, pathname }: { content: PageContent; config: SiteConfig; pathname: string }) {
  const t = uiStringsFor(config.language);
  const pricingLimits = pathname === "/pricing" ? content.sections.find((s) => s.id === "limits") : null;
  const faqEntries = pricingLimits
    ? [...(content.faq ?? []), { question: pricingLimits.title, answer: pricingLimits.body }]
    : content.faq;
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
        if(section.steps?.length){
          return <section className="steps-section" key={section.id} id={section.id}>
            <Container><h2>{section.title}</h2>{section.body&&<p><InlineCopy text={section.body}/></p>}
              <ol>{section.steps.map((step,i)=><li key={step.title}>
                <span>0{i+1}</span><h3>{step.title}</h3><p><InlineCopy text={step.body}/></p>
              </li>)}</ol>
            </Container>
          </section>;
        }
        const art = section.image ?? plannedImage(config, pathname, section.id);
        if (pathname === "/pricing" && section.id === "plans") return <Container key="plans"><Plans /></Container>;
        if (pathname === "/pricing" && section.id === "limits") return null;
        const faq = section.id === "faq" && faqEntries?.length ? faqEntries : null;
        return (
          <Section key={section.id} id={section.id} title={section.title} lead={<InlineCopy text={section.body} />}
            aside={art ? <PageArt image={art} /> : undefined}>
            <Points
              items={(section.items ?? []).map((point) => ({ title: point.title, text: <InlineCopy text={point.body} /> }))}
            />

            {section.table ? <SectionTable table={section.table} /> : null}
            {faq ? <Faq entries={faq} /> : null}
          </Section>
        );
      })}
      {faqEntries?.length && !content.sections.some((section) => section.id === "faq") ? (
        <Section id="faq" title={t.faqHeading}><Faq entries={faqEntries} /></Section>
      ) : null}
    </div>
  );
}

function Faq({ entries }: { entries: NonNullable<PageContent["faq"]> }) {
  return (
    <div className="vocal-faq">
      {entries.map(({ question, answer }) => (
        <details key={question}>
          <summary>{question}<Icon name="plus" size={22}/></summary>
          <p><InlineCopy text={answer} /></p>
        </details>
      ))}
    </div>
  );
}

function ToolShelf({pathname}:{pathname:string}){
  return <section className="studio-directory" id="audio-tools" aria-labelledby="audio-tools-title">
    <Container>
      <div className="shelf-heading">
        <h2 id="audio-tools-title">More audio tools</h2>
        <a href="/pass-the-mic/">Try the singing challenge <Icon name="arrow" size={17}/></a>
      </div>
      <div className="studio-tool-links">
        {toolLinks.filter(t=>normalizeRoutePath(t.path)!==pathname).map(({path,name,summary})=>{
          const kind=path.split("/")[1]||"vocal-remover";
          return <a key={path} href={path} data-tool={kind}>
            <ToolArt kind={kind}/><Icon name="diagonal" size={22}/>
            <strong>{name}</strong><span>{summary}</span>
          </a>;
        })}
      </div>
    </Container>
  </section>;
}

export function VocalHome({content, config, route}: NativeRouteProps){
  const pathname=normalizeRoutePath(route.path);
  const t=uiStringsFor(config.language);
  const challenge=pathname==="/pass-the-mic";
  const pitchTool=pathname==="/vocal-pitch-correction";
  const enhancerTool=pathname==="/vocal-enhancer";
  const customTool=pitchTool||enhancerTool;
  return <PageChrome config={config} pathname={pathname}>
    <Container className="studio-shell">
      {!challenge&&!customTool&&<script dangerouslySetInnerHTML={{__html:studioStart}}/>}
      {challenge?<Challenge heading={content.h1} description={content.heroText}/>:
        pitchTool?<PitchCorrectionTool h1={content.h1} intro={content.heroText} label={content.eyebrow||route.navLabel||"Vocal pitch correction"}/>:
        enhancerTool?<VocalEnhancerTool h1={content.h1} intro={content.heroText} label={content.eyebrow||route.navLabel||"Vocal enhancer"}/>:
        <SongSplitter t={t} path={pathname} h1={content.h1} intro={content.heroText} label={content.eyebrow||route.navLabel||"Audio studio"}/>}
    </Container>
    {!challenge&&<ToolShelf pathname={pathname}/>}
    <ArticleSections content={content} config={config} pathname={pathname}/>
    <div className="last-note"><Container>
      <div><Icon name={challenge?"music":"mic"} size={29}/><h2>{challenge?"Make it your song.":"Pass the mic."}</h2>
        <p>{challenge?"Set the vocal level and try three rounds with your own file.":"One hook, three rounds. See if a friend can take the last one solo."}</p></div>
      <a href={challenge?"/karaoke-maker/":"/pass-the-mic/"} className="cta">{challenge?"Make a backing track":"Try the challenge"}<Icon name="arrow"/></a>
    </Container></div>
  </PageChrome>;
}

export function VocalArticle({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  return (
    <PageChrome config={config} pathname={pathname}>
      {pathname === "/pricing" ? <Container className="plan-heading">
        <h1 id="vocal-title">{content.h1}</h1><p>{content.heroText}</p>
      </Container> : <PageIntro content={content} config={config} image={content.hero ?? plannedImage(config, pathname)} />}
      <ArticleSections content={content} config={config} pathname={pathname} />
    </PageChrome>
  );
}
