import { describe, expect, it } from "vitest";

import { estimateBirthYears } from "@/lib/birth-estimate";
import type { TreeData, TreePerson } from "@/lib/tree-layout";
import { grownStock } from "./tree-metrics";

const date = (year: number) => `${year}-01-01T00:00:00.000Z`;
const person = (id: string, extra: Partial<TreePerson> = {}): TreePerson => ({
  id,
  givenName: id,
  familyName: null,
  gender: "UNKNOWN",
  birthDate: null,
  deathDate: null,
  primaryMediaId: null,
  ...extra,
});
const born = (id: string, year: number) => person(id, { birthDate: date(year) });
const rel = (type: "PARENT_OF" | "PARTNER_OF", from: string, to: string, year?: number): TreeData["relationships"][number] => ({
  id: `${from}>${to}`,
  type,
  subtype: type === "PARENT_OF" ? "BIOLOGICAL" : "MARRIED",
  fromPersonId: from,
  toPersonId: to,
  startDate: year ? date(year) : null,
  endDate: null,
  primaryMediaId: null,
});
const estimate = (persons: TreePerson[], relationships: TreeData["relationships"] = []) => Object.fromEntries(estimateBirthYears({ persons, relationships }));

describe("estimateBirthYears", () => {
  it("schätzt nur, wo das Geburtsdatum fehlt, und lässt Personen ohne Anhaltspunkt aus", () => {
    expect(estimate([born("a", 1800), person("b")])).toEqual({});
  });

  it("nimmt Taufe vor Tod vor Heirat", () => {
    const wedding = [rel("PARTNER_OF", "p", "q", 1750)];
    expect(estimate([person("p", { birthHint: date(1721), deathDate: date(1771) }), born("q", 1725)], wedding).p).toBe(1721);
    expect(estimate([person("p", { deathDate: date(1771) }), born("q", 1725)], wedding).p).toBe(1711);
    expect(estimate([person("p"), born("q", 1700)], wedding).p).toBe(1724);
    // Beerdigung statt Sterbedatum.
    expect(estimate([person("p", { deathHint: date(1771) })]).p).toBe(1711);
  });

  it("„vor“ und „nach“ verschieben die Schätzung", () => {
    const year = (deathDateQualifier: TreePerson["deathDateQualifier"]) => estimate([person("p", { deathDate: date(1788), deathDateQualifier })]).p;
    expect(year("BEFORE")).toBeLessThan(year("EXACT"));
    expect(year("AFTER")).toBeGreaterThan(year("EXACT"));
  });

  it("leitet aus Verwandten ab, auch über mehrere Undatierte hinweg", () => {
    const years = estimate(
      [person("uropa"), person("opa"), person("frau"), born("vater", 1800), person("kind")],
      [rel("PARENT_OF", "uropa", "opa"), rel("PARENT_OF", "opa", "vater"), rel("PARTNER_OF", "opa", "frau"), rel("PARENT_OF", "vater", "kind")],
    );
    expect(years).toMatchObject({ opa: 1772, uropa: 1744, frau: 1772 });
    // Nie in der Zukunft: nicht später als das jüngste erfasste Jahr.
    expect(years.kind).toBe(1800);
  });

  it("fragt auf Wunsch zuerst die Verwandten", () => {
    // Mit 85 gestorben: Das Kind sagt mehr über die Ebene als das Sterbejahr.
    const data = { persons: [person("p", { deathDate: date(1790) }), born("kind", 1735)], relationships: [rel("PARENT_OF", "p", "kind")] };
    expect(estimateBirthYears(data, { first: "kin" }).get("p")).toBe(1707);
    expect(estimateBirthYears(data).get("p")).toBe(1720);
  });

  it("liegt nie nach dem eigenen Tod oder der Geburt eines Kindes", () => {
    // Mit 85 gestorben, das Kind kam 1735: 1771 − 60 = 1711 ginge, 1790 − 60 = 1730 nicht.
    expect(estimate([person("p", { deathDate: date(1790) }), born("kind", 1735)], [rel("PARENT_OF", "p", "kind")]).p).toBeLessThanOrEqual(1720);
    // Als Kind gestorben, die Eltern sind bekannt.
    const child = estimate([born("mutter", 1700), person("k", { deathDate: date(1731) })], [rel("PARENT_OF", "mutter", "k")]).k;
    expect(child).toBeGreaterThanOrEqual(1715);
    expect(child).toBeLessThanOrEqual(1731);
  });

  it("hält das im gewachsenen Bestand überall ein und verkraftet Ringschlüsse", () => {
    const { data } = grownStock();
    const years = estimateBirthYears(data);
    expect(years.size).toBe(data.persons.filter((p) => !p.birthDate).length);
    const byId = new Map(data.persons.map((p) => [p.id, p]));
    const yearOf = (id: string) => years.get(id) ?? Number(byId.get(id)!.birthDate!.slice(0, 4));
    for (const [id, year] of years) {
      const death = byId.get(id)!.deathDate;
      if (death) expect(year, id).toBeLessThanOrEqual(Number(death.slice(0, 4)));
    }
    for (const r of data.relationships) {
      if (r.type === "PARENT_OF" && years.has(r.fromPersonId)) expect(yearOf(r.fromPersonId), r.id).toBeLessThan(yearOf(r.toPersonId));
    }
    expect(estimate([born("x", 1800), person("a"), person("b")], [rel("PARENT_OF", "a", "b"), rel("PARENT_OF", "b", "a"), rel("PARTNER_OF", "x", "a")])).toHaveProperty("a");
  });
});
