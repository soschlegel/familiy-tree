import { describe, expect, it } from "vitest";

import { differingText, mergeCountsLine } from "@/lib/merge-labels";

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
