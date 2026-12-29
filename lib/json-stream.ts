/**
 * Ein großes JSON-Objekt stückweise lesen: Listen auf der obersten Ebene
 * kommen Eintrag für Eintrag, alles andere als ganzer Wert. Gehalten wird nur
 * der Eintrag, der gerade gelesen wird.
 *
 * Formatierung und Reihenfolge sind gleichgültig. Der Leser zerlegt nur die
 * oberste Ebene; jeden Eintrag liest `JSON.parse` — es gelten also dessen
 * strenge Regeln, auch für Kommas und das Ende der Datei.
 */

/** Kein gültiges JSON (Meldung für Anwender). */
export class JsonStreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JsonStreamError";
  }
}

export type JsonPart =
  /** Feld, dessen Wert keine Liste ist. */
  | { key: string; value: unknown }
  /** Beginn einer Liste (auch einer leeren). */
  | { key: string; list: true }
  /** Eintrag der zuletzt begonnenen Liste. */
  | { key: string; index: number; item: unknown };

/** Größter einzelner Eintrag — schützt den Speicher vor einer Datei ohne Ende. */
const MAX_ITEM_BYTES = 64 * 1024 * 1024;

const QUOTE = 0x22;
const COMMA = 0x2c;
const COLON = 0x3a;
const BACKSLASH = 0x5c;
const LIST = 0x5b;
const LIST_END = 0x5d;
const OBJECT = 0x7b;
const OBJECT_END = 0x7d;
const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09;

type State = "start" | "first-key" | "key" | "in-key" | "colon" | "value" | "in-value" | "item" | "after-list" | "end";

const broken = () => new JsonStreamError("Die Datei ist kein gültiges JSON — sie ist beschädigt oder keine Sicherung dieser App.");

export async function* readJsonObject(source: AsyncIterable<Uint8Array>): AsyncGenerator<JsonPart> {
  let state: State = "start";
  let key = "";
  let index = 0;
  let depth = 0;
  let inString = false;
  let escaped = false;
  /** Anfang des laufenden Textes aus früheren Stücken. */
  let carried: Buffer[] = [];
  let carriedBytes = 0;

  for await (const bytes of source) {
    const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let from = 0; // Beginn des laufenden Textes in diesem Stück
    const take = (to: number): string => {
      const part = chunk.subarray(from, to);
      const text = carried.length ? Buffer.concat([...carried, part]).toString("utf8") : part.toString("utf8");
      carried = [];
      carriedBytes = 0;
      return text;
    };
    const parse = (to: number): unknown => {
      try {
        return JSON.parse(take(to));
      } catch {
        throw broken();
      }
    };

    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i];
      if (state === "in-value" || state === "item") {
        if (inString) {
          if (escaped) escaped = false;
          else if (c === BACKSLASH) escaped = true;
          else if (c === QUOTE) inString = false;
          continue;
        }
        if (c === QUOTE) inString = true;
        else if (c === OBJECT || c === LIST) depth++;
        else if (depth > 0) {
          if (c === OBJECT_END || c === LIST_END) depth--;
        } else if (c === COMMA || c === OBJECT_END || c === LIST_END) {
          if (state === "item") {
            if (c === OBJECT_END) throw broken();
            const text = take(i);
            // Nur eine leere Liste darf ohne Eintrag enden.
            if (!(c === LIST_END && index === 0 && !text.trim())) {
              let item: unknown;
              try {
                item = JSON.parse(text);
              } catch {
                throw broken();
              }
              yield { key, index: index++, item };
            }
            if (c === LIST_END) state = "after-list";
          } else {
            if (c === LIST_END) throw broken();
            yield { key, value: parse(i) };
            state = c === COMMA ? "key" : "end";
          }
          from = i + 1;
        }
        continue;
      }
      if (state === "in-key") {
        if (escaped) escaped = false;
        else if (c === BACKSLASH) escaped = true;
        else if (c === QUOTE) {
          key = parse(i + 1) as string;
          state = "colon";
        }
        continue;
      }
      if (isSpace(c)) continue;
      if (state === "start" && c === OBJECT) state = "first-key";
      else if ((state === "first-key" || state === "key") && c === QUOTE) {
        state = "in-key";
        from = i;
      } else if (state === "first-key" && c === OBJECT_END) state = "end";
      else if (state === "colon" && c === COLON) state = "value";
      else if (state === "value") {
        if (c === LIST) {
          yield { key, list: true };
          state = "item";
          index = 0;
          from = i + 1;
        } else {
          state = "in-value";
          from = i;
          i--; // dasselbe Zeichen als Teil des Werts lesen
        }
      } else if (state === "after-list" && c === COMMA) state = "key";
      else if (state === "after-list" && c === OBJECT_END) state = "end";
      else throw broken();
    }

    if (state === "in-value" || state === "item" || state === "in-key") {
      // Kopie: Die Quelle darf ihren Puffer wiederverwenden.
      carried.push(Buffer.from(chunk.subarray(from)));
      carriedBytes += chunk.length - from;
      if (carriedBytes > MAX_ITEM_BYTES) throw new JsonStreamError("Ein einzelner Eintrag der Datei ist zu groß.");
    }
  }
  const last = state as State; // die Schleife ändert ihn, das sieht TypeScript hier nicht
  if (last === "start") throw broken();
  if (last !== "end") throw new JsonStreamError("Die Datei ist unvollständig — sie bricht mittendrin ab. Bitte noch einmal herunterladen oder kopieren.");
}
