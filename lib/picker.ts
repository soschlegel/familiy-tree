/**
 * Regeln der Auswahlfelder (Person, Quelle) — reine Funktionen für Dienst,
 * Browser und Tests. Gesucht wird auf dem Server
 * (`searchPickablePersons`, `searchSourceOptions`); an den Browser geht nur
 * eine kurze Trefferliste.
 */

/** Treffer je Anfrage. Gibt es mehr, bittet das Feld um eine genauere Suche. */
export const PICKER_LIMIT = 20;

/** So viele Suchwörter zählen (wie in der Personensuche). */
export const MAX_SEARCH_WORDS = 8;

export type PickerResult<T> = {
  items: T[];
  /** Es gibt weitere (sichtbare) Treffer. Bewusst ohne Zahl. */
  more: boolean;
};

/** Suchtext → Wörter. */
export const searchWords = (q: string | null | undefined): string[] =>
  (q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);

/** Zeitraum [from, to) eines als Datum lesbaren Suchworts. */
export type DateTerm = {
  from: Date;
  to: Date;
  /** So genau muss das Datum erfasst sein, damit es zum Suchwort passt. */
  needs: "YEAR" | "MONTH" | "DAY";
};

export type PickerTerm = {
  text: string;
  /** Gesetzt, wenn das Wort auch ein Geburtsdatum sein kann. */
  date: DateTerm | null;
};

const utc = (y: number, m = 0, d = 1) => new Date(Date.UTC(y, m, d));

/**
 * „1850“ → das Jahr, „185“ → 1850 bis 1859 (beim Tippen), „03.1850“ → der
 * Monat, „12.03.1850“ → der Tag. Alles andere: null.
 */
export function dateTerm(word: string): DateTerm | null {
  const m = word.match(/^(?:(?:(\d{1,2})\.)?(\d{1,2})\.)?(\d{2,4})$/);
  if (!m) return null;
  const [, day, month, digits] = m;
  if (month && digits.length < 4) return null;
  const span = 10 ** (4 - digits.length);
  const year = Number(digits) * span;
  if (year < 1000) return null;
  if (!month) return { from: utc(year), to: utc(year + span), needs: "YEAR" };

  const mon = Number(month) - 1;
  if (mon < 0 || mon > 11) return null;
  if (!day) return { from: utc(year, mon), to: utc(year, mon + 1), needs: "MONTH" };
  const from = utc(year, mon, Number(day));
  // 31.02. gibt es nicht.
  if (from.getUTCMonth() !== mon || from.getUTCDate() !== Number(day)) return null;
  return { from, to: utc(year, mon, Number(day) + 1), needs: "DAY" };
}

/** Zusätze, die vor einem Datum nichts zur Suche beitragen („um 1850“). */
const DATE_PREFIX = new Set(["*", "um", "vor", "nach", "ca", "ca.", "etwa", "ab", "bis", "geb.", "geboren"]);

/**
 * Suchtext der Personenauswahl: Jedes Wort muss passen — auf einen Namen
 * oder auf das Geburtsdatum, das in jeder Zeile steht („Anna Becker 1850“).
 */
export function pickerTerms(q: string | null | undefined): PickerTerm[] {
  const terms = searchWords(q).map((text) => ({ text, date: dateTerm(text.replace(/^\*/, "")) }));
  return terms.filter((t, i) => !(DATE_PREFIX.has(t.text.toLowerCase()) && terms[i + 1]?.date));
}

export type PickerPerson = {
  id: string;
  givenName: string;
  familyName: string | null;
  birthDate: string | null;
  deathDate: string | null;
  birthDatePrecision?: string;
  birthDateQualifier?: string;
  deathDatePrecision?: string;
  deathDateQualifier?: string;
  birthDateTo?: string | null;
  birthDateToPrecision?: string;
  deathDateTo?: string | null;
  deathDateToPrecision?: string;
  birthDatePhrase?: string | null;
  deathDatePhrase?: string | null;
  /** Als verstorben erfasst, auch ohne Sterbedatum. */
  deceased?: boolean;
  /**
   * Nur bei Treffern, die nicht über den angezeigten Namen gefunden wurden:
   * über welchen („geb. Vogt“, „auch Meier“).
   */
  foundBy?: string | null;
};

export const pickerName = (p: Pick<PickerPerson, "givenName" | "familyName">): string =>
  [p.givenName, p.familyName].filter(Boolean).join(" ");

/**
 * Warum steht diese Person in der Liste, obwohl der angezeigte Name nicht
 * passt? Geburtsname, Rufname oder weiterer Name, der das erste nicht
 * erklärte Suchwort enthält; sonst null.
 */
export function foundByName(
  p: {
    givenName: string;
    familyName: string | null;
    birthName: string | null;
    nickname: string | null;
    names: { givenName: string | null; familyName: string | null; nickname: string | null }[];
  },
  terms: PickerTerm[],
): string | null {
  const has = (value: string | null, word: string) => Boolean(value?.toLowerCase().includes(word));
  for (const { text } of terms) {
    const word = text.toLowerCase();
    if (has(p.givenName, word) || has(p.familyName, word)) continue;
    if (has(p.birthName, word)) return `geb. ${p.birthName}`;
    if (has(p.nickname, word)) return `genannt ${p.nickname}`;
    const other = p.names.find((n) => has(n.givenName, word) || has(n.familyName, word) || has(n.nickname, word));
    if (other) return `auch ${[other.givenName, other.familyName].filter(Boolean).join(" ") || other.nickname}`;
  }
  return null;
}
