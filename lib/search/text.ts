/**
 * Suche über die Freitexte: reine Textbausteine (ohne Datenbank).
 *
 * - `fold`: Vergleichsform für den Volltext. Kleinschreibung, Umlaute und ß
 *   ausgeschrieben (ä → ae, ß → ss), übrige Akzente entfernt (é → e). So
 *   findet „Mueller“ auch „Müller“ und umgekehrt, „Strasse“ auch „Straße“ —
 *   alte Abschriften schreiben beides. Im Index steht der gefaltete Text
 *   (`to_tsvector('simple', fold(text))`), die Anfrage wird ebenso gefaltet.
 * - Konfiguration 'simple' statt 'german' (wie im Vorbild „Digital Brain“):
 *   keine Stammformbildung, die bei alten Schreibweisen, Namen und Orten eher
 *   falsch zusammenlegt als hilft; Wortformen deckt die Präfixsuche ab
 *   (ab 4 Zeichen: „Schmied“ trifft „Schmiedemeister“), Bedeutungsnähe die
 *   sinngemäße Suche.
 * - Wörter mit ODER verknüpft: Fragen in natürlicher Sprache enthalten selten
 *   alle Wörter wörtlich; die Rangfolge (mehr Treffer = weiter vorn) und die
 *   Zusammenführung mit der sinngemäßen Suche sortieren das aus.
 * - Wortfolgen in Anführungszeichen (`parseQuery`, wie bei Google): Pflicht,
 *   genau in dieser Reihenfolge direkt hintereinander, ohne Präfix und ohne
 *   Füllwort-Filter. Postgres baut sie selbst (`phraseto_tsquery`, siehe
 *   search.ts) — derselbe Zerleger wie beim Index, kein Zusammenkleben.
 */

const STOPWORDS_RAW =
  "der die das den dem des ein eine einer eines einem einen und oder aber ist sind war waren wird werden wie was wer wo " +
  "wann warum welche welcher welches mit von zu zum zur im in am an auf aus bei für über unter nach vor um es ich du er sie wir ihr " +
  "man nicht kein keine auch noch nur so sich mir mich dir dich uns euch hat habe haben hatte gibt gab kann können soll sollte muss " +
  "the a an and or of to in on at for with is are was were be by as it this that what how why who which do does";

/** Einzelnes Zeichen in die Vergleichsform (ein oder zwei Zeichen, ggf. leer). */
function foldChar(ch: string): string {
  switch (ch) {
    case "ä":
    case "Ä":
      return "ae";
    case "ö":
    case "Ö":
      return "oe";
    case "ü":
    case "Ü":
      return "ue";
    case "ß":
    case "ẞ":
      return "ss";
  }
  const lower = ch.toLowerCase();
  // Akzente u. Ä. abtrennen und weglassen (é → e, ç → c).
  return lower.normalize("NFD").replace(/\p{M}+/gu, "");
}

/** Vergleichsform eines Texts (siehe Kopfkommentar). */
export function fold(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) out += foldChar(ch);
  return out;
}

/**
 * Vergleichsform samt Rückabbildung: `map[i]` ist die Position im
 * Ausgangstext, aus der das gefaltete Zeichen `i` stammt (für die
 * Hervorhebung im Ausschnitt).
 */
export function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  let pos = 0;
  for (const ch of text) {
    const f = foldChar(ch);
    for (let k = 0; k < f.length; k++) map.push(pos);
    folded += f;
    pos += ch.length;
  }
  map.push(pos);
  return { folded, map };
}

const STOPWORDS = new Set(STOPWORDS_RAW.split(" ").map(fold));

/** Suchwörter: gefaltet, nur Buchstaben/Ziffern, ohne Füllwörter, höchstens 24. */
export function queryTokens(query: string): string[] {
  const words = fold(query).match(/[\p{L}\p{N}]+/gu) ?? [];
  const out: string[] = [];
  for (const w of words) {
    if (w.length < 2 || STOPWORDS.has(w) || out.includes(w)) continue;
    out.push(w);
    if (out.length >= 24) break;
  }
  return out;
}

