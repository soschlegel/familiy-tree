import { plural } from "./plural";

/**
 * Kurzfassung der Familie einer Person für die Zeile „Familie“ in der linken
 * Spalte der Personenseite: „2 Eltern · 1 Partner · 3 Kinder“. Leere Gruppen
 * fehlen; ohne Verwandte ist der Text leer.
 */
export function familySummary(counts: { parents: number; siblings: number; partners: number; children: number }): string {
  return [
    counts.parents > 0 && plural(counts.parents, "Elternteil", "Eltern"),
    counts.siblings > 0 && `${counts.siblings} Geschwister`,
    counts.partners > 0 && `${counts.partners} Partner`,
    counts.children > 0 && plural(counts.children, "Kind", "Kinder"),
  ]
    .filter(Boolean)
    .join(" · ");
}
