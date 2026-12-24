import { Container, Points, Section } from "../Layout";
import { resolveHref, type PageSection } from "../../lib/content";
import { normalizeRoutePath } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { Icon } from "./Icons";
import { InlineCopy, PageChrome } from "./VocalPages";
import type { NativeRouteProps } from "./registry";
import "./guides.css";

const GUIDE_CATALOG = [
  {
    path: "/guides/natural-vocal-pitch-correction-vs-hard-tune/",
    shortTitle: "Natural Pitch Correction vs Hard-Tune",
    tag: "Pitch Correction · Genre Settings",
    title:
      "Natural Vocal Pitch Correction vs Hard-Tune Effect in Your Browser: Retune Speed, Key/Scale & Tolerance Settings by Genre",
    summary:
      "Exact Retune Speed (0–110 ms), Key/Scale lock, cents tolerance, and Humanize settings for Pop, R&B, Hip-Hop Trap, and Indie Acoustic—plus clean WAV-to-MIDI handoff.",
    metrics: ["Pop · R&B · Trap · Indie", "0–110 ms Retune Table", "YIN + TD-PSOLA"],
    ctaToolHref: "/vocal-pitch-correction/",
    ctaToolLabel: "Open Vocal Pitch Correction",
  },
  {
    path: "/guides/clean-up-home-vocal-recordings-and-acapella-stems/",
    shortTitle: "Home Vocal & Acapella Cleanup",
    tag: "Noise Cleanup · 5-Stage DSP",
    title:
      "How to Clean Up Home Vocal Recordings & Extracted Acapella Stems: Noise Floor, De-Essing & Compression Workflow",
    summary:
      "Five-stage vocal cleanup table covering 85–110 Hz high-pass filtering, STFT spectral denoising, 5–9 kHz dynamic de-essing, soft-knee compression, and -1.0 dBFS peak protection.",
    metrics: ["5-Stage Freq / dB Table", "5–9 kHz De-Essing", "Split → Tune → DAW"],
    ctaToolHref: "/vocal-enhancer/",
    ctaToolLabel: "Open Vocal Enhancer",
  },
] as const;

