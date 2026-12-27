/** Regel „kann der Eintrag unter dieser Nummer dieselbe Person sein?“ und Schwelle der Warnung. Nur erfundene Namen. */
import { describe, expect, it } from "vitest";

import { toFuzzyDate } from "@/lib/dates";
import { plausiblySameEntry, type DupPerson } from "@/lib/duplicates";
import { mismatchWarns } from "@/lib/services/import-xref-check";

const year = (y: number) => toFuzzyDate(`${y}-01-01T00:00:00.000Z`, "YEAR", "EXACT", null, null);
const person = (o: Partial<DupPerson> = {}): DupPerson => ({
  id: Math.random().toString(36),
  givenName: "Anna",
  familyName: "Probe",
  birthName: null,
  gender: "FEMALE",
  birth: year(1850),
  death: null,
  birthPlace: null,
  variants: [],
  parents: [],
  partners: [],
  children: [],
  parentNames: [],
  partnerNames: [],
  childNames: [],
  trees: [],
  ...o,
});
const fits = (file: Partial<DupPerson>, app: Partial<DupPerson> = {}) => plausiblySameEntry(person(file), person(app));

describe("plausiblySameEntry", () => {
  it.each<[string, Partial<DupPerson>, Partial<DupPerson>, boolean]>([
    ["unverändert", {}, {}, true],
    ["Heirat, Geburtsjahr gleich", { familyName: "Muster" }, {}, true],
    ["Heirat, Geburtsname genannt", { familyName: "Muster", birthName: "Probe", birth: null }, {}, true],
    ["Heirat ohne Geburt, Eltern gleichnamig", { familyName: "Muster", birth: null, parentNames: ["hans probe"] }, { parentNames: ["hans probe"] }, true],
    ["anderer Nachname, sonst nichts bekannt", { familyName: "Muster", birth: null }, { birth: null }, false],
    ["weiterer Vorname", { givenName: "Anna Maria" }, {}, true],
    ["weiterer Vorname, andere Geburt", { givenName: "Anna Maria", birth: year(1852) }, {}, false],
    ["nur der erste Vorname gleich", { givenName: "Anna Maria" }, { givenName: "Anna Katharina" }, false],
    ["ähnlicher Vorname, gleiche Geburt", { givenName: "Lina" }, { givenName: "Lena" }, true],
    ["ähnlicher Vorname, andere Geburt", { givenName: "Lina", birth: year(1852) }, { givenName: "Lena" }, false],
    ["anderer Vorname, sonst gleich", { givenName: "Berta" }, {}, false],
    ["Vorname war unbekannt", {}, { givenName: "N.N.", birth: null }, true],
    ["namenlos in der Datei, nichts gemeinsam", { givenName: "N.N.", familyName: null, birth: null }, {}, false],
    ["Nachname ergänzt", {}, { familyName: null }, true],
    ["Geburt berichtigt, Partner gleich", { birth: year(1860), partnerNames: ["hans muster"] }, { partnerNames: ["hans muster"] }, true],
    ["Geburt weit weg, nur Eltern gleich (Geschwister)", { birth: year(1860), parentNames: ["hans probe"] }, { parentNames: ["hans probe"] }, false],
    ["Geschlecht berichtigt", { gender: "MALE" }, {}, true],
    ["zwei Widersprüche", { gender: "MALE", familyName: "Muster" }, {}, false],
  ])("%s", (_name, file, app, expected) => {
    expect(fits(file, app)).toBe(expected);
  });
});

describe("mismatchWarns", () => {
  it("Einzelne nicht, viele schon", () => {
    expect(mismatchWarns(1, 1)).toBe(false);
    expect(mismatchWarns(2, 2)).toBe(true);
    expect(mismatchWarns(11, 2)).toBe(false);
    expect(mismatchWarns(10, 2)).toBe(true);
    expect(mismatchWarns(5000, 19)).toBe(false);
    expect(mismatchWarns(5000, 20)).toBe(true);
  });
});
