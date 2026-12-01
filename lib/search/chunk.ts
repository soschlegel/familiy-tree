/**
 * Zerlegen eines Freitexts in überlappende Abschnitte für die Suche.
 *
 * `multilingual-e5-small` verarbeitet höchstens 512 Tokens; deutscher Text
 * braucht grob ein Token je 3–4 Zeichen. Die Zielgröße bleibt deshalb
 * deutlich darunter (~1200, höchstens 1600 Zeichen), damit auch die
 * vorangestellte Einordnung passt. Zerlegt wird an Absätzen, zu lange Absätze
 * an Sätzen, notfalls an Wörtern; aufeinanderfolgende Abschnitte überlappen
 * um bis zu 200 Zeichen. Übernommen aus dem Vorbild „Digital Brain“
 * (lib/rag/chunk.ts, nur der Fließtext-Teil) — Notizen im Stammbaum sind
 * fast immer kürzer als ein Abschnitt.
 */
export type ChunkOptions = { target: number; max: number; overlap: number };

export const TEXT_CHUNK: ChunkOptions = { target: 1200, max: 1600, overlap: 200 };

/** Satzgrenzen: Satzzeichen + Leerraum, danach Großbuchstabe/Ziffer/Anführung. */
const SENTENCE_END = /(?<=[.!?…:;])\s+(?=["„“‚'(\[]?[\p{Lu}\p{N}])/u;

function splitLong(unit: string, max: number): string[] {
  if (unit.length <= max) return [unit];
  const sentences = unit.split(SENTENCE_END).filter((s) => s.trim());
  if (sentences.length > 1) return sentences.flatMap((s) => splitLong(s, max));
  // Ein „Satz“ länger als max: an Wortgrenzen, notfalls hart.
  const out: string[] = [];
  let rest = unit;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Zerlegt Fließtext in Abschnitte von etwa `target` (höchstens `max`)
 * Zeichen. Aufeinanderfolgende Abschnitte überlappen um bis zu `overlap`
 * Zeichen (ganze Absätze/Sätze vom Ende des vorigen, sonst dessen letzte Wörter).
 */
export function splitText(text: string, opts: ChunkOptions = TEXT_CHUNK): string[] {
  const paragraphs = text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const units = paragraphs.flatMap((p) => splitLong(p, opts.max - opts.overlap - 4));
  const chunks: string[] = [];
  let current: string[] = [];
  let len = 0;
  let fresh = 0; // Einheiten im aktuellen Abschnitt, die nicht aus der Überlappung stammen

  const flush = () => {
    if (fresh === 0) return;
    chunks.push(current.join("\n\n"));
    const tail: string[] = [];
    let tailLen = 0;
    for (let i = current.length - 1; i >= 0; i--) {
      const l = current[i].length + (tail.length ? 2 : 0);
      if (tailLen + l > opts.overlap) break;
      tail.unshift(current[i]);
      tailLen += l;
    }
    if (tail.length === 0 && current.length > 0) {
      const last = current[current.length - 1];
      let piece = last.slice(-opts.overlap);
      const sp = piece.indexOf(" ");
      if (sp > 0 && sp < piece.length - 1) piece = piece.slice(sp + 1);
      if (piece.length < last.length) {
        tail.push(`…${piece}`);
        tailLen = piece.length + 1;
      }
    }
    current = tail;
    len = tailLen;
    fresh = 0;
  };

  for (const u of units) {
    const add = u.length + (current.length ? 2 : 0);
    if (fresh > 0 && len + add > opts.target) flush();
    if (len + u.length + 2 > opts.max) {
      current = [];
      len = 0;
    }
    current.push(u);
    len += u.length + (current.length > 1 ? 2 : 0);
    fresh++;
  }
  flush();
  return chunks;
}

/** Text, der eingebettet wird: e5-Präfix, Einordnung, dann der Inhalt. */
export function passageText(context: string | null, content: string): string {
  return `passage: ${context ? `${context}\n` : ""}${content}`;
}
