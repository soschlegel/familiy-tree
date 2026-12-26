import { plural } from "./plural";

/** Was an einem Eintrag hängt, als Zeile unter seiner Karte im Vergleich: „2 Ereignisse · 1 Beleg …“. */
export const mergeCountsLine = (c: { events: number; names: number; citations: number; media: number }) =>
  [
    plural(c.events, "Ereignis", "Ereignisse"),
    plural(c.names, "Namensvariante", "Namensvarianten"),
    plural(c.citations, "Beleg", "Belege"),
    plural(c.media, "Bild", "Bilder"),
  ].join(" · ");

/** „1 Angabe weicht ab“ / „3 Angaben weichen ab“. */
export const differingText = (n: number) => `${plural(n, "Angabe weicht", "Angaben weichen")} ab`;

/** Knopf der gemeinsamen Vorschau: „1 Paar zusammenführen“ / „2 Paare zusammenführen“. */
export const bulkMergeText = (n: number) => `${plural(n, "Paar", "Paare")} zusammenführen`;

/** Ergebnis: „1 Paar zusammengeführt“ / „2 Paare zusammengeführt“. */
export const bulkMergedText = (n: number) => `${plural(n, "Paar", "Paare")} zusammengeführt`;

type BulkTotals = {
  relationships: number;
  events: number;
  citations: number;
  media: number;
  collapsedRelationships: number;
  alternates: number;
  newNames: number;
  newFamilyMemberships: number;
};

/** „1 abweichende Angabe bleibt als Zweitangabe, 2 Namen bleiben als Namensvariante erhalten“. */
export const keptText = (alternates: number, newNames: number) =>
  `${plural(alternates, "abweichende Angabe bleibt", "abweichende Angaben bleiben")} als Zweitangabe, ` +
  `${plural(newNames, "Name bleibt", "Namen bleiben")} als Namensvariante erhalten`;

/** „1 doppelte Beziehung wird eins“ / „2 doppelte Beziehungen werden eins“. */
export const collapsedText = (n: number) => `${plural(n, "doppelte Beziehung wird", "doppelte Beziehungen werden")} eins`;

/** Text der gemeinsamen Vorschau mehrerer Paare (Dublettenliste, Folgedubletten). */
export function bulkPreviewText(ready: number, total: number, t: BulkTotals): string {
  const text =
    `${ready} von ${plural(total, "Paar", "Paaren")} ${ready === 1 || total === 1 ? "lässt" : "lassen"} sich zusammenführen ` +
    "(Eltern zuerst, jedes Paar für sich). Dabei ziehen um: " +
    `${plural(t.relationships, "Beziehung", "Beziehungen")}, ${plural(t.events, "Ereignis", "Ereignisse")}, ` +
    `${plural(t.citations, "Beleg", "Belege")} und ${plural(t.media, "Bild", "Bilder")}. ` +
    `${collapsedText(t.collapsedRelationships)}; ${keptText(t.alternates, t.newNames)}.`;
  if (t.newFamilyMemberships === 0) return text;
  return `${text} ${plural(t.newFamilyMemberships, "Person gehört", "Personen gehören")} danach zu zusätzlichen Familien — wer diese sehen darf, sieht sie dann auch.`;
}
