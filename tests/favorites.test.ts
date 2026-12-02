import { describe, expect, it } from "vitest";

import type { FuzzyDate } from "@/lib/dates";
import { FAVORITE_BIRTHDAY_LIMIT, nextBirthdays, type CalendarDay, type TodayPerson } from "@/lib/today";

/** „Geburtstage deiner Favoriten“ — reine Regel `nextBirthdays` aus lib/today.ts, alle Namen erfunden. */

const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const exact = (y: number, m: number, d: number): FuzzyDate => ({ date: utc(y, m, d), precision: "DAY", qualifier: "EXACT" });
const day = (y: number, m: number, d: number): CalendarDay => ({ year: y, month: m, day: d });

function person(id: string, birth: FuzzyDate | null, extra: Partial<TodayPerson> = {}): TodayPerson {
  return { id, name: `Person ${id}`, visible: true, birth, death: null, deathWithoutDate: false, ...extra };
}

const keys = (items: ReturnType<typeof nextBirthdays>) => items.map((a) => `${a.persons[0].id}:${a.years}:${a.daysAway}`);

describe("nextBirthdays", () => {
  it("heute eingeschlossen, nach Datum, höchstens FAVORITE_BIRTHDAY_LIMIT", () => {
    const d = day(2026, 11, 27);
    const persons = [
      person("heute", exact(1990, 11, 27)),
      person("morgen", exact(1980, 11, 28)),
      person("dezember", exact(1970, 12, 24)),
      person("januar", exact(1960, 1, 2)),
      person("maerz", exact(1985, 3, 1)),
      person("oktober", exact(2000, 10, 1)),
      person("gestern", exact(1995, 11, 26)),
    ];
    const out = nextBirthdays(d, persons);
    expect(out).toHaveLength(FAVORITE_BIRTHDAY_LIMIT);
    expect(keys(out)).toEqual(["heute:36:0", "morgen:46:1", "dezember:56:27", "januar:67:36", "maerz:42:94"]);
    expect(out.every((a) => a.birthday && a.kind === "birth")).toBe(true);
    // Weit entfernt ist auch dabei, wenn die Grenze es zulässt: gestern = in 364 Tagen.
    expect(keys(nextBirthdays(d, persons, 10)).at(-1)).toBe("gestern:32:364");
    expect(nextBirthdays(d, persons, 0)).toEqual([]);
  });

  it("nur Lebende, nur tagesgenaue und sichere Daten, nur Sichtbare", () => {
    const d = day(2026, 6, 1);
    const persons = [
      person("lebt", exact(1990, 6, 2)),
      person("tot", exact(1990, 6, 3), { death: exact(2020, 1, 1) }),
      person("sterbeort", exact(1990, 6, 4), { deathWithoutDate: true }),
      person("zu-alt", exact(1900, 6, 5)),
      person("monat", { date: utc(1990, 6, 1), precision: "MONTH", qualifier: "EXACT" }),
      person("um", { date: utc(1990, 6, 6), precision: "DAY", qualifier: "ABOUT" }),
      person("ohne", null),
      person("gesperrt", exact(1990, 6, 7), { visible: false }),
    ];
    expect(keys(nextBirthdays(d, persons))).toEqual(["lebt:36:1"]);
  });

  it("29. Februar: in Nicht-Schaltjahren am 28. Februar, im Schaltjahr am 29.", () => {
    const leapling = [person("schalttag", exact(2000, 2, 29))];
    const in2027 = nextBirthdays(day(2027, 2, 1), leapling);
    expect(in2027[0].on).toEqual(day(2027, 2, 28));
    expect(in2027[0].years).toBe(27);
    const in2028 = nextBirthdays(day(2028, 2, 1), leapling);
    expect(in2028[0].on).toEqual(day(2028, 2, 29));
  });

  it("am Tag der Geburt selbst kein „Geburtstag mit 0 Jahren“ (wie auf der Startseite)", () => {
    expect(nextBirthdays(day(2026, 3, 10), [person("baby", exact(2026, 3, 10))])).toEqual([]);
    expect(keys(nextBirthdays(day(2026, 3, 11), [person("baby", exact(2026, 3, 10))]))).toEqual(["baby:1:364"]);
  });
});
