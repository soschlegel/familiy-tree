import Link from "next/link";

import { requireScope } from "@/lib/session";
import { parseSearchFilter, searchNotes, SEARCH_FILTERS, SEARCH_FILTER_LABEL, type SearchHit } from "@/lib/services";
import { AutoSubmitSelect } from "@/components/AutoSubmit";
import { HelpLink } from "@/components/HelpLink";

export const dynamic = "force-dynamic";
export const metadata = { title: "Suche" };

type Params = { q?: string; art?: string };

/** Erfundene Beispiele für den leeren Zustand. */
const EXAMPLES = ["Auswanderung nach Amerika", "Mühle", "Taufpate", "Schmied"];

const MATCH_LABEL: Record<SearchHit["match"], string> = {
  text: "enthält deine Wörter",
  sinn: "ähnliche Bedeutung",
  beides: "Wörter und Bedeutung",
};

/**
 * Titel eines Treffers: Angaben in Klammern (Lebensdaten) brechen nicht in
 * sich um, „(* 1942)“ also nie nach dem Stern. Die Unterstreichung des Links
 * erreicht ein `inline-block` nicht — daher `group-hover`.
 */
function HitTitle({ title }: { title: string }) {
  return title.split(/(\([^()]*\))/).map((part, i) =>
    i % 2 === 1 ? (
      <span key={i} className="keep-together group-hover:underline">
        {part}
      </span>
    ) : (
      part
    ),
  );
}

/**
 * Suche über die Freitexte (lib/services/search.ts, lib/search/): ein Feld,
 * Filter nach Art, je Treffer Ausschnitt mit hervorgehobener Fundstelle und
 * Link zur Person bzw. Quelle. Nur, was der Benutzer sehen darf.
 */
