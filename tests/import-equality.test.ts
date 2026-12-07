/**
 * Vergleichsregeln für gleiche Untereinträge (lib/import-equality.ts) und die
 * einheitliche Ablage beim GEDCOM-Import (Beschreibung → notes,
 * Familien-Belege → PARTNERSHIP). Ohne Datenbank, erfundene Angaben.
 */
import { describe, expect, it } from "vitest";

import { citationKeyExact, compareCitations, compareEvents, comparePlaces, compareSources, eventBucketKey } from "@/lib/import-equality";
import { parseGedcom } from "@/lib/gedcom";
import { mapGedcomDocument } from "@/lib/gedcom-import/mapping";

const refs: Record<string, string> = {
  "Probstadt, Landschaft": "g-1",
  "Probstadt, Kreis, Land": "g-1",
  "Fernstadt": "g-2",
};
const placeRef = (t: string | null | undefined) => (t ? (refs[t] ?? null) : null);

const burial = {
  type: "BURIAL",
  isAlternative: false,
  date: new Date("1920-02-04T00:00:00Z"),
  datePrecision: "DAY",
  dateQualifier: "AFTER",
  place: "Probstadt, Landschaft",
  notes: "Auf dem Waldfriedhof beigesetzt",
};

describe("Ereignisse vergleichen", () => {
  it("gleich: gleiche Ortskennung trotz anderem Ortstext, Text in value statt notes", () => {
    expect(compareEvents(burial, { ...burial, place: "Probstadt, Kreis, Land", notes: null, value: "Auf dem Waldfriedhof beigesetzt" }, placeRef)).toBe("same");
    expect(eventBucketKey(burial)).toBe(eventBucketKey({ ...burial, notes: null }));
  });

  it("Orte: beide ohne Zuordnung → bereinigter Text; nur einer zugeordnet → nicht sicher gleich; verschiedene Kennungen → verschieden", () => {
    expect(comparePlaces("Musterdorf", "  musterdorf ", placeRef)).toBe("same");
    expect(comparePlaces("Musterdorf", "Musterdorf, Kreis", placeRef)).toBe("different");
    expect(comparePlaces("Probstadt, Landschaft", "Probstadt", placeRef)).toBe("similar");
    expect(comparePlaces("Probstadt, Landschaft", "Fernstadt", placeRef)).toBe("different");
    expect(compareEvents(burial, { ...burial, place: "Probstadt" }, placeRef)).toBe("similar");
  });

  it("nur andere Datumsschärfe → ähnlich, nicht gleich", () => {
    const year = { ...burial, date: new Date("1920-01-01T00:00:00Z"), datePrecision: "YEAR", dateQualifier: "EXACT" };
    expect(compareEvents(burial, year, placeRef)).toBe("similar");
    expect(compareEvents(burial, { ...burial, date: new Date("1930-01-01T00:00:00Z") }, placeRef)).toBe("different");
  });

  it("Zweitangabe, andere Art, anderer Text oder Wert → nicht gleich", () => {
    expect(compareEvents(burial, { ...burial, isAlternative: true }, placeRef)).toBe("different");
    expect(compareEvents(burial, { ...burial, type: "CREMATION" }, placeRef)).toBe("different");
    expect(compareEvents(burial, { ...burial, notes: "Anderer Text" }, placeRef)).toBe("different");
    expect(compareEvents(burial, { ...burial, notes: null }, placeRef)).toBe("different");
    // Beruf: value ist ein echter Wert, notes ein eigener Text.
    const job = { type: "OCCUPATION", value: "Schmied", notes: null };
    expect(compareEvents(job, { ...job, value: null, notes: "Schmied" }, placeRef)).toBe("different");
    expect(compareEvents(job, { ...job }, placeRef)).toBe("same");
  });
});

