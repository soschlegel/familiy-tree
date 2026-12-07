/**
 * Gleiche Untereinträge erkennen: Ereignisse, Quellen und Belege, die ein
 * zweiter Import (oder eine Rundreise App → fremdes Programm → App) an einer
 * schon vorhandenen Person ein zweites Mal brächte. Reine Funktionen ohne
 * Datenbank; benutzt vom GEDCOM-Import (lib/services/gedcom-import.ts,
 * wiederverwenden statt doppelt anlegen) und von der Admin-Aktion „Doppelte
 * Einträge zusammenlegen“ (lib/services/import-cleanup.ts).
 *
 * Entscheidungen des Eigentümers (07.12.2026):
 * - Nur EXAKT Gleiches wird automatisch wiederverwendet bzw. zusammengelegt;
 *   Ähnliches nie (Ergebnis „similar“ ist für spätere Vorschläge gedacht).
 * - Ort: Haben beide Seiten eine Ortszuordnung (Ortskennung, siehe
 *   lib/services/place-pages.ts `placeRefOf`), zählt nur sie. Fehlt sie auf
 *   beiden Seiten, wird der bereinigte Text verglichen (Groß-/Kleinschreibung,
 *   Leerraum: `placeKey`). Hat nur eine Seite eine Zuordnung, gilt es nicht
 *   als sicher gleich.
 * - Nur in der Datumsschärfe verschieden („1923“ / „nach 31.08.1923“): nicht
 *   gleich.
 * - Falsche Zusammenführungen sind der schlimmste Fehler — im Zweifel
 *   „verschieden“ bzw. „ähnlich“.
 *
 * Bereinigung von Altfällen: Bei Arten ohne echten Wert (lib/events.ts,
 * `eventHasValue`) zählen `value` und `notes` als EIN Beschreibungstext —
 * „Text in value“ und „derselbe Text in notes“ sind gleich. Belege an einer
 * Partnerschaft ohne Ereignis: `PARTNERSHIP` und `OTHER` sind gleich (der
 * Import ordnete Belege an der Familie früher `OTHER` zu).
 */
import { sameFuzzyDate, toFuzzyDate, type FuzzyDate } from "./dates";
import { eventHasValue } from "./events";
import { refinesDate } from "./merge-rules";
import { placeKey } from "./places/normalize";

export type Equality = "same" | "similar" | "different";

/** Freitext bereinigt: Leerraum vereinheitlicht, leer → null. Groß-/Kleinschreibung zählt. */
export function normText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).normalize("NFC").replace(/\s+/g, " ").trim();
  return s || null;
}

/** Ortstext bereinigt wie der Schlüssel der Ortstabelle (Groß-/Kleinschreibung, Leerraum). */
export function normPlace(v: unknown): string | null {
  const s = normText(v);
  return s ? placeKey(s) : null;
}

const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? String(v) : d.toISOString();
};

// ---------------------------------------------------------------------------
// Ereignisse
// ---------------------------------------------------------------------------

/** Spalten eines Ereignisses, wie sie in der Datenbank stehen. */
export type EventLike = {
  type: string;
  label?: string | null;
  isAlternative?: boolean | null;
  date?: Date | string | null;
  datePrecision?: string | null;
  dateQualifier?: string | null;
  dateTo?: Date | string | null;
  dateToPrecision?: string | null;
  datePhrase?: string | null;
  place?: string | null;
  address?: string | null;
  value?: string | null;
  cause?: string | null;
  age?: string | null;
  agency?: string | null;
  notes?: string | null;
};

/**
 * Ortskennung zu einem Ortstext (zugeordneter Ort) oder null (nicht
 * zugeordnet). Der Aufrufer löst sie vorher gesammelt auf.
 */
export type PlaceRefOf = (text: string | null | undefined) => string | null;

function fuzzyOf(e: EventLike): FuzzyDate | null {
  return toFuzzyDate(e.date ?? null, e.datePrecision ?? "DAY", e.dateQualifier ?? "EXACT", e.dateTo ?? null, e.dateToPrecision ?? "DAY");
}

