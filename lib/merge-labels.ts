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
