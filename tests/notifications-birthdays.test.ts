/**
 * Geburtstags-Erinnerungen per Push — reine Berechnung
 * (lib/notifications/birthdays.ts): fällige Erinnerungen „in 7 Tagen“ und
 * „heute“, Jahreswechsel, 29. Februar, Lebende, Sichtbarkeit, Zeitzone und
 * Versandstunde, Text der Mitteilungen.
 */
import { describe, expect, it } from "vitest";

import type { FuzzyDate } from "@/lib/dates";
import {
  birthdayMessages,
  dueBirthdayReminders,
  dueDay,
  hourIn,
  MAX_NAMES,
  notifyTiming,
  type BirthdayPerson,
} from "@/lib/notifications/birthdays";
import type { CalendarDay } from "@/lib/today";

const exact = (iso: string): FuzzyDate => ({ date: new Date(`${iso}T00:00:00Z`), precision: "DAY", qualifier: "EXACT" });
const day = (iso: string): CalendarDay => {
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y, month: m, day: d };
};

function person(id: string, birth: string | FuzzyDate | null, extra: Partial<BirthdayPerson> = {}): BirthdayPerson {
  return {
    id,
    name: `Person ${id}`,
    visible: true,
    birth: typeof birth === "string" ? exact(birth) : birth,
    death: null,
    deathWithoutDate: false,
    ...extra,
  };
}

const summary = (d: string, persons: BirthdayPerson[]) =>
  dueBirthdayReminders(day(d), persons).map((r) => `${r.kind} ${r.personId} ${r.age}`);

describe("dueBirthdayReminders", () => {
  it("am Tag selbst und genau sieben Tage vorher, sonst nichts", () => {
    const p = [person("a", "1990-03-14")];
    expect(summary("2026-03-14", p)).toEqual(["birthday-today a 36"]);
    expect(summary("2026-03-07", p)).toEqual(["birthday-7d a 36"]);
    for (const d of ["2026-03-06", "2026-03-08", "2026-03-13", "2026-03-15"]) expect(summary(d, p), d).toEqual([]);
  });

  it("Jahreswechsel: Erinnerung im Dezember für einen Geburtstag im Januar mit dem neuen Alter", () => {
    const p = [person("a", "1980-01-03")];
    const r = dueBirthdayReminders(day("2026-12-27"), p);
    expect(r).toEqual([{ kind: "birthday-7d", personId: "a", name: "Person a", age: 47, on: day("2027-01-03") }]);
    expect(summary("2027-01-03", p)).toEqual(["birthday-today a 47"]);
  });

  it("29. Februar: in Nicht-Schaltjahren am 28. Februar, im Schaltjahr am 29.", () => {
    const p = [person("x", "2000-02-29")];
    expect(summary("2027-02-28", p)).toEqual(["birthday-today x 27"]);
    expect(summary("2027-02-21", p)).toEqual(["birthday-7d x 27"]);
    expect(summary("2027-03-01", p)).toEqual([]);
    expect(summary("2028-02-29", p)).toEqual(["birthday-today x 28"]);
    expect(summary("2028-02-22", p)).toEqual(["birthday-7d x 28"]);
    // Im Schaltjahr nicht zusätzlich am 28.
    expect(summary("2028-02-28", p)).toEqual([]);
  });

  it("nur Lebende: Sterbedatum, Sterbeangabe ohne Datum und vermutete Lebensspanne schließen aus", () => {
    const persons = [
      person("tot", "1950-05-01", { death: exact("2010-01-01") }),
      person("ort", "1950-05-01", { deathWithoutDate: true }),
      person("alt", "1880-05-01"),
      person("lebt", "1950-05-01"),
    ];
    expect(summary("2026-05-01", persons)).toEqual(["birthday-today lebt 76"]);
  });

  it("nur tagesgenaue, sichere Geburtsdaten", () => {
    const persons = [
      person("monat", { date: new Date("1990-06-01T00:00:00Z"), precision: "MONTH", qualifier: "EXACT" }),
      person("um", { date: new Date("1990-06-01T00:00:00Z"), precision: "DAY", qualifier: "ABOUT" }),
      person("ohne", null),
      person("genau", "1990-06-01"),
    ];
    expect(summary("2026-06-01", persons)).toEqual(["birthday-today genau 36"]);
  });

  it("nicht sichtbare Personen fallen immer heraus, doppelte zählen einmal", () => {
    const persons = [person("geheim", "1990-06-01", { visible: false }), person("a", "1990-06-01"), person("a", "1990-06-01")];
    expect(summary("2026-06-01", persons)).toEqual(["birthday-today a 36"]);
  });

  it("erst ab dem ersten Geburtstag (kein „wird 0“)", () => {
    expect(summary("2026-06-01", [person("baby", "2026-06-01")])).toEqual([]);
    expect(summary("2026-05-25", [person("baby", "2025-06-01")])).toEqual(["birthday-7d baby 1"]);
  });

  it("Reihenfolge: heute vor in-7-Tagen, dann nach Name", () => {
    const persons = [
      person("b", "1990-06-08", { name: "Berta" }),
      person("a", "1990-06-01", { name: "Anton" }),
      person("c", "1991-06-01", { name: "Carl" }),
    ];
    expect(summary("2026-06-01", persons)).toEqual(["birthday-today a 36", "birthday-today c 35", "birthday-7d b 36"]);
  });
});