/**
 * Beschreibungstext und Wert eines Ereignisses für den Vergleich. Bei Arten
 * ohne echten Wert sind `value` und `notes` ein gemeinsamer Text (Altfälle:
 * derselbe Text einmal in value, einmal in notes).
 */
export function eventTexts(e: EventLike): { value: string | null; text: string | null } {
  if (eventHasValue(e.type)) return { value: normText(e.value), text: normText(e.notes) };
  const parts = [normText(e.value), normText(e.notes)].filter((x): x is string => Boolean(x));
  // Gleicher Text in beiden Feldern zählt einmal.
  const uniq = [...new Set(parts)];
  return { value: null, text: uniq.length ? uniq.join(" ") : null };
}

/**
 * Grober Schlüssel zum Vorsortieren (Art, Zweitangabe, Datum samt Schärfe,
 * Wortlaut): Nur Einträge mit gleichem Schlüssel können „gleich“ sein.
 */
export function eventBucketKey(e: EventLike): string {
  return JSON.stringify([
    e.type,
    normText(e.label),
    Boolean(e.isAlternative),
    iso(e.date),
    e.date ? (e.datePrecision ?? "DAY") : null,
    e.date ? (e.dateQualifier ?? "EXACT") : null,
    iso(e.dateTo),
    e.dateTo ? (e.dateToPrecision ?? "DAY") : null,
    normText(e.datePhrase),
  ]);
}

/** Ort zweier Ereignisse nach der Regel des Eigentümers. */
export function comparePlaces(a: string | null | undefined, b: string | null | undefined, placeRefOf: PlaceRefOf): Equality {
  const ta = normPlace(a);
  const tb = normPlace(b);
  if (!ta && !tb) return "same";
  if (!ta || !tb) return "different";
  const ra = placeRefOf(a);
  const rb = placeRefOf(b);
  if (ra && rb) return ra === rb ? "same" : "different";
  if (!ra && !rb) return ta === tb ? "same" : "different";
  // Nur eine Seite zugeordnet: nicht sicher gleich.
  return ta === tb ? "same" : "similar";
}

/**
 * Zwei Ereignisse desselben Trägers vergleichen. „same“ nur bei gleicher
 * Art/Bezeichnung/Zweitangabe, gleichem Datum (Anker, Schärfe, Zusatz,
 * Bereichsende, Wortlaut), gleichem Ort (Regel oben) und gleichen Texten
 * (Wert bzw. Beschreibung, Anschrift, Ursache, Alter, Stelle).
 * „similar“: alles andere gleich, aber das Datum nur in der Schärfe
 * verschieden oder der Ort nur einseitig zugeordnet.
 */
export function compareEvents(a: EventLike, b: EventLike, placeRefOf: PlaceRefOf): Equality {
  if (a.type !== b.type || normText(a.label) !== normText(b.label) || Boolean(a.isAlternative) !== Boolean(b.isAlternative)) return "different";
  const ta = eventTexts(a);
  const tb = eventTexts(b);
  if (ta.value !== tb.value || ta.text !== tb.text) return "different";
  for (const f of ["address", "cause", "age", "agency"] as const) if (normText(a[f]) !== normText(b[f])) return "different";

  let result: Equality = "same";
  const da = fuzzyOf(a);
  const db = fuzzyOf(b);
  const sameDate = sameFuzzyDate(da, db) && normText(a.datePhrase) === normText(b.datePhrase);
  if (!sameDate) {
    const close = da && db && (refinesDate(da, db) || refinesDate(db, da) || da.date.getUTCFullYear() === db.date.getUTCFullYear());
    if (!close) return "different";
    result = "similar";
  }
  const place = comparePlaces(a.place, b.place, placeRefOf);
  if (place === "different") return "different";
  if (place === "similar") result = "similar";
  return result;
}

// ---------------------------------------------------------------------------
// Quellen
// ---------------------------------------------------------------------------

