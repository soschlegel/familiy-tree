/**
 * Zentrale Regel „lebt noch / verstorben“ (lib/life-status.ts) und ihre
 * Wirkung in den reinen Auswertungen: Häkchen „verstorben“ ohne
 * Sterbedaten. Nur erfundene Namen, ohne Datenbank.
 */
import { describe, expect, it } from "vitest";

import { toFuzzyDate, fuzzyColumns, type FuzzyDate } from "@/lib/dates";
import {
  bornOverLifespanAgo,
  deceasedWithoutDeathDate,
  hasDeathDetails,
  countLifeStatus,
  deathDateGapOf,
  isLivingPerson,
  lifeStatusOf,
  isRecordedDeceased,
  presumedDeadByBirth,
} from "@/lib/life-status";
import { isLiving as isLivingToday, nextBirthdays, type TodayPerson } from "@/lib/today";
import { isLiving as isLivingRecord } from "@/lib/records";
import { computeStatistics, type StatPerson } from "@/lib/statistics";
import { lifeSpan } from "@/lib/tree-layout";
import { toPersonBrief } from "@/lib/services/dto";
import { lifespan as mcpLifespan } from "@/mcp/format";
import { findConsistencyIssues, type ConsistencyPerson } from "@/lib/consistency";
import { compareFields, resolvePersonMerge, type PersonValues } from "@/lib/merge-rules";
import { personQuality, type ProgressPerson } from "@/lib/research-progress";
import { buildBiography, isDeceased, type BiographyInput } from "@/lib/biography";
import { buildMapData } from "@/lib/map/build";
import { importFingerprint } from "@/lib/import-fingerprint";