describe("Zeitpunkt: Zeitzone und Versandstunde", () => {
  const berlin8 = { timeZone: "Europe/Berlin", hour: 8 };

  it("Stichtag nach Europe/Berlin, nicht nach UTC", () => {
    // 23:30 UTC am 31.12. ist in Berlin schon der 1.1., 0:30 Uhr — vor 8 Uhr nichts fällig.
    expect(dueDay(new Date("2026-12-31T23:30:00Z"), berlin8)).toBeNull();
    expect(dueDay(new Date("2026-12-31T23:30:00Z"), { timeZone: "Europe/Berlin", hour: 0 })).toEqual(day("2027-01-01"));
    // 7:00 UTC im Winter = 8:00 Berlin → fällig.
    expect(dueDay(new Date("2027-01-01T07:00:00Z"), berlin8)).toEqual(day("2027-01-01"));
    expect(dueDay(new Date("2027-01-01T06:59:00Z"), berlin8)).toBeNull();
  });

  it("Sommerzeit: 8 Uhr Berlin ist 6 Uhr UTC", () => {
    expect(hourIn(new Date("2026-07-01T06:00:00Z"), "Europe/Berlin")).toBe(8);
    expect(dueDay(new Date("2026-07-01T05:59:00Z"), berlin8)).toBeNull();
    expect(dueDay(new Date("2026-07-01T06:00:00Z"), berlin8)).toEqual(day("2026-07-01"));
  });

  it("bis Mitternacht wird nachgeholt, danach gilt der neue Tag", () => {
    expect(dueDay(new Date("2026-07-01T21:59:00Z"), berlin8)).toEqual(day("2026-07-01"));
    // 22:00 UTC = 0:00 Berlin am 2.7. — vor der Versandstunde: nichts (auch nicht der 1.7.).
    expect(dueDay(new Date("2026-07-01T22:00:00Z"), berlin8)).toBeNull();
  });

  it("Umgebung: Standard Europe/Berlin und 8 Uhr, Ungültiges fällt zurück", () => {
    expect(notifyTiming({})).toEqual({ timeZone: "Europe/Berlin", hour: 8 });
    expect(notifyTiming({ NOTIFY_TIMEZONE: "America/New_York", NOTIFY_HOUR: "0" })).toEqual({ timeZone: "America/New_York", hour: 0 });
    expect(notifyTiming({ NOTIFY_TIMEZONE: "Mars/Olymp", NOTIFY_HOUR: "25" })).toEqual({ timeZone: "Europe/Berlin", hour: 8 });
    expect(notifyTiming({ NOTIFY_TIMEZONE: "", NOTIFY_HOUR: "" })).toEqual({ timeZone: "Europe/Berlin", hour: 8 });
    expect(notifyTiming({ NOTIFY_HOUR: "7.5" }).hour).toBe(8);
  });

  it("andere Zeitzone verschiebt den Stichtag", () => {
    // 3:00 UTC am 1.7. = 23:00 am 30.6. in New York.
    expect(dueDay(new Date("2026-07-01T03:00:00Z"), { timeZone: "America/New_York", hour: 8 })).toEqual(day("2026-06-30"));
  });
});

describe("birthdayMessages", () => {
  it("eine Person: Personenseite, Titel je Art, Alter im Text", () => {
    const d = day("2026-06-01");
    const r = dueBirthdayReminders(d, [person("p1", "1990-06-01", { name: "Anna Beispiel" }), person("p2", "1960-06-08", { name: "Karl Muster" })]);
    expect(birthdayMessages(d, r)).toEqual([
      { title: "Geburtstag in einer Woche", body: "Karl Muster wird am 8. Juni 66", url: "/people/p2", tag: "birthday-7d-2026-06-01" },
      { title: "Heute Geburtstag", body: "Anna Beispiel wird heute 36", url: "/people/p1", tag: "birthday-today-2026-06-01" },
    ]);
  });

  it("mehrere am selben Tag: eine Mitteilung, Startseite, höchstens MAX_NAMES Namen", () => {
    const d = day("2026-06-01");
    const names = ["Anna", "Berta", "Carl", "Dora", "Emil"];
    const persons = names.map((n, i) => person(`p${i}`, `199${i}-06-01`, { name: n }));
    const [m] = birthdayMessages(d, dueBirthdayReminders(d, persons));
    expect(m.title).toBe("Heute Geburtstag");
    expect(m.url).toBe("/");
    expect(m.body).toBe("Anna wird heute 36, Berta wird heute 35, Carl wird heute 34 und 2 weitere Personen");
    expect(MAX_NAMES).toBe(3);
    const [one] = birthdayMessages(d, dueBirthdayReminders(d, persons.slice(0, 4)));
    expect(one.body.endsWith("und 1 weitere Person")).toBe(true);
  });

  it("ohne Erinnerungen keine Mitteilung", () => {
    expect(birthdayMessages(day("2026-06-01"), [])).toEqual([]);
  });

  it("Kennung der Person wird für die Adresse kodiert", () => {
    const d = day("2026-06-01");
    const [m] = birthdayMessages(d, dueBirthdayReminders(d, [person("a/b?c", "1990-06-01")]));
    expect(m.url).toBe("/people/a%2Fb%3Fc");
  });
});
