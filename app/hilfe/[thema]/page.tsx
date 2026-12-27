import Link from "next/link";
import { notFound } from "next/navigation";

import { requirePage } from "@/lib/session";
import { getHelpTopic, listHelpTopics } from "@/lib/help/content";
import { renderHelpBlocks } from "@/components/help-render";

export const dynamic = "force-dynamic";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function generateMetadata({ params }: { params: Promise<{ thema: string }> }) {
  const { thema } = await params;
  const found = SLUG.test(thema) ? getHelpTopic(thema) : null;
  return { title: found ? `${found.topic.title} · Hilfe` : "Hilfe" };
}

/** Ein Thema der Anwender-Hilfe (docs/anwender/NN-thema.md). */
export default async function HelpTopicPage({ params }: { params: Promise<{ thema: string }> }) {
  await requirePage();
  const { thema } = await params;
  const found = SLUG.test(thema) ? getHelpTopic(thema) : null;
  if (!found) notFound();
  const { topic, doc } = found;
  const topics = listHelpTopics();
  const index = topics.findIndex((t) => t.slug === topic.slug);
  const prev = index > 0 ? topics[index - 1] : null;
  const next = index >= 0 && index < topics.length - 1 ? topics[index + 1] : null;
  // Inhaltsverzeichnis der Abschnitte — nur auf sehr breiten Bildschirmen als
  // Randspalte neben dem Text (der Text selbst bleibt auf Lesebreite).
  const sections = doc.blocks.flatMap((b) => (b.type === "heading" && b.level === 2 ? [{ id: b.id, text: b.text }] : []));

  return (
    // Mittig auf Lesebreite; mit Inhaltsverzeichnis (ab 2xl) so breit wie beide Spalten.
    <article className="mx-auto max-w-3xl space-y-5 2xl:max-w-[66rem]" aria-labelledby="help-title">
      <nav aria-label="Brotkrumen" className="text-sm">
        <Link href="/hilfe" className="btn-link text-sm">
          ← Alle Hilfethemen
        </Link>
      </nav>
      <div>
        <p className="eyebrow">Hilfe</p>
        <h1 id="help-title" className="page-title">
          {doc.title}
        </h1>
      </div>
      <div className="2xl:grid 2xl:grid-cols-[minmax(0,48rem)_15rem] 2xl:items-start 2xl:gap-12">
        {renderHelpBlocks(doc.blocks)}
        {sections.length > 1 && (
          <nav
            aria-label="Abschnitte dieser Seite"
            className="hidden border-l border-stone-200 pl-4 text-sm 2xl:sticky 2xl:top-6 2xl:block dark:border-stone-800"
            data-testid="help-toc"
          >
            <p className="eyebrow mb-2">Auf dieser Seite</p>
            <ul className="space-y-1.5">
              {sections.map((s) => (
                <li key={s.id}>
                  <a href={`#${s.id}`} className="muted hover:text-stone-900 hover:underline dark:hover:text-stone-100">
                    {s.text}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      {(prev || next) && (
        <nav aria-label="Weitere Hilfethemen" className="flex max-w-3xl flex-wrap justify-between gap-3 border-t border-stone-200 pt-4 text-sm dark:border-stone-800">
          {prev ? (
            <Link href={`/hilfe/${prev.slug}`} className="btn-secondary max-w-full whitespace-normal" rel="prev">
              ← {prev.title}
            </Link>
          ) : (
            <span />
          )}
          {next && (
            <Link href={`/hilfe/${next.slug}`} className="btn-secondary max-w-full whitespace-normal" rel="next">
              {next.title} →
            </Link>
          )}
        </nav>
      )}
    </article>
  );
}