const day = (y: number, m = 3, d = 12): FuzzyDate => toFuzzyDate(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`, "DAY", "EXACT")!;
const NOW = new Date("2026-12-02T12:00:00Z");
const TODAY = { year: 2026, month: 12, day: 2 };

describe("zentrale Regel", () => {
  it("Häkchen oder irgendeine Sterbeangabe: verstorben", () => {
    expect(isRecordedDeceased({})).toBe(false);
    expect(isRecordedDeceased({ deceased: false })).toBe(false);
    expect(isRecordedDeceased({ deceased: true })).toBe(true);
    expect(isRecordedDeceased({ deathDate: new Date("1950-01-01") })).toBe(true);
    expect(isRecordedDeceased({ deathDate: "1950-01-01T00:00:00.000Z" })).toBe(true);
    expect(isRecordedDeceased({ deathDatePhrase: "Palmsonntag 1950" })).toBe(true);
    expect(isRecordedDeceased({ deathPlace: "Musterstadt" })).toBe(true);
    expect(isRecordedDeceased({ deathCause: "Fieber" })).toBe(true);
    // Leere Texte zählen nicht.
    expect(isRecordedDeceased({ deathPlace: "  ", deathCause: "", deathDate: null })).toBe(false);
    expect(hasDeathDetails({ deceased: true })).toBe(false);
  });

  it("verstorben ohne Sterbedatum", () => {
    expect(deceasedWithoutDeathDate({ deceased: true })).toBe(true);
    expect(deceasedWithoutDeathDate({ deathPlace: "Musterstadt" })).toBe(true);
    expect(deceasedWithoutDeathDate({ deceased: true, deathDate: new Date("1950-01-01") })).toBe(false);
    expect(deceasedWithoutDeathDate({})).toBe(false);
  });

  it("vermutlich verstorben nach Geburt (spätester möglicher Zeitpunkt)", () => {
    expect(presumedDeadByBirth(day(1900), 2026)).toBe(true);
    expect(presumedDeadByBirth(day(1950), 2026)).toBe(false);
    expect(presumedDeadByBirth(null, 2026)).toBe(false);
    expect(bornOverLifespanAgo(Infinity, 2026)).toBe(false);
    expect(isLivingPerson(false, day(1950), 2026)).toBe(true);
    expect(isLivingPerson(true, day(1950), 2026)).toBe(false);
    expect(isLivingPerson(false, day(1900), 2026)).toBe(false);
    expect(isLivingPerson(false, null, 2026)).toBe(true);
    // Zählregel für Summen: vermutlich Verstorbene zählen als verstorben und eigens.
    const statuses = [lifeStatusOf(false, day(1950), 2026), lifeStatusOf(false, null, 2026), lifeStatusOf(true, day(1900), 2026), lifeStatusOf(false, day(1900), 2026)];
    expect(statuses).toEqual(["living", "living", "deceased", "presumed"]);
    expect(countLifeStatus(statuses)).toEqual({ living: 2, deceased: 2, presumedDeceased: 1 });
  });
});

describe("Startseite, Geburtstage, Rekorde, Statistik", () => {
  const todayPerson = (id: string, extra: Partial<TodayPerson> = {}): TodayPerson => ({
    id,
    name: `Person ${id}`,
    visible: true,
    birth: day(1960, 12, 5),
    death: null,
    deathWithoutDate: false,
    ...extra,
  });

  it("verstorben ohne Datum: kein Geburtstag, nicht lebend", () => {
    const flagged = todayPerson("markiert", { deathWithoutDate: deceasedWithoutDeathDate({ deceased: true }) });
    expect(isLivingToday(flagged, TODAY)).toBe(false);
    expect(isLivingToday(todayPerson("lebt"), TODAY)).toBe(true);
    const next = nextBirthdays(TODAY, [todayPerson("lebt"), flagged], 5);
    expect(next.map((a) => a.persons[0].id)).toEqual(["lebt"]);
    expect(isLivingRecord({ birth: day(1960), death: null, deathWithoutDate: true }, NOW)).toBe(false);
  });

  it("Statistik zählt die markierte Person als verstorben, nicht als „vermutlich“", () => {
    const base: StatPerson = {
      id: "x",
      visible: true,
      givenName: "Anna",
      familyName: "Beispiel",
      birthName: null,
      gender: "FEMALE",
      birth: day(1960),
      death: null,
      deathWithoutDate: false,
      place: null,
    };
    const r = computeStatistics({
      persons: [
        { ...base, id: "lebt" },
        { ...base, id: "markiert", deathWithoutDate: deceasedWithoutDeathDate({ deceased: true }) },
      ],
      relationships: [],
      events: [],
      now: NOW,
    } as unknown as Parameters<typeof computeStatistics>[0]);
    expect(r.totals.living).toBe(1);
    expect(r.totals.deceased).toBe(1);
    expect(r.totals.presumedDeceased).toBe(0);
  });
});

describe("Lebensspanne", () => {
  const brief = { birthDate: "1925-01-01T00:00:00.000Z", birthDatePrecision: "YEAR", deathDate: null };

  it("App: „1925 – ?“ statt „* 1925“, ohne Geburt „† ?“", () => {
    expect(lifeSpan(brief)).toBe("* 1925");
    expect(lifeSpan({ ...brief, deceased: true })).toBe("1925 – ?");
    expect(lifeSpan({ ...brief, deathPlace: "Musterstadt" })).toBe("1925 – ?");
    expect(lifeSpan({ birthDate: null, deathDate: null, deceased: true })).toBe("† ?");
    expect(lifeSpan({ birthDate: null, deathDate: null })).toBe("");
  });

  it("Kurzform (toPersonBrief) nimmt den Wortlaut mit, ohne Sterbeort und Todesursache auszuliefern", () => {
    const row = {
      id: "p",
      givenName: "Anna",
      familyName: "Beispiel",
      birthName: null,
      gender: "FEMALE" as const,
      birthDate: null,
      birthPlace: null,
      deathDate: null,
    };
    expect(lifeSpan(toPersonBrief({ ...row, birthDatePhrase: "Weihnachten 1810", deathDatePhrase: "Palmsonntag 1864" }))).toBe("Weihnachten 1810 – Palmsonntag 1864");
    const cause = toPersonBrief({ ...row, birthDate: "1925-01-01T00:00:00.000Z", deathPlace: "Musterstadt", deathCause: "Fieber" });
    expect(lifeSpan(cause)).toBe("1925 – ?");
    expect(cause).not.toHaveProperty("deathPlace");
    expect(cause).not.toHaveProperty("deathCause");
    // Ohne Wortlaut kommt kein leeres Feld dazu.
    expect(cause).not.toHaveProperty("deathDatePhrase");
  });

  it("MCP: „1925 –“ (nichts erfasst) bzw. „1925 – ?“ (verstorben)", () => {
    const p = { birthDate: "1925-01-01", birthDatePrecision: "YEAR", birthDateQualifier: "EXACT", deathDate: null, deathDatePrecision: "DAY", deathDateQualifier: "EXACT" };
    expect(mcpLifespan(p)).toBe("1925 –");
    expect(mcpLifespan({ ...p, deceased: true })).toBe("1925 – ?");
    expect(mcpLifespan({ ...p, birthDate: null, deceased: true })).toBe("? – ?");
  });
});

describe("Datenlücke „Sterbedatum fehlt“", () => {
  const old = day(1900);

  it("„vermutlich verstorben“ genau bei Lebensstand „presumed“", () => {
    expect(deathDateGapOf({}, old, 2026)).toBe("probablyDeceasedWithoutDeathDate");
    expect(deathDateGapOf({}, day(1950), 2026)).toBeNull();
    expect(deathDateGapOf({}, null, 2026)).toBeNull();
    // Als verstorben erfasst: nie „vermutlich“, auch über 100 Jahre nach der Geburt.
    expect(deathDateGapOf({ deathPlace: "Musterstadt" }, old, 2026)).toBe("deathPlaceWithoutDeathDate");
  });

  it("wer ohne Sterbedatum als verstorben erfasst ist, steht immer unter genau einer Lücke", () => {
    for (const birth of [old, day(1950), null]) {
      for (const facts of [{ deceased: true }, { deathCause: "Fieber" }, { deathDatePhrase: "Palmsonntag 1964" }]) {
        expect(deathDateGapOf(facts, birth, 2026), JSON.stringify(facts)).toBe("deceasedWithoutDeathDate");
        expect(deathDateGapOf({ ...facts, deathPlace: "Musterstadt" }, birth, 2026)).toBe("deathPlaceWithoutDeathDate");
      }
      expect(deathDateGapOf({ deceased: true, deathPlace: "Musterstadt", deathDate: new Date("1950-01-01") }, birth, 2026)).toBeNull();
    }
  });
});

describe("Konsistenzprüfung", () => {
  const d = (s: string) => new Date(`${s}T00:00:00Z`);
  const old: ConsistencyPerson = { id: "alt", givenName: "Karl", familyName: "Beispiel", gender: "MALE", birthDate: d("1880-01-01"), deathDate: null };

  it("über 110 Jahre ohne Sterbedatum: nur, wenn nicht als verstorben erfasst", () => {
    expect(findConsistencyIssues([old], [], NOW).map((i) => i.kind)).toEqual(["lifespanOver110"]);
    expect(findConsistencyIssues([{ ...old, deceased: true }], [], NOW)).toEqual([]);
  });
});

describe("Zusammenführen", () => {
  const person = (extra: Record<string, unknown> = {}): PersonValues =>
    ({
      givenName: "Anna",
      familyName: "Beispiel",
      birthName: null,
      nickname: null,
      namePrefix: null,
      nameSuffix: null,
      gender: "FEMALE",
      ...fuzzyColumns("birthDate", day(1920)),
      birthDatePhrase: null,
      birthPlace: null,
      ...fuzzyColumns("deathDate", null),
      deathDatePhrase: null,
      deathPlace: null,
      deathCause: null,
      deceased: false,
      notes: null,
      ...extra,
    }) as PersonValues;

  it("verstorben, wenn eine der beiden es ist — in der Vorschau sichtbar, keine Wahl", () => {
    const keep = person();
    const other = person({ deceased: true });
    const field = compareFields(keep, other).find((f) => f.field === "deceased")!;
    expect(field).toMatchObject({ keep: "", other: "ja", differs: false, choice: "other" });
    expect(resolvePersonMerge(keep, other, {}).columns.deceased).toBe(true);
    // Auch eine ausdrückliche andere Wahl ändert nichts.
    expect(resolvePersonMerge(keep, other, { deceased: "keep" }).columns.deceased).toBe(true);
    expect(resolvePersonMerge(other, keep, {}).columns.deceased).toBe(true);
    expect(resolvePersonMerge(keep, person(), {}).columns.deceased).toBe(false);
  });

  it("Sterbedatum der anderen Seite: Ergebnis hat das Datum, Häkchen nicht nötig", () => {
    const withDate = person(fuzzyColumns("deathDate", day(1990)));
    const r = resolvePersonMerge(person(), withDate, {});
    expect(r.columns.deceased).toBe(false);
    expect(isRecordedDeceased(r.columns)).toBe(true);
  });

  it("nicht gewähltes Sterbedatum als Zweitangabe: Häkchen hält „verstorben“ fest", () => {
    const withDate = person(fuzzyColumns("deathDate", day(1990)));
    const r = resolvePersonMerge(person(), withDate, { deathDate: "keep" });
    expect(r.alternates.some((a) => a.type === "DEATH")).toBe(true);
    expect(r.columns.deceased).toBe(true);
  });
});

describe("Forschungs-Fortschritt", () => {
  const p = (extra: Partial<ProgressPerson> = {}): ProgressPerson => ({
    id: "x",
    name: "Anna Beispiel",
    gender: "FEMALE",
    birth: day(1960),
    birthPhrase: false,
    birthPlace: "Musterstadt",
    death: null,
    deathPhrase: false,
    deathPlace: null,
    deceased: false,
    ...extra,
  });
  const ctx = { parentCount: 2, bornBy: Infinity, now: NOW, birthEvidence: "none" as const, deathEvidence: "none" as const };

  it("markiert verstorben: Sterbedaten zählen (Lücke „Sterbedatum fehlt“), nicht „vermutlich“", () => {
    expect(personQuality(p(), ctx).mortal).toBe(false);
    const q = personQuality(p({ deceased: true }), ctx);
    expect(q.mortal).toBe(true);
    expect(q.presumedDead).toBe(false);
    expect(q.checks.find((c) => c.key === "deathDate")).toMatchObject({ points: 0, max: 1 });
    expect(q.complete).toBe(false);
  });
});

describe("Lebenslauf", () => {
  const input = (person: Partial<BiographyInput["person"]>, extra: Partial<BiographyInput> = {}): BiographyInput => ({
    person: {
      givenName: "Anna",
      familyName: "Beispiel",
      birthName: null,
      nickname: null,
      namePrefix: null,
      nameSuffix: null,
      gender: "FEMALE",
      birth: day(1960, 5, 4),
      birthPhrase: null,
      birthPlace: "Musterstadt",
      death: null,
      deathPhrase: null,
      deathPlace: null,
      deathCause: null,
      ...person,
    },
    otherNames: [],
    parents: [],
    siblingRank: null,
    partnerships: [],
    otherChildren: [],
    events: [],
    today: TODAY,
    ...extra,
  });

  it("Häkchen: Vergangenheit statt Gegenwart", () => {
    expect(isDeceased(input({ deceased: true }))).toBe(true);
    expect(isDeceased(input({}))).toBe(false);
    const job = { events: [{ type: "OCCUPATION" as const, label: null, date: null, place: null, value: "Lehrerin" }] } as Partial<BiographyInput>;
    const living = buildBiography(input({}, job))!.text;
    const dead = buildBiography(input({ deceased: true }, job))!.text;
    expect(living).toContain("Als Beruf ist Lehrerin erfasst.");
    expect(dead).toContain("war als Lehrerin tätig");
    expect(dead).not.toContain("starb");
  });
});

describe("Karte", () => {
  it("verstorben ohne Todesjahr: lebt im laufenden Jahr nicht mehr", () => {
    const base = { name: "Anna", birth: day(1960), birthPlace: null, death: null, deathPlace: null, lines: [] };
    const r = buildMapData({
      persons: [
        { ...base, id: "lebt" },
        { ...base, id: "markiert", deceased: true },
      ],
      facts: [],
      coords: () => null,
      currentYear: 2026,
    });
    const y1 = Object.fromEntries(r.persons.map((p) => [p.id, p.y1]));
    expect(y1).toEqual({ lebt: 2026, markiert: 2025 });
  });
});

describe("Import-Fingerabdruck", () => {
  it("Häkchen nicht gesetzt: Fingerabdruck wie vor dem Merkmal (ältere Importe bleiben gültig)", () => {
    const row = { givenName: "Anna", familyName: "Beispiel" };
    expect(importFingerprint("PERSON", { ...row, deceased: false })).toBe(importFingerprint("PERSON", row));
    expect(importFingerprint("PERSON", { ...row, deceased: true })).not.toBe(importFingerprint("PERSON", row));
  });
});
