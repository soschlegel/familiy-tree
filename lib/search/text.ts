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

/** Wortbereiche (im Ausgangstext) der Wörter, die ein Suchwort treffen. */
export function matchRanges(text: string, tokens: readonly string[]): Range[] {
  if (tokens.length === 0) return [];
  const { folded, map } = foldWithMap(text);
  const out: Range[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  for (let m = re.exec(folded); m; m = re.exec(folded)) {
    const word = m[0];
    const hit = tokens.some((t) => (t.length >= PREFIX_MIN ? word.startsWith(t) : word === t));
    if (hit) out.push([map[m.index], map[m.index + word.length]]);
  }
  return out;
}

/**
 * Ausschnitt um die erste Fundstelle eines Suchworts (sonst der Anfang),
 * etwa `max` Zeichen, Leerraum zusammengezogen; Fundstellen als `mark`.
 */
export function makeSnippet(content: string, tokens: readonly string[], max = 280): Snippet {
  const text = content.replace(/\s+/g, " ").trim();
  const ranges = matchRanges(text, tokens);
  let start = 0;
  let end = text.length;
  if (text.length > max) {
    const first = ranges.length ? ranges[0][0] : 0;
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