export type SourceLike = {
  title: string;
  kind?: string | null;
  kindLabel?: string | null;
  provider?: string | null;
  author?: string | null;
  repository?: string | null;
  callNumber?: string | null;
  url?: string | null;
  date?: Date | string | null;
  datePrecision?: string | null;
  dateQualifier?: string | null;
  dateTo?: Date | string | null;
  dateToPrecision?: string | null;
  datePhrase?: string | null;
  notes?: string | null;
};

const SOURCE_TEXT_FIELDS = ["kindLabel", "provider", "author", "repository", "callNumber", "url", "datePhrase", "notes"] as const;

/** Grober Schlüssel zum Vorsortieren: Titel und Art. */
export function sourceBucketKey(s: SourceLike): string {
  return JSON.stringify([normText(s.title), s.kind ?? "OTHER"]);
}

/**
 * Zwei Quellen vergleichen: „same“ nur, wenn Titel, Art und alle weiteren
 * Angaben (freie Art, Anbieter, Verfasser, Archiv, Signatur, Adresse, Datum,
 * Notizen/Abschrift) gleich sind. „similar“: gleicher Titel, sonst etwas
 * verschieden. Ob zwei gleiche Quellen wirklich dieselbe sind (gleicher Titel
 * in anderer Familie!), entscheidet der Aufrufer zusätzlich über den Bezug.
 */
export function compareSources(a: SourceLike, b: SourceLike): Equality {
  if (normText(a.title) !== normText(b.title)) return "different";
  if ((a.kind ?? "OTHER") !== (b.kind ?? "OTHER")) return "similar";
  for (const f of SOURCE_TEXT_FIELDS) if (normText(a[f]) !== normText(b[f])) return "similar";
  const da = toFuzzyDate(a.date ?? null, a.datePrecision ?? "DAY", a.dateQualifier ?? "EXACT", a.dateTo ?? null, a.dateToPrecision ?? "DAY");
  const db = toFuzzyDate(b.date ?? null, b.datePrecision ?? "DAY", b.dateQualifier ?? "EXACT", b.dateTo ?? null, b.dateToPrecision ?? "DAY");
  if (!sameFuzzyDate(da, db)) return "similar";
  return "same";
}

// ---------------------------------------------------------------------------
// Belege
// ---------------------------------------------------------------------------

export type CitationLike = {
  sourceId: string;
  personId?: string | null;
  relationshipId?: string | null;
  eventId?: string | null;
  fact: string;
  detail?: string | null;
  url?: string | null;
  confidence?: string | null;
  text?: string | null;
};

/**
 * Fakt für den Vergleich: An einer Beziehung ohne Ereignis sind
 * `PARTNERSHIP` und `OTHER` derselbe Beleg (Partnerschaft — Belege an einer
 * Eltern-Kind-Beziehung tragen `PARENTAGE`).
 */
export function citationFactKey(c: CitationLike): string {
  if (c.relationshipId && !c.eventId && (c.fact === "PARTNERSHIP" || c.fact === "OTHER")) return "PARTNERSHIP|OTHER";
  return c.fact;
}

/**
 * Schlüssel eines Belegs: gleich genau dann, wenn „same“. Bei einem Beleg zu
 * einem Ereignis zählt das Ereignis (sein Träger steht ohnehin fest).
 */
export function citationKeyExact(c: CitationLike): string {
  return JSON.stringify([
    c.sourceId,
    c.eventId ? null : (c.personId ?? null),
    c.eventId ? null : (c.relationshipId ?? null),
    c.eventId ?? null,
    citationFactKey(c),
    normText(c.detail),
    normText(c.url),
    c.confidence ?? null,
    normText(c.text),
  ]);
}

/** Zwei Belege: gleiche Quelle, gleicher Bezug, gleicher Fakt, gleiche Fundstelle, Adresse, Verlässlichkeit und Text. */
export function compareCitations(a: CitationLike, b: CitationLike): Equality {
  if (citationKeyExact(a) === citationKeyExact(b)) return "same";
  const target = (c: CitationLike) => (c.eventId ? `E|${c.eventId}` : `${c.personId ?? ""}|${c.relationshipId ?? ""}`);
  return a.sourceId === b.sourceId && target(a) === target(b) ? "similar" : "different";
}