describe("Quellen und Belege vergleichen", () => {
  const src = { title: "Grabstein Musterfamilie", kind: "GRAVESTONE", notes: null };
  it("Quellen: alles gleich → gleich; andere Art oder Angabe → ähnlich; anderer Titel → verschieden", () => {
    expect(compareSources(src, { ...src, title: " Grabstein  Musterfamilie" })).toBe("same");
    expect(compareSources(src, { ...src, kind: "OTHER" })).toBe("similar");
    expect(compareSources(src, { ...src, author: "Jemand" })).toBe("similar");
    expect(compareSources(src, { ...src, title: "Grabstein Nachbarfamilie" })).toBe("different");
  });

  it("Belege: PARTNERSHIP und OTHER an der Partnerschaft gleich, an einer Person nicht", () => {
    const rel = { sourceId: "s", relationshipId: "r", fact: "PARTNERSHIP", detail: "Reihe 4" };
    expect(compareCitations(rel, { ...rel, fact: "OTHER" })).toBe("same");
    const person = { sourceId: "s", personId: "p", fact: "DEATH", detail: "Reihe 4" };
    expect(compareCitations(person, { ...person, fact: "OTHER" })).toBe("similar");
    expect(compareCitations(person, { ...person, detail: "Reihe 5" })).toBe("similar");
    expect(compareCitations(person, { ...person, sourceId: "t" })).toBe("different");
    // Beleg zu einem Ereignis: das Ereignis zählt.
    expect(citationKeyExact({ sourceId: "s", eventId: "e", personId: "p", fact: "EVENT" })).toBe(citationKeyExact({ sourceId: "s", eventId: "e", fact: "EVENT" }));
  });
});

describe("GEDCOM-Import legt gleichen Inhalt gleich ab", () => {
  const gedcom = (burialLines: string[], famSour: string[]) =>
    [
      "0 HEAD",
      "1 GEDC",
      "2 VERS 5.5.1",
      "1 CHAR UTF-8",
      "0 @I1@ INDI",
      "1 NAME Erna /Muster/",
      ...burialLines,
      "1 OCCU Schmiedin",
      "1 FAMS @F1@",
      "0 @I2@ INDI",
      "1 NAME Karl /Muster/",
      "1 FAMS @F1@",
      "0 @F1@ FAM",
      "1 HUSB @I2@",
      "1 WIFE @I1@",
      ...famSour,
      "0 @S1@ SOUR",
      "1 TITL Grabstein",
      "0 TRLR",
      "",
    ].join("\n");

  it("Beschreibung in der Ereigniszeile oder als NOTE → beides in notes; Beruf bleibt Wert", () => {
    const a = mapGedcomDocument(parseGedcom(gedcom(["1 BURI Auf dem Waldfriedhof", "2 DATE 1920"], [])).document);
    const b = mapGedcomDocument(parseGedcom(gedcom(["1 BURI", "2 DATE 1920", "2 NOTE Auf dem Waldfriedhof"], [])).document);
    const bur = (m: typeof a) => m.events.find((e) => e.type === "BURIAL")!;
    expect(bur(a)).toMatchObject({ value: null, notes: "Auf dem Waldfriedhof" });
    expect(bur(b)).toMatchObject({ value: null, notes: "Auf dem Waldfriedhof" });
    expect(a.events.find((e) => e.type === "OCCUPATION")).toMatchObject({ value: "Schmiedin" });
    const both = mapGedcomDocument(parseGedcom(gedcom(["1 BURI Waldfriedhof", "2 NOTE Grab Nr. 7"], [])).document);
    expect(bur(both).notes).toBe("Waldfriedhof\n\nGrab Nr. 7");
  });

  it("Beleg an der Familie und Beleg an der Heirat → beide PARTNERSHIP", () => {
    const fam = mapGedcomDocument(parseGedcom(gedcom([], ["1 SOUR @S1@", "2 PAGE Reihe 4"])).document);
    const marr = mapGedcomDocument(parseGedcom(gedcom([], ["1 MARR", "2 DATE 1878", "2 SOUR @S1@", "3 PAGE Reihe 4"])).document);
    expect(fam.citations.find((c) => c.relationshipRef)?.fact).toBe("PARTNERSHIP");
    expect(marr.citations.find((c) => c.relationshipRef)?.fact).toBe("PARTNERSHIP");
  });
});
