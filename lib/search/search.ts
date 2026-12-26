/**
 * Suche über die Freitexte: Volltext UND sinngemäß, zusammengeführt per
 * Reciprocal Rank Fusion (k = 60) — wie im Vorbild „Digital Brain“.
 *
 * - Volltext: `tsv @@ to_tsquery('simple', …)` über die gefaltete Form
 *   (text.ts), Wörter mit ODER, ab 4 Zeichen Präfix; bis zu 50 Kandidaten.
 *   Wortfolgen in Anführungszeichen sind Pflicht (`phraseto_tsquery`, `<->`);
 *   dann zählen die übrigen Wörter nur für den Rang, und die sinngemäße
 *   Suche ordnet nur noch Abschnitte mit der Wortfolge mit ein.
 *   Rang ts_rank (normalisiert nach Länge) statt ts_rank_cd wie im Vorbild:
 *   bei häufigen Wörtern (zehntausende Treffer) gemessen 40-mal schneller.
 * - Sinngemäß: Anfrage mit `query: ` einbetten, Kosinus-Ähnlichkeit gegen die
 *   Vektoren aller für den Benutzer sichtbaren Abschnitte (Rechnung im
 *   Prozess, vector-cache.ts); nur ab SEARCH_MIN_SIMILARITY (Standard 0,80,
 *   0 = aus); bis zu 50 Kandidaten. Ohne Modell (abgeschaltet, noch nicht
 *   geladen, Fehler) oder ohne Vektoren gibt es nur Volltext.
 * - Rechte: beide Kandidatenlisten entstehen nur aus den sichtbaren
 *   Abschnitten (visibility.ts, Vorauswahl in der Abfrage) — ein
 *   unsichtbarer Abschnitt wird weder gezählt noch bewertet noch
 *   beschrieben; die Treffer prüft eine zweite Abfrage am heutigen Stand.
 * - Je Eintrag ein Treffer (der beste Abschnitt), mit Ausschnitt und
 *   Hervorhebung der Suchwörter, Titel und Link aus dem heutigen Stand.
 */
/** Umgebungsvariablen (process.env oder ein Ersatz in Tests). */
type Env = Record<string, string | undefined>;

import { Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import type { Scope } from "../scope";
import { iso } from "../services/dto";
import { lifeSpan } from "../tree-layout";
import { PERSON_NAME_TYPE_LABEL, eventTitle, type EventTypeName, type PersonNameTypeName } from "../events";
import { SEARCH_KINDS, SEARCH_KIND_LABEL, type SearchKind } from "./documents";
import { dot, getEmbedder } from "./embedder";
import { reciprocalRankFusion } from "./rrf";
import { makeSnippet, parseQuery, toTsQuery, type Snippet } from "./text";
import { vectorsFor } from "./vector-cache";
import { stillVisibleSql, visibleChunks } from "./visibility";

/** Filter „Art“ auf der Suchseite (und im MCP-Werkzeug). */
export const SEARCH_FILTERS = ["personen", "ereignisse", "beziehungen", "quellen", "belege"] as const;
export type SearchFilter = (typeof SEARCH_FILTERS)[number];

export const SEARCH_FILTER_LABEL: Record<SearchFilter, string> = {
  personen: "Notizen zu Personen",
  ereignisse: "Lebensereignisse",
  beziehungen: "Beziehungen",
  quellen: "Quellen",
  belege: "Belege",
};

const FILTER_KINDS: Record<SearchFilter, SearchKind[]> = {
  personen: ["PERSON", "PERSON_NAME"],
  ereignisse: ["EVENT"],
  beziehungen: ["RELATIONSHIP"],
  quellen: ["SOURCE"],
  belege: ["CITATION"],
};

export const CANDIDATES = 50;
export const MAX_QUERY_LENGTH = 200;
export const DEFAULT_LIMIT = 30;
/** Längstens so lange auf das Modell warten, sonst nur Volltext. */
const MODEL_WAIT_MS = 4000;

export function minSimilarity(env: Env = process.env): number {
  const raw = env.SEARCH_MIN_SIMILARITY?.trim().replace(",", ".");
  if (!raw) return 0.8;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 && v < 1 ? v : 0.8;
}

export type SearchHit = {
  kind: SearchKind;
  /** Was für ein Text: „Notiz zur Person“, „Beruf“, „Beleg“ … */
  kindLabel: string;
  /** Wozu er gehört: Name der Person (mit Lebensjahren), Paar, Quelle. */
  title: string;
  href: string;
  /** Person, zu der der Treffer führt (bei Beziehungen die erste); null bei Quellen. */
  personId: string | null;
  /** Bei Quellen und Belegen: die Quelle. */
  source: { id: string; title: string; href: string } | null;
  snippet: Snippet;
  /** wörtlich, sinngemäß oder beides. */
  match: "text" | "sinn" | "beides";
  similarity: number | null;
  score: number;
};

export type SearchResult = {
  query: string;
  hits: SearchHit[];
  /** aktiv = sinngemäße Suche lief mit; aus = abgeschaltet/kein Modell; leer = noch keine Vektoren. */
  semantic: "aktiv" | "aus" | "leer";
};

type ChunkInfo = {
  id: number;
  kind: SearchKind;
  content: string;
  personId: string | null;
  personNameId: string | null;
  eventId: string | null;
  relationshipId: string | null;
  sourceId: string | null;
  citationId: string | null;
};

const entityOf = (c: ChunkInfo) =>
  c.personId ?? c.personNameId ?? c.eventId ?? c.relationshipId ?? c.sourceId ?? c.citationId ?? "";

function kindsFor(filter: SearchFilter | null | undefined): SearchKind[] {
  return filter ? FILTER_KINDS[filter] : [...SEARCH_KINDS];
}

/**
 * Wortvergleich. Ohne Wortfolgen: Wörter mit ODER (`tsq`). Mit Wortfolgen:
 * jede ist Pflicht (`phraseto_tsquery`, mit UND verknüpft), die übrigen
 * Wörter zählen nur für den Rang. `phraseto_tsquery` zerlegt den Text mit
 * demselben Zerleger wie der Index und kennt keine Operatoren — die Eingabe
 * geht als Parameter hinein, nichts wird zusammengeklebt.
 */
async function textCandidates(scope: Scope, tsq: string | null, phrases: string[], kinds: SearchKind[]): Promise<number[]> {
  const words = tsq ? Prisma.sql`to_tsquery('simple', ${tsq})` : null;
  const must = phrases.length
    ? Prisma.join(phrases.map((p) => Prisma.sql`phraseto_tsquery('simple', ${p})`), " && ")
    : words;
  if (!must) return [];
  const rank = phrases.length && words ? Prisma.sql`(${must}) || ${words}` : must;
  // Rang in einer schmalen Zwischenmenge (Kennung, Rang) — sonst sortiert
  // Postgres die ganzen Zeilen samt tsvector (gemessen: Sekunden statt ms).
  const vis = visibleChunks(scope, kinds);
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    WITH ${vis.cte},
    m AS MATERIALIZED (
      SELECT c.id, ts_rank(c.tsv, x.rq, 1) AS r FROM "SearchChunk" c, (SELECT ${must} AS q, ${rank} AS rq) x
      WHERE c.tsv @@ x.q AND ${vis.cond}
    )
    SELECT id FROM m ORDER BY r DESC, id LIMIT ${CANDIDATES}`;
  return rows.map((r) => r.id);
}

async function queryVector(q: string): Promise<Float32Array | null> {
  const loading = getEmbedder();
  if (!loading) return null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const embed = await Promise.race([
      loading,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), MODEL_WAIT_MS);
      }),
    ]);
    if (!embed) return null;
    const [v] = await embed([`query: ${q}`]);
    return v ?? null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function vectorCandidates(
  scope: Scope,
  qv: Float32Array,
  kinds: SearchKind[],
): Promise<{ ids: number[]; sims: Map<number, number>; any: boolean }> {
  // Kennungen als ein Feld statt Zeile je Abschnitt — spart bei zehntausenden die Umwandlung.
  const vis = visibleChunks(scope, kinds);
  const rows = await prisma.$queryRaw<{ ids: number[] }[]>`
    WITH ${vis.cte}
    SELECT coalesce(array_agg(c.id), '{}') AS ids FROM "SearchChunk" c
    WHERE c."embeddedAt" IS NOT NULL AND ${vis.cond}`;
  const vectors = await vectorsFor(rows[0]?.ids ?? []);
  const min = minSimilarity();
  const scored: { id: number; s: number }[] = [];
  for (const [id, v] of vectors) {
    const s = dot(qv, v);
    if (s >= min) scored.push({ id, s });
  }
  scored.sort((a, b) => b.s - a.s || a.id - b.id);
  const top = scored.slice(0, CANDIDATES);
  return { ids: top.map((t) => t.id), sims: new Map(top.map((t) => [t.id, t.s])), any: vectors.size > 0 };
}

/** Suche für einen Benutzer — nur, was er sehen darf. */
export async function searchNotes(
  scope: Scope,
  input: { q: string; filter?: SearchFilter | null; limit?: number },
): Promise<SearchResult> {
  const q = input.q.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
  const limit = Math.max(1, Math.min(50, Math.floor(input.limit ?? DEFAULT_LIMIT)));
  if (!q) return { query: q, hits: [], semantic: "aus" };
  const kinds = kindsFor(input.filter);
  const { tokens, phrases, phraseWords, plain } = parseQuery(q);
  const tsq = toTsQuery(tokens);

  const [textIds, qv] = await Promise.all([
    textCandidates(scope, tsq, phrases, kinds),
    plain ? queryVector(plain) : Promise.resolve(null),
  ]);
  let semantic: SearchResult["semantic"] = "aus";
  let vec = { ids: [] as number[], sims: new Map<number, number>(), any: false };
  if (qv) {
    vec = await vectorCandidates(scope, qv, kinds);
    semantic = vec.any ? "aktiv" : "leer";
    // Mit Wortfolge: Bedeutung nur als Rangsignal für Abschnitte, die die
    // Wortfolge(n) enthalten — nie ein Treffer ohne sie.
    if (phrases.length) {
      const allowed = new Set(textIds);
      vec.ids = vec.ids.filter((id) => allowed.has(id));
    }
  }

  const fused = reciprocalRankFusion<number>([textIds, vec.ids]);
  if (fused.length === 0) return { query: q, hits: [], semantic };

  // Stufe 2 der Rechte (visibility.ts): die Kandidaten am heutigen Stand der Einträge prüfen.
  const allowed = await prisma.$queryRaw<{ id: number }[]>(stillVisibleSql(scope, fused.map((f) => f.id)));
  const chunks = await prisma.$queryRaw<ChunkInfo[]>`
    SELECT id, kind, content, "personId", "personNameId", "eventId", "relationshipId", "sourceId", "citationId"
    FROM "SearchChunk" WHERE id = ANY(${allowed.map((a) => a.id)}::int[])`;
  const byId = new Map(chunks.map((c) => [c.id, c]));

  // Je Eintrag der beste Abschnitt.
  const picked: { chunk: ChunkInfo; score: number; ranks: (number | null)[] }[] = [];
  const seen = new Set<string>();
  for (const f of fused) {
    const c = byId.get(f.id);
    if (!c) continue;
    const key = `${c.kind}:${entityOf(c)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push({ chunk: c, score: f.score, ranks: f.ranks });
    if (picked.length >= limit) break;
  }

  const described = await describe(picked.map((p) => p.chunk));
  const hits: SearchHit[] = [];
  for (const p of picked) {
    const d = described.get(p.chunk.id);
    if (!d) continue; // Eintrag inzwischen gelöscht
    const inText = p.ranks[0] !== null;
    const inVec = p.ranks[1] !== null;
    hits.push({
      kind: p.chunk.kind,
      kindLabel: d.kindLabel,
      title: d.title,
      href: d.href,
      personId: d.personId,
      source: d.source,
      snippet: makeSnippet(p.chunk.content, tokens, undefined, phraseWords),
      match: inText && inVec ? "beides" : inText ? "text" : "sinn",
      similarity: vec.sims.get(p.chunk.id) ?? null,
      score: p.score,
    });
  }
  return { query: q, hits, semantic };
}

// ---------------------------------------------------------------------------
// Beschreibung der Treffer (heutiger Stand)
// ---------------------------------------------------------------------------

/** Name und was die Lebensspanne braucht (lifeSpan). */
type PersonRow = { id: string; givenName: string; familyName: string | null; birthDate: Date | null; deathDate: Date | null } & Omit<
  Partial<Prisma.PersonGetPayload<{ select: typeof personSelect }>>,
  "id" | "givenName" | "familyName" | "birthDate" | "deathDate"
>;
type Described = { kindLabel: string; title: string; href: string; personId: string | null; source: SearchHit["source"] };

const personSelect = {
  id: true,
  givenName: true,
  familyName: true,
  birthDate: true,
  birthDatePrecision: true,
  birthDateQualifier: true,
  birthDateTo: true,
  birthDateToPrecision: true,
  birthDatePhrase: true,
  deathDate: true,
  deathDatePrecision: true,
  deathDateQualifier: true,
  deathDateTo: true,
  deathDateToPrecision: true,
  deathDatePhrase: true,
  deceased: true,
  deathPlace: true,
  deathCause: true,
} as const;

/** „Anna Beispiel (um 1850 – vor 1900)“ — Lebensdaten wie überall über lifeSpan. */
export function personLabel(p: PersonRow): string {
  const name = [p.givenName, p.familyName].filter(Boolean).join(" ") || "Unbekannt";
  const span = lifeSpan({
    ...p,
    birthDate: iso(p.birthDate),
    birthDateTo: iso(p.birthDateTo),
    deathDate: iso(p.deathDate),
    deathDateTo: iso(p.deathDateTo),
  });
  return span ? `${name} (${span})` : name;
}

const personHref = (id: string) => `/people/${encodeURIComponent(id)}`;
const sourceHref = (id: string) => `/sources/${encodeURIComponent(id)}`;

type RelRow = { id: string; type: "PARENT_OF" | "PARTNER_OF"; fromPerson: PersonRow; toPerson: PersonRow };

/** Treffer an einer Person. */
const atPerson = (kindLabel: string, p: PersonRow, source: SearchHit["source"] = null): Described => ({
  kindLabel,
  title: personLabel(p),
  href: personHref(p.id),
  personId: p.id,
  source,
});

/** Treffer an einer Beziehung — der Link führt zur ersten Person. */
const atRelationship = (kindLabel: string, r: RelRow, source: SearchHit["source"] = null): Described => ({
  kindLabel,
  title: `${personLabel(r.fromPerson)} und ${personLabel(r.toPerson)}`,
  href: personHref(r.fromPerson.id),
  personId: r.fromPerson.id,
  source,
});

async function describe(chunks: ChunkInfo[]): Promise<Map<number, Described>> {
  const ids = (k: keyof ChunkInfo) => [...new Set(chunks.map((c) => c[k]).filter((v): v is string => typeof v === "string"))];
  const relSelect = { id: true, type: true, fromPerson: { select: personSelect }, toPerson: { select: personSelect } } as const;
  const [persons, names, events, rels, sources, citations] = await Promise.all([
    prisma.person.findMany({ where: { id: { in: ids("personId") } }, select: personSelect }),
    prisma.personName.findMany({
      where: { id: { in: ids("personNameId") } },
      select: { id: true, type: true, givenName: true, familyName: true, person: { select: personSelect } },
    }),
    prisma.event.findMany({
      where: { id: { in: ids("eventId") } },
      select: { id: true, type: true, label: true, person: { select: personSelect }, relationship: { select: relSelect } },
    }),
    prisma.relationship.findMany({ where: { id: { in: ids("relationshipId") } }, select: relSelect }),
    prisma.source.findMany({ where: { id: { in: ids("sourceId") } }, select: { id: true, title: true } }),
    prisma.citation.findMany({
      where: { id: { in: ids("citationId") } },
      select: {
        id: true,
        source: { select: { id: true, title: true } },
        person: { select: personSelect },
        relationship: { select: relSelect },
        event: { select: { type: true, label: true } },
      },
    }),
  ]);
  const P = new Map(persons.map((x) => [x.id, x]));
  const N = new Map(names.map((x) => [x.id, x]));
  const E = new Map(events.map((x) => [x.id, x]));
  const R = new Map(rels.map((x) => [x.id, x as RelRow]));
  const S = new Map(sources.map((x) => [x.id, x]));
  const C = new Map(citations.map((x) => [x.id, x]));

  const out = new Map<number, Described>();
  for (const c of chunks) {
    let d: Described | null = null;
    if (c.kind === "PERSON" && c.personId) {
      const p = P.get(c.personId);
      if (p) d = atPerson(SEARCH_KIND_LABEL.PERSON, p);
    } else if (c.kind === "PERSON_NAME" && c.personNameId) {
      const n = N.get(c.personNameId);
      if (n) {
        const name = [n.givenName, n.familyName].filter(Boolean).join(" ");
        const label = PERSON_NAME_TYPE_LABEL[n.type as PersonNameTypeName] ?? "Name";
        d = atPerson(`Notiz zum Namen (${label}${name ? `: ${name}` : ""})`, n.person);
      }
    } else if (c.kind === "EVENT" && c.eventId) {
      const e = E.get(c.eventId);
      if (e) {
        const label = eventTitle({ type: e.type as EventTypeName, label: e.label });
        if (e.person) d = atPerson(label, e.person);
        else if (e.relationship) d = atRelationship(label, e.relationship as RelRow);
      }
    } else if (c.kind === "RELATIONSHIP" && c.relationshipId) {
      const r = R.get(c.relationshipId);
      if (r) d = atRelationship(r.type === "PARENT_OF" ? "Notiz zu Eltern und Kind" : "Notiz zur Partnerschaft", r);
    } else if (c.kind === "SOURCE" && c.sourceId) {
      const s = S.get(c.sourceId);
      if (s) {
        const source = { id: s.id, title: s.title, href: sourceHref(s.id) };
        d = { kindLabel: "Quelle: Abschrift/Notiz", title: s.title, href: source.href, personId: null, source };
      }
    } else if (c.kind === "CITATION" && c.citationId) {
      const ci = C.get(c.citationId);
      if (ci) {
        const fact = ci.event ? ` zu „${eventTitle({ type: ci.event.type as EventTypeName, label: ci.event.label })}“` : "";
        const source = { id: ci.source.id, title: ci.source.title, href: sourceHref(ci.source.id) };
        if (ci.person) d = atPerson(`Beleg${fact}`, ci.person, source);
        else if (ci.relationship) d = atRelationship(`Beleg${fact}`, ci.relationship as RelRow, source);
      }
    }
    if (d) out.set(c.id, d);
  }
  return out;
}
