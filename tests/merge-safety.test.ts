/**
 * „Importe verbinden“: keine falsche Sicherheit (lib/import-linking.ts) —
 * kleine, feste Fälle, ohne Datenbank, erfundene Namen:
 * - Verwandte mit gleichem Vornamen, aber anderem Nachnamen: nie „sicher“;
 * - ob Verwandte ein Paar stützen, entscheidet die Kennung der Begründung,
 *   nicht ihr Text (Ortsnamen wie „Kindelbrück“ enthalten „Kind“);
 * - „kein Duplikat“ gilt auch über Dritte.
 */
import { describe, expect, it } from "vitest";

import { toFuzzyDate } from "@/lib/dates";
import { scoreDuplicate } from "@/lib/duplicates";
import { linkImports, type LinkPerson, type LinkResult } from "@/lib/import-linking";

const day = (iso: string) => toFuzzyDate(iso, "DAY", "EXACT")!;
const year = (y: number) => toFuzzyDate(`${y}-01-01`, "YEAR", "EXACT")!;

function person(id: string, x: Partial<LinkPerson> = {}): LinkPerson {
  return {
    id,
    group: id.split(":")[0],
    givenName: "Hugo",
    familyName: "Quellmar",
    birthName: null,
    gender: "MALE",
    birth: null,
    death: null,
    birthPlace: null,
    variants: [],
    parents: [],
    partners: [],
    children: [],
    parentNames: [],
    partnerNames: [],
    trees: [id.split(":")[0]],
    ...x,
  };
}
const marry = (a: LinkPerson, b: LinkPerson) => {
  a.partners.push(b.id);
  b.partners.push(a.id);
};
const parentOf = (p: LinkPerson, c: LinkPerson) => {
  p.children.push(c.id);
  c.parents.push(p.id);
};
const pairOf = (r: LinkResult, a: string, b: string) => r.pairs.find((p) => [p.a, p.b].includes(a) && [p.a, p.b].includes(b));

describe("Ausbreitung über Verwandte: ohne eigene Bewertung höchstens „wahrscheinlich“", () => {
  const exact = { birth: day("1850-05-05"), death: day("1910-06-01") };

  it("erste und zweite Ehefrau gleichen Vornamens sind nicht „sicher“ dieselbe", () => {
    const h1 = person("A:h", exact);
    const h2 = person("B:h", exact);
    const w1 = person("A:w", { givenName: "Maria", familyName: "Althoff", gender: "FEMALE", birth: year(1855) });
    const w2 = person("B:w", { givenName: "Maria", familyName: "Brandner", gender: "FEMALE", birth: year(1855) });
    marry(h1, w1);
    marry(h2, w2);
    expect(scoreDuplicate(w1, w2)).toBeNull();
    const r = linkImports([h1, h2, w1, w2]);
    const p = pairOf(r, "A:w", "B:w")!;
    expect(p.confidence).toBe("medium");
    expect(p.veryLikely).toBeFalsy();
    expect(r.sureClusters.flatMap((c) => c.members)).not.toContain("A:w");
  });

  it("Elternteil mit anderem Nachnamen ebenso; auf ihm ruht nichts „Sicheres“", () => {
    const k1 = person("A:k", exact);
    const k2 = person("B:k", exact);
    const m1 = person("A:m", { givenName: "Berta", familyName: "Althoff", gender: "FEMALE", birth: year(1820) });
    const m2 = person("B:m", { givenName: "Berta", familyName: "Brandner", gender: "FEMALE", birth: year(1820) });
    // deren Väter: gleicher Name, gleiches Jahr — nur über die unsicheren Mütter verbunden
    const g1 = person("A:g", { givenName: "Zeno", familyName: "Tarvik", birth: year(1790) });
    const g2 = person("B:g", { givenName: "Zeno", familyName: "Tarvik", birth: year(1790) });
    parentOf(m1, k1);
    parentOf(m2, k2);
    parentOf(g1, m1);
    parentOf(g2, m2);
    const r = linkImports([k1, k2, m1, m2, g1, g2]);
    expect(pairOf(r, "A:m", "B:m")!.confidence).toBe("medium");
    expect(pairOf(r, "A:g", "B:g")!.confidence).not.toBe("high");
  });

  it("mit passender eigener Bewertung bleibt ein Paar über einen sicheren Verwandten „sicher“", () => {
    const h1 = person("A:h", exact);
    const h2 = person("B:h", exact);
    const w1 = person("A:w", { givenName: "Maria", familyName: "Quellmar", birthName: "Althoff", gender: "FEMALE", birth: year(1855) });
    const w2 = person("B:w", { givenName: "Maria", familyName: "Althoff", gender: "FEMALE", birth: year(1855) });
    marry(h1, w1);
    marry(h2, w2);
    expect(pairOf(linkImports([h1, h2, w1, w2]), "A:w", "B:w")!.confidence).toBe("high");
  });
});