function GuideTable({ table }: { table: NonNullable<PageSection["table"]> }) {
  return (
    <>
      <p className="guide-table-hint">Swipe horizontally to inspect all parameter columns.</p>
      <div className="vocal-table-wrap" role="region" aria-label={table.caption || "Audio parameter reference table"} tabIndex={0}>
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
              <tr key={recordKey ?? cells[0]}>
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

function GuideFaq({ entries }: { entries: { question: string; answer: string }[] }) {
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

export function VocalGuideHub({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  return (
    <PageChrome config={config} pathname={pathname}>
      <section className="guide-hero" aria-labelledby="vocal-title">
        <Container>
          <nav className="guide-breadcrumb" aria-label="Breadcrumb">
            <a href="/">Home</a>
            <span aria-hidden="true">/</span>
            <span aria-current="page">Guides</span>
          </nav>
          <div className="guide-hero-body">
            {content.eyebrow ? <p className="overline">{content.eyebrow}</p> : null}
            <h1 id="vocal-title">{content.h1}</h1>
            <p className="guide-hero-lead"><InlineCopy text={content.heroText} /></p>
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
          </div>
        </Container>
      </section>

      <Section
        id="guide-directory"
        title={content.sections[0]?.title ?? "Featured in-browser vocal workflows"}
        lead={content.sections[0]?.body ? <InlineCopy text={content.sections[0].body} /> : undefined}
      >
        <div className="guide-hub-grid">
          {GUIDE_CATALOG.map((guide) => (
            <article key={guide.path} className="guide-hub-card">
              <span className="guide-hub-tag">{guide.tag}</span>
              <h3><a href={guide.path}>{guide.title}</a></h3>
              <p>{guide.summary}</p>
              <div className="guide-hub-metrics">
                {guide.metrics.map((metric) => <span key={metric}>{metric}</span>)}
              </div>
              <div className="guide-hub-card-foot">
                <a href={guide.path} className="cta">
                  Read the guide <Icon name="arrow" size={17} />
                </a>
              </div>
            </article>
          ))}
        </div>
      </Section>

      {content.sections.slice(1).map((section) => (
        <Section
          key={section.id}
          id={section.id}
          title={section.title}
          lead={<InlineCopy text={section.body} />}
          band
        >
          {section.items?.length ? (
            <Points
              items={section.items.map((item) => ({
                title: item.title,
                text: <InlineCopy text={item.body} />,
              }))}
            />
          ) : null}
        </Section>
      ))}
    </PageChrome>
  );
}

export function VocalGuideArticle({ route, content, config }: NativeRouteProps) {
  const pathname = normalizeRoutePath(route.path);
  const t = uiStringsFor(config.language);
  const currentMeta = GUIDE_CATALOG.find((entry) => normalizeRoutePath(entry.path) === pathname);
  const siblingGuide = GUIDE_CATALOG.find((entry) => normalizeRoutePath(entry.path) !== pathname);
  const quickAnswer = content.sections.find((s) => s.id === "quick-answer");
  const bodySections = content.sections.filter((s) => s.id !== "quick-answer");

  return (
    <PageChrome config={config} pathname={pathname}>
      <article>
        <header className="guide-hero">
          <Container>
            <nav className="guide-breadcrumb" aria-label="Breadcrumb">
              <a href="/">Home</a>
              <span aria-hidden="true">/</span>
              <a href="/guides/">Guides</a>
              <span aria-hidden="true">/</span>
              <span aria-current="page">{currentMeta?.shortTitle ?? route.navLabel}</span>
            </nav>
            <div className="guide-hero-body">
              {content.eyebrow ? <p className="overline">{content.eyebrow}</p> : null}
              <h1 id="vocal-title">{content.h1}</h1>
              <p className="guide-hero-lead"><InlineCopy text={content.heroText} /></p>
              <div className="guide-meta-strip">
                <span className="guide-meta-pill">Updated {route.lastModified ?? "2026-12-23"}</span>
                <span className="guide-meta-pill">100% On-Device Browser DSP</span>
                <span className="guide-meta-pill">44.1 kHz Stereo WAV</span>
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

        {quickAnswer ? (
          <section className="guide-answer-section" id={quickAnswer.id} aria-labelledby="quick-answer-title">
            <Container>
              <div className="guide-answer-box">
                <span className="guide-answer-badge">
                  <Icon name="check" size={14} /> Answer-First Summary
                </span>
                <h2 id="quick-answer-title">{quickAnswer.title}</h2>
                <p className="guide-answer-lead"><InlineCopy text={quickAnswer.body} /></p>
                {quickAnswer.items?.length ? (
                  <div className="guide-answer-grid">
                    {quickAnswer.items.map((fact) => (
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
                {section.table ? <GuideTable table={section.table} /> : null}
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
              <GuideFaq entries={content.faq} />
            </Section>
          ) : null}
        </div>

        <section className="guide-cta-band" aria-label="Try TrackVocal tools">
          <Container className="guide-cta-inner">
            <div className="guide-cta-copy">
              <h2>Apply these settings in your browser now</h2>
              <p>
                No account, no cloud upload, and no wait queue. Audition Original vs Processed on the same clock and export exact-length 44.1 kHz stereo WAVs.
              </p>
            </div>
            <div className="guide-cta-buttons">
              {content.ctas.map((cta) => (
                <a
                  key={`band-${cta.href}`}
                  href={resolveHref(cta.href, config.routes)}
                  className={cta.primary ? "cta" : "flat"}
                >
                  {cta.label}
                  <Icon name="arrow" size={17} />
                </a>
              ))}
            </div>
          </Container>
        </section>

        {siblingGuide ? (
          <aside className="guide-related-strip" aria-label="Next vocal guide">
            <Container className="guide-related-inner">
              <div>
                <span>Continue Reading</span>
                <strong>{siblingGuide.title}</strong>
              </div>
              <div className="actions">
                <a href={siblingGuide.path} className="flat">
                  Read next guide <Icon name="arrow" size={16} />
                </a>
                <a href="/guides/" className="text-link">All guides</a>
              </div>
            </Container>
          </aside>
        ) : null}
      </article>
    </PageChrome>
  );
}
