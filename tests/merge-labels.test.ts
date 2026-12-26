import { describe, expect, it } from "vitest";

import { bulkMergedText, bulkMergeText, bulkPreviewText, differingText, mergeCountsLine } from "@/lib/merge-labels";

describe("Zählwörter im Vergleich", () => {
  it("Einzahl nur bei genau eins", () => {
    expect(mergeCountsLine({ events: 1, names: 1, citations: 1, media: 1 })).toBe("1 Ereignis · 1 Namensvariante · 1 Beleg · 1 Bild");
    expect(mergeCountsLine({ events: 2, names: 0, citations: 3, media: 0 })).toBe("2 Ereignisse · 0 Namensvarianten · 3 Belege · 0 Bilder");
  });

  it("abweichende Angaben", () => {
    expect(differingText(1)).toBe("1 Angabe weicht ab");
    expect(differingText(2)).toBe("2 Angaben weichen ab");
  });
});

describe("Gemeinsame Vorschau (mehrere Paare)", () => {
  const totals = (n: number) => ({ relationships: n, events: n, citations: n, media: n, collapsedRelationships: n, alternates: n, newNames: n, newFamilyMemberships: n });

  it("Knopf und Ergebnis: „1 Paar“, „2 Paare“", () => {
    expect(bulkMergeText(1)).toBe("1 Paar zusammenführen");
    expect(bulkMergeText(2)).toBe("2 Paare zusammenführen");
    expect(bulkMergedText(1)).toBe("1 Paar zusammengeführt");
    expect(bulkMergedText(0)).toBe("0 Paare zusammengeführt");
  });

  it("Text der Vorschau in der Einzahl", () => {
    expect(bulkPreviewText(1, 1, totals(1))).toBe(
      "1 von 1 Paar lässt sich zusammenführen (Eltern zuerst, jedes Paar für sich). Dabei ziehen um: 1 Beziehung, 1 Ereignis, 1 Beleg und 1 Bild. " +
        "1 doppelte Beziehung wird eins; 1 abweichende Angabe bleibt als Zweitangabe, 1 Name bleibt als Namensvariante erhalten. " +
        "1 Person gehört danach zu zusätzlichen Familien — wer diese sehen darf, sieht sie dann auch.",
    );
  });

  it("Text der Vorschau in der Mehrzahl; ohne neue Familien kein Zusatz", () => {
    expect(bulkPreviewText(2, 3, { ...totals(2), newFamilyMemberships: 0 })).toBe(
      "2 von 3 Paaren lassen sich zusammenführen (Eltern zuerst, jedes Paar für sich). Dabei ziehen um: 2 Beziehungen, 2 Ereignisse, 2 Belege und 2 Bilder. " +
        "2 doppelte Beziehungen werden eins; 2 abweichende Angaben bleiben als Zweitangabe, 2 Namen bleiben als Namensvariante erhalten.",
    );
    expect(bulkPreviewText(1, 3, totals(0))).toMatch(/^1 von 3 Paaren lässt sich/);
  });
});
