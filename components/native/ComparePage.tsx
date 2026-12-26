import { Container, Points, Section } from "../Layout";
import { resolveHref, type PageSection } from "../../lib/content";
import { normalizeRoutePath } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { Icon } from "./Icons";
import { InlineCopy, PageChrome } from "./VocalPages";
import type { NativeRouteProps } from "./registry";
import "./guides.css";

function CompareTable({ table }: { table: NonNullable<PageSection["table"]> }) {
  return (
    <>
      <p className="guide-table-hint">Swipe horizontally to inspect all comparison columns.</p>
      <div className="vocal-table-wrap" role="region" aria-label={table.caption || "Platform comparison table"} tabIndex={0}>
        <table>
          {table.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {table.columns.map((column) => (
                <th key={column} scope="col">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map(({ recordKey, cells }) => (
              <tr key={recordKey ?? cells[0]} className={recordKey === "trackvocal" ? "compare-highlight-row" : undefined}>
                <th scope="row"><InlineCopy text={cells[0]} /></th>
                {cells.slice(1).map((cell, index) => (
                  <td key={table.columns[index + 1]}><InlineCopy text={cell} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CompareFaq({ entries }: { entries: { question: string; answer: string }[] }) {
  return (
    <div className="vocal-faq">
      {entries.map(({ question, answer }) => (
        <details key={question}>
          <summary>{question}<Icon name="plus" size={22} /></summary>
          <p><InlineCopy text={answer} /></p>
        </details>
      ))}
    </div>
  );
}

export function ComparePage({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  const t = uiStringsFor(config.language);
  const verdict = content.sections.find((s) => s.id === "quick-verdict");
  const bodySections = content.sections.filter((s) => s.id !== "quick-verdict");

  return (
    <PageChrome config={config} pathname={pathname}>
      <article>
        <header className="guide-hero">
          <Container>
            <nav className="guide-breadcrumb" aria-label="Breadcrumb">
              <a href="/">Home</a>
              <span aria-hidden="true">/</span>
              <span aria-current="page">Compare</span>
            </nav>
            <div className="guide-hero-body">
              {content.eyebrow ? <p className="overline">{content.eyebrow}</p> : null}
              <h1 id="vocal-title">{content.h1}</h1>
              <p className="guide-hero-lead"><InlineCopy text={content.heroText} /></p>
              <div className="guide-meta-strip">
                <span className="guide-meta-pill">Updated {route.lastModified ?? "2026-12-26"}</span>
                <span className="guide-meta-pill">3-in-1 Browser Vocal Studio</span>
                <span className="guide-meta-pill">Zero Uploads · Full 44.1 kHz WAV</span>
              </div>
              {content.ctas.length ? (
                <div className="guide-hero-actions">
                  {content.ctas.map((cta) => (
                    <a
                      key={cta.href}
                      href={resolveHref(cta.href, config.routes)}
                      className={cta.primary ? "cta" : "flat"}
                    >
                      {cta.label}
                      <Icon name="arrow" size={17} />
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </Container>
        </header>

        {verdict ? (
          <section className="guide-answer-section" id={verdict.id} aria-labelledby="quick-verdict-title">
            <Container>
              <div className="guide-answer-box">
                <span className="guide-answer-badge">
                  <Icon name="check" size={14} /> Quick Verdict · Best For
                </span>
                <h2 id="quick-verdict-title">{verdict.title}</h2>
                <p className="guide-answer-lead"><InlineCopy text={verdict.body} /></p>
                {verdict.items?.length ? (
                  <div className="guide-answer-grid">
                    {verdict.items.map((fact) => (
                      <div key={fact.title} className="guide-answer-fact">
                        <strong>{fact.title}</strong>
                        <p><InlineCopy text={fact.body} /></p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            </Container>
          </section>
        ) : null}

        <div className="vocal-editorial">
          {bodySections.map((section) => {
            if (section.steps?.length) {
              return (
                <section className="guide-steps-section" key={section.id} id={section.id} aria-labelledby={`${section.id}-title`}>
                  <Container>
                    <h2 id={`${section.id}-title`}>{section.title}</h2>
                    {section.body ? <p className="guide-steps-lead"><InlineCopy text={section.body} /></p> : null}
                    <ol className="guide-steps-grid">
                      {section.steps.map((step, index) => (
                        <li key={step.title}>
                          <span className="guide-step-num">0{index + 1}</span>
                          <h3>{step.title}</h3>
                          <p><InlineCopy text={step.body} /></p>
                        </li>
                      ))}
                    </ol>
                  </Container>
                </section>
              );
            }
            return (
              <Section
                key={section.id}
                id={section.id}
                title={section.title}
                lead={section.body ? <InlineCopy text={section.body} /> : undefined}
              >
                {section.table ? <CompareTable table={section.table} /> : null}
                {section.items?.length ? (
                  <Points
                    items={section.items.map((item) => ({
                      title: item.title,
                      text: <InlineCopy text={item.body} />,
                    }))}
                  />
                ) : null}
              </Section>
            );
          })}

          {content.faq?.length ? (
            <Section id="faq" title={t.faqHeading}>
              <CompareFaq entries={content.faq} />
            </Section>
          ) : null}
        </div>

        <section className="guide-cta-band" aria-label="Start with TrackVocal">
          <Container className="guide-cta-inner">
            <div className="guide-cta-copy">
              <h2>Split, tune, and clean your vocals in one private tab</h2>
              <p>
                No account, no cloud upload, and no preview cutoff. Start free with full 44.1 kHz stereo WAV exports, or compare transparent Rehearsal Pass and Pro options.
              </p>
            </div>
            <div className="guide-cta-buttons">
              <a href="/" className="cta">
                Try Vocal Remover Free <Icon name="arrow" size={17} />
              </a>
              <a href="/pricing/" className="flat">
                View Plans &amp; Pricing <Icon name="arrow" size={17} />
              </a>
            </div>
          </Container>
        </section>

        <aside className="guide-related-strip" aria-label="Explore TrackVocal guides and tools">
          <Container className="guide-related-inner">
            <div>
              <span>Go Deeper</span>
              <strong>Practical Browser Vocal Production Guides &amp; Parameter Tables</strong>
            </div>
            <div className="actions">
              <a href="/guides/" className="flat">
                Browse Vocal Guides <Icon name="arrow" size={16} />
              </a>
              <a href="/vocal-pitch-correction/" className="text-link">Pitch Correction</a>
              <a href="/vocal-enhancer/" className="text-link">Vocal Enhancer</a>
            </div>
          </Container>
        </aside>
      </article>
    </PageChrome>
  );
}