describe("Begründungen zählen nach Kennung, nicht nach Text (Ortsname „Kindelbrück“)", () => {
  const place = { birthPlace: "Kindelbrück" };

  it("einzige Verbindung zweier Familien bleibt „wahrscheinlich“, auch wenn der Ort „Kind“ enthält", () => {
    const same = { ...place, birth: day("1850-05-05"), death: day("1910-06-01") };
    const r = linkImports([person("A:1", same), person("B:1", same)]);
    const p = pairOf(r, "A:1", "B:1")!;
    expect(p.bridge?.only).toBe(true);
    expect(p.confidence).toBe("medium");
  });

  it("nur Name, Jahr und Ort: „unklar“", () => {
    const same = { ...place, birth: year(1850) };
    const p = pairOf(linkImports([person("A:1", same), person("B:1", same)]), "A:1", "B:1")!;
    expect(p.confidence).toBe("low");
    expect(p.reasons.map((x) => x.text)).toContain("nur Name und ungefähres Geburtsjahr stimmen überein");
  });

  it("gleiches Geburtsdatum und Ort ohne Verwandte: nicht „sehr wahrscheinlich“", () => {
    // Zweite Verbindung derselben Familien (Zeno), damit die Brücke nicht die einzige ist.
    const mk = (g: string, child: string) => {
      const top = person(`${g}:1`, { ...place, birth: day("1850-05-05") });
      const kid = person(`${g}:2`, { givenName: child, birth: year(1880) });
      const mate = person(`${g}:3`, { givenName: "Zenobia", familyName: "Tarvik", gender: "FEMALE", birth: day("1881-02-03"), death: day("1950-02-03") });
      parentOf(top, kid);
      marry(kid, mate);
      return [top, kid, mate];
    };
    const r = linkImports([...mk("A", "Lambert"), ...mk("B", "Eckhard")]);
    const p = pairOf(r, "A:1", "B:1")!;
    expect(p).toMatchObject({ confidence: "medium", bridge: { only: false } });
    expect(p.veryLikely).toBeFalsy();
  });
});

describe("„kein Duplikat“ gilt auch über Dritte", () => {
  it("A≠C markiert, B passt zu beiden: nie in einer Gruppe, nichts davon vorausgewählt", () => {
    const same = { birth: day("1850-05-05"), death: day("1910-06-01") };
    const people = ["A:1", "B:1", "C:1"].map((id) => person(id, same));
    // Ohne Markierung bilden die drei eine Gruppe (Kontrolle).
    const free = linkImports(people);
    expect(free.pairs.filter((p) => p.confidence !== "low")).toHaveLength(3);
    const r = linkImports(people, { dismissed: new Set(["A:1|C:1"]) });
    expect(pairOf(r, "A:1", "C:1")).toBeUndefined();
    expect(r.pairs.filter((p) => p.confidence === "high")).toEqual([]);
    expect(r.pairs.filter((p) => p.confidence !== "low").length).toBeLessThanOrEqual(1);
    expect(r.sureClusters).toEqual([]);
  });
});