/**
 * Anführungszeichen, die eine Wortfolge öffnen oder schließen: gerade (")
 * und typografische („“ ” » «). Nachsichtig: Jedes davon wechselt zwischen
 * „außen“ und „innen“ — auch ungleiche Paare wie „…" gelten. Einfache
 * Anführungszeichen bewusst nicht (Apostroph in Namen und Abkürzungen).
 */
const QUOTE_CHARS = /["„“”»«]/;

export type ParsedQuery = {
  /** Wortfolgen in Vergleichsform (gefaltet, Leerraum zusammengezogen), ohne Doppelte — jede ist Pflicht. */
  phrases: string[];
  /** Je Wortfolge ihre Wörter (Buchstaben/Ziffern) — für die Hervorhebung. */
  phraseWords: string[][];
  /** Suchwörter außerhalb der Anführungszeichen (`queryTokens`). */
  tokens: string[];
  /** Anfrage ohne Anführungszeichen (für die sinngemäße Suche). */
  plain: string;
};

/**
 * Zerlegt die Anfrage in Wortfolgen (in Anführungszeichen) und übrige
 * Suchwörter. Ein nicht geschlossenes Anführungszeichen macht den Rest zur
 * Wortfolge; leere Anführungszeichen (auch nur Satzzeichen darin) zählen
 * nicht. Ein Durchlauf über die Zeichen, keine Rückverfolgung.
 */
export function parseQuery(query: string): ParsedQuery {
  const segments = query.split(QUOTE_CHARS);
  const outside: string[] = [];
  const phrases: string[] = [];
  const phraseWords: string[][] = [];
  segments.forEach((segment, i) => {
    if (i % 2 === 0) {
      outside.push(segment);
      return;
    }
    const folded = fold(segment).replace(/\s+/g, " ").trim();
    const words = folded.match(/[\p{L}\p{N}]+/gu);
    if (!words || phrases.includes(folded)) return;
    phrases.push(folded);
    phraseWords.push(words);
  });
  return {
    phrases,
    phraseWords,
    tokens: queryTokens(outside.join(" ")),
    plain: segments.join(" ").replace(/\s+/g, " ").trim(),
  };
}

/** Ab dieser Länge sucht ein Wort auch als Wortanfang („Schmied“ → „Schmiedemeister“). */
export const PREFIX_MIN = 4;

/**
 * tsquery-Text für to_tsquery('simple', $1). Die Wörter bestehen nur aus
 * Buchstaben/Ziffern — Operatoren der tsquery-Syntax lassen sich so nicht
 * einschleusen; der Text geht trotzdem als Parameter an Postgres.
 */
export function toTsQuery(tokens: readonly string[]): string | null {
  if (tokens.length === 0) return null;
  return tokens.map((t) => (t.length >= PREFIX_MIN ? `${t}:*` : t)).join(" | ");
}

// ---------------------------------------------------------------------------
// Ausschnitt mit Hervorhebung
// ---------------------------------------------------------------------------

export type SnippetPart = { text: string; mark: boolean };
export type Snippet = { parts: SnippetPart[]; text: string };

type Range = [number, number];

/**
 * Fundstellen im Ausgangstext, aufsteigend und ohne Überlappung:
 * Wortfolgen als ein Bereich vom ersten bis zum letzten Wort (genaue Wörter,
 * direkt hintereinander), dazu einzelne Wörter, die ein Suchwort treffen
 * (ab `PREFIX_MIN` Zeichen auch als Wortanfang). `firstPhrase` ist der
 * Anfang der ersten Wortfolge (sonst null).
 */
export function findMatches(
  text: string,
  tokens: readonly string[],
  phrases: readonly (readonly string[])[] = [],
): { ranges: Range[]; firstPhrase: number | null } {
  if (tokens.length === 0 && phrases.length === 0) return { ranges: [], firstPhrase: null };
  const { folded, map } = foldWithMap(text);
  const words: { w: string; a: number; b: number }[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  for (let m = re.exec(folded); m; m = re.exec(folded)) words.push({ w: m[0], a: m.index, b: m.index + m[0].length });

  // Je Wort: Ende der Wortfolge, die hier beginnt (Index des letzten Worts), sonst -1.
  // Aufwand Wörter × Länge der Wortfolgen — beides begrenzt (Abschnitt, Anfrage).
  const phraseEnd = new Array<number>(words.length).fill(-1);
  for (const pw of phrases) {
    if (pw.length === 0) continue;
    for (let i = 0; i + pw.length <= words.length; i++) {
      let k = 0;
      while (k < pw.length && words[i + k].w === pw[k]) k++;
      if (k === pw.length) phraseEnd[i] = Math.max(phraseEnd[i], i + k - 1);
    }
  }

  const ranges: Range[] = [];
  let firstPhrase: number | null = null;
  for (let i = 0; i < words.length; i++) {
    const j = phraseEnd[i];
    if (j >= 0) {
      const a = map[words[i].a];
      ranges.push([a, map[words[j].b]]);
      if (firstPhrase === null) firstPhrase = a;
      i = j; // Wörter innerhalb der Wortfolge nicht noch einmal
      continue;
    }
    const word = words[i].w;
    if (tokens.some((t) => (t.length >= PREFIX_MIN ? word.startsWith(t) : word === t))) {
      ranges.push([map[words[i].a], map[words[i].b]]);
    }
  }
  return { ranges, firstPhrase };
}

/** Wortbereiche (im Ausgangstext) der Wörter, die ein Suchwort treffen. */
export function matchRanges(text: string, tokens: readonly string[]): Range[] {
  return findMatches(text, tokens).ranges;
}

/**
 * Ausschnitt um die erste Fundstelle einer Wortfolge bzw. eines Suchworts
 * (sonst der Anfang), etwa `max` Zeichen, Leerraum zusammengezogen;
 * Fundstellen als `mark` (eine Wortfolge als ein Stück).
 */
export function makeSnippet(
  content: string,
  tokens: readonly string[],
  max = 280,
  phrases: readonly (readonly string[])[] = [],
): Snippet {
  const text = content.replace(/\s+/g, " ").trim();
  const { ranges, firstPhrase } = findMatches(text, tokens, phrases);
  let start = 0;
  let end = text.length;
  if (text.length > max) {
    const first = firstPhrase ?? (ranges.length ? ranges[0][0] : 0);
    start = first <= 0 ? 0 : Math.max(0, first - Math.floor(max / 3));
    if (start > 0) {
      const sp = text.indexOf(" ", start);
      if (sp > 0 && sp - start < 20 && sp < first) start = sp + 1;
    }
    end = Math.min(text.length, start + max);
    if (end < text.length) {
      const sp = text.lastIndexOf(" ", end);
      if (sp > start + max / 2) end = sp;
    }
  }
  const parts: SnippetPart[] = [];
  if (start > 0) parts.push({ text: "…", mark: false });
  let pos = start;
  for (const [a, b] of ranges) {
    if (b <= start || a >= end) continue;
    const from = Math.max(a, start);
    const to = Math.min(b, end);
    if (from > pos) parts.push({ text: text.slice(pos, from), mark: false });
    parts.push({ text: text.slice(from, to), mark: true });
    pos = to;
  }
  if (pos < end) parts.push({ text: text.slice(pos, end), mark: false });
  if (end < text.length) parts.push({ text: "…", mark: false });
  // Benachbarte Teile gleicher Art zusammenfassen.
  const merged: SnippetPart[] = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (last && last.mark === p.mark) last.text += p.text;
    else merged.push({ ...p });
  }
  return { parts: merged, text: merged.map((p) => p.text).join("") };
}
