import { plural } from "../plural";
import { getObjectBuffer } from "../storage";
import { zipStream } from "../zip-stream";

/**
 * ZIP eines Exports: die Hauptdatei, dann die Bilder unter `media/` — jedes
 * einzeln gelesen, geschrieben und wieder vergessen. Ein fehlendes Bild kippt
 * den Export nicht; am Ende nennt HINWEIS.txt die Anzahl.
 *
 * `note`: Zusatz im Hinweis (was trotzdem im Archiv steht).
 */
export function exportArchive(name: string, content: AsyncIterable<Uint8Array>, files: Map<string, string>, note = ""): AsyncGenerator<Uint8Array> {
  return zipStream(
    (async function* () {
      yield { name, chunks: content };
      yield { name: "media/" };
      let missing = 0;
      for (const [fileName, storageKey] of files) {
        const image = await getObjectBuffer(storageKey).catch((err) => {
          console.error("[export] Bild übersprungen:", storageKey, err);
          return null;
        });
        if (image) yield { name: `media/${fileName}`, content: image };
        else missing++;
      }
      if (missing) {
        const text = `${plural(missing, "Bilddatei konnte", "Bilddateien konnten")} nicht gelesen werden und ${missing === 1 ? "fehlt" : "fehlen"} in diesem Archiv.\n${note}`;
        yield { name: "HINWEIS.txt", content: Buffer.from(text, "utf8") };
      }
    })(),
  );
}
