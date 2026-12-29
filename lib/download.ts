import { trackRequest } from "./search/throttle";

/**
 * Große Downloads in Stücken ausliefern: Der Inhalt kommt aus einem
 * Generator, der immer nur das nächste Stück rechnet, wenn der Browser
 * abnimmt. Der Speicherbedarf hängt damit nicht an der Größe der Datei.
 */

/** Größe der Stücke, in denen Text hinausgeht (Zeichen). */
const TEXT_CHUNK = 64 * 1024;

/** Viele kleine Textstücke zu wenigen größeren UTF-8-Stücken zusammenfassen. */
export async function* textBytes(texts: AsyncIterable<string>): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  let text = "";
  for await (const part of texts) {
    text += part;
    if (text.length < TEXT_CHUNK) continue;
    yield encoder.encode(text);
    text = "";
  }
  if (text) yield encoder.encode(text);
}

/**
 * Antwort mit dem Inhalt aus `chunks` als Datei zum Herunterladen.
 *
 * - Das erste Stück wird vor der Antwort gerechnet: Scheitert schon das, wirft
 *   die Funktion, und die Route antwortet wie sonst mit Statuscode.
 * - Fehler danach: Protokoll, und die Verbindung bricht mit Fehler ab — der
 *   Browser meldet einen fehlgeschlagenen Download statt einer Datei, die
 *   vollständig aussieht.
 * - Bricht der Browser ab, endet der Generator (`return`) nach dem laufenden
 *   Schritt; sein `finally` läuft.
 * - Bis zum Ende zählt der Download als laufende Anfrage (das Einbetten des
 *   Suchindex lässt ihm den Vortritt).
 */
export async function downloadResponse(
  req: Request,
  file: { name: string; type: string; chunks: AsyncGenerator<Uint8Array> },
): Promise<Response> {
  const { chunks } = file;
  const headers = { "Content-Type": file.type, "Content-Disposition": `attachment; filename="${file.name}"` };
  const endRequest = trackRequest();
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    endRequest();
    req.signal.removeEventListener("abort", stop);
  };
  const stop = () => {
    if (ended) return;
    finish();
    chunks.return(undefined).catch((err) => console.error("[download] Aufräumen nach Abbruch:", err));
  };

  let next: IteratorResult<Uint8Array> | null;
  try {
    next = await chunks.next();
  } catch (err) {
    finish();
    throw err;
  }
  // HEAD-Anfrage: nur die Kopfzeilen; den Inhalt läse niemand.
  if (req.method === "HEAD" || req.signal.aborted) {
    stop();
    return new Response(null, { headers });
  }
  req.signal.addEventListener("abort", stop);

  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const step = next ?? (await chunks.next());
          next = null;
          if (ended) return;
          if (!step.done) return controller.enqueue(step.value);
          finish();
          controller.close();
        } catch (err) {
          if (ended) return;
          finish();
          console.error(`[download] ${file.name.replace(/^.*\./, ".")}-Datei abgebrochen:`, err);
          controller.error(err);
        }
      },
      cancel: stop,
    },
    // Nichts auf Vorrat rechnen.
    { highWaterMark: 0 },
  );
  return new Response(body, { headers });
}