export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { scope } = await requireScope();
  const params = await searchParams;
  const q = params.q?.replace(/\s+/g, " ").trim() ?? "";
  const filter = parseSearchFilter(params.art);
  const result = q ? await searchNotes(scope, { q, filter }) : null;
  const hasQuotes = /["„“”»«]/.test(q);
  const hrefFor = (query: string) => `/suche?${new URLSearchParams({ q: query }).toString()}`;

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Finden</p>
        <h1 className="page-title">Suche</h1>
        <p className="mt-1 max-w-3xl text-sm muted">
          Durchsucht Notizen, Lebensereignisse, Beziehungen, Quellen und Belege — nach deinen Wörtern und nach
          ähnlicher Bedeutung.
        </p>
        <p className="mt-1">
          <HelpLink to="suche" label="Wie funktioniert die Suche?" />
        </p>
      </div>

      <form role="search" aria-label="Notizen durchsuchen" action="/suche" className="card flex flex-wrap items-end gap-3 p-3 max-sm:[&>div]:grow max-sm:[&_.field]:w-full">
        <div className="min-w-0 flex-1 basis-64">
          <label htmlFor="suche-q" className="field-label">
            Wonach suchst du?
          </label>
          <input
            id="suche-q"
            name="q"
            type="search"
            defaultValue={q}
            maxLength={200}
            autoFocus={!q}
            placeholder="Ein Wort oder eine Frage, z. B. „Wer ist ausgewandert?“"
            className="field w-full"
          />
        </div>
        <div>
          <label htmlFor="suche-art" className="field-label">
            Wo
          </label>
          <AutoSubmitSelect id="suche-art" name="art" defaultValue={filter ?? ""} className="field">
            <option value="">Überall</option>
            {SEARCH_FILTERS.map((f) => (
              <option key={f} value={f}>
                {SEARCH_FILTER_LABEL[f]}
              </option>
            ))}
          </AutoSubmitSelect>
        </div>
        <button className="btn-primary">Suchen</button>
      </form>

      {!result ? (
        <div className="card px-6 py-8 text-center" data-testid="search-empty">
          <p className="font-serif text-lg">Gib ein Wort oder eine Frage ein.</p>
          <p className="mt-1 text-sm muted">
            Die Suche findet auch Texte mit ähnlicher Bedeutung — „Schuhmacher“ findet so auch „Schuster“.
          </p>
          <p className="mt-3 flex flex-wrap items-center justify-center gap-2 text-sm">
            <span className="muted">Zum Beispiel:</span>
            {EXAMPLES.map((e) => (
              <Link key={e} href={hrefFor(e)} className="badge hover:border-accent-300">
                {e}
              </Link>
            ))}
          </p>
          <p className="mt-3 text-sm muted" data-testid="search-phrase-tip">
            Tipp: Mit Anführungszeichen suchst du eine genaue Wortfolge, zum Beispiel{" "}
            <span className="font-mono">&quot;alte Mühle&quot;</span>.
          </p>
          <p className="mt-1 text-sm muted">
            Personen nach ihrem Namen findest du unter{" "}
            <Link href="/people" className="btn-link">
              Personen
            </Link>
            .
          </p>
        </div>
      ) : (
        <section aria-label="Treffer" className="space-y-3">
          <p className="text-sm muted" data-testid="search-count" role="status">
            {result.hits.length === 0
              ? "Keine Treffer"
              : result.hits.length === 1
                ? "1 Treffer"
                : `${result.hits.length} Treffer`}
            {filter ? ` in „${SEARCH_FILTER_LABEL[filter]}“` : ""}
          </p>
          {result.semantic !== "aktiv" && (
            <p className="alert-info text-sm" data-testid="search-semantic-note">
              {result.semantic === "leer"
                ? "Die Suche nach ähnlicher Bedeutung wird gerade noch vorbereitet. Bis dahin findest du Texte, die deine Wörter enthalten."
                : "Die Suche nach ähnlicher Bedeutung ist nicht eingeschaltet oder gerade nicht verfügbar. Du findest Texte, die deine Wörter enthalten."}
            </p>
          )}

          {result.hits.length === 0 ? (
            <div className="card px-6 py-8 text-center">
              <p className="font-serif text-lg">Nichts gefunden.</p>
              <ul className="mx-auto mt-2 max-w-md space-y-1 text-left text-sm muted">
                <li>• Versuche ein anderes oder kürzeres Wort — der Wortanfang genügt (ab vier Buchstaben).</li>
                {hasQuotes && (
                  <li>
                    • Mit Anführungszeichen suchst du eine genaue Wortfolge. Ohne sie findest du auch Texte, die nur
                    einzelne deiner Wörter enthalten.
                  </li>
                )}
                {filter && (
                  <li>
                    • Suche{" "}
                    <Link href={hrefFor(q)} className="btn-link">
                      überall statt nur in „{SEARCH_FILTER_LABEL[filter]}“
                    </Link>
                    .
                  </li>
                )}
                <li>
                  • Suchst du eine Person mit Namen?{" "}
                  <Link href={`/people?${new URLSearchParams({ q }).toString()}`} className="btn-link">
                    „{q}“ unter Personen suchen
                  </Link>
                </li>
              </ul>
            </div>
          ) : (
            <>
              <ol className="space-y-2" data-testid="search-hits">
                {result.hits.map((h, i) => (
                  <li key={`${h.kind}-${h.href}-${i}`} className="card p-3" data-testid="search-hit">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                      <Link href={h.href} className="group font-semibold leading-snug text-accent-800 hover:underline dark:text-accent-200">
                        <HitTitle title={h.title} />
                      </Link>
                      <span className="badge px-2 py-0 text-[11px]">{h.kindLabel}</span>
                    </div>
                    <p className="mt-1 text-sm leading-relaxed" data-testid="search-snippet">
                      {h.snippet.parts.map((p, k) =>
                        p.mark ? (
                          <mark key={k} className="rounded bg-amber-200/80 px-0.5 text-inherit dark:bg-amber-400/30">
                            {p.text}
                          </mark>
                        ) : (
                          <span key={k}>{p.text}</span>
                        ),
                      )}
                    </p>
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs muted">
                      <span>{MATCH_LABEL[h.match]}</span>
                      {h.source && h.kind === "CITATION" && (
                        <span>
                          Quelle:{" "}
                          <Link href={h.source.href} className="btn-link">
                            {h.source.title}
                          </Link>
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ol>
              <p className="text-sm muted">
                Suchst du eine Person mit Namen?{" "}
                <Link href={`/people?${new URLSearchParams({ q }).toString()}`} className="btn-link">
                  „{q}“ unter Personen suchen
                </Link>
                {" · "}
                <HelpLink to="sucheSinngemaess" label="Warum steht das hier?" />
              </p>
            </>
          )}
        </section>
      )}
    </div>
  );
}
