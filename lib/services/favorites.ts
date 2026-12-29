import type { Prisma } from "@prisma/client";

import { prisma } from "../prisma";
import { canViewPerson, personVisibilityFilter, type Scope } from "../scope";
import { fuzzyField } from "../dates";
import { deceasedWithoutDeathDate } from "../life-status";
import { calendarDayIn, daysBetween, nextBirthdays, type Anniversary, type CalendarDay } from "../today";
import { personName } from "../person-name";
import { ServiceError } from "./errors";

/**
 * Favoriten („nahe Verwandtschaft“): Personen, die ein Benutzer für sich
 * markiert (Tabelle PersonFavorite). Jeder Benutzer hat seine eigenen — alle
 * Funktionen arbeiten nur mit `scope.userId`, eine fremde Benutzerkennung
 * gibt es hier nicht.
 *
 * Rechte: Markieren nur, wer die Person sehen darf (sonst NOT_FOUND wie
 * überall). Gelesen wird immer über die Sichtbarkeit der Person: verliert der
 * Benutzer später die Sicht, bleibt seine Zeile stehen, gibt aber nirgends
 * etwas preis — nicht als Name, nicht als Zahl.
 *
 * Kein Eintrag im Änderungsprotokoll: eine persönliche Einstellung wie die
 * Lesemarke der Neuigkeiten, kein Datenstand des Stammbaums.
 */

const ID_MAX = 64;

function checkPersonId(personId: unknown): string {
  if (typeof personId !== "string" || personId.length === 0 || personId.length > ID_MAX) {
    throw new ServiceError("VALIDATION", "Ungültige Personenkennung", {
      issues: [{ path: ["personId"], message: "Ungültige Personenkennung" }],
    });
  }
  return personId;
}

/**
 * Prisma-Filter „nur Favoriten des Benutzers“ für Personenabfragen — immer
 * zusätzlich zu `personVisibilityFilter` verwenden (die Sichtbarkeit prüft
 * dieser Filter nicht).
 */
export function favoritePersonFilter(scope: Pick<Scope, "userId">): Prisma.PersonWhereInput {
  return { favoredBy: { some: { userId: scope.userId } } };
}

/**
 * Person als Favorit markieren (`on`) bzw. die Markierung entfernen.
 * Markieren: nur sichtbare Personen, sonst NOT_FOUND; doppeltes Markieren
 * ändert nichts. Entfernen geht immer (auch nach verlorener Sicht) und
 * verrät nichts — das Ergebnis ist dasselbe, ob es die Person gibt oder nicht.
 */
export async function setFavorite(
  scope: Scope,
  personId: unknown,
  on: boolean,
): Promise<{ personId: string; favorite: boolean }> {
  const id = checkPersonId(personId);
  if (!on) {
    await prisma.personFavorite.deleteMany({ where: { userId: scope.userId, personId: id } });
    return { personId: id, favorite: false };
  }
  const person = await prisma.person.findUnique({
    where: { id },
    select: { families: { select: { familyId: true } } },
  });
  if (!person || !canViewPerson(scope, person.families.map((f) => f.familyId))) {
    throw new ServiceError("NOT_FOUND", "Person nicht gefunden");
  }
  await prisma.personFavorite.upsert({
    where: { userId_personId: { userId: scope.userId, personId: id } },
    create: { userId: scope.userId, personId: id },
    update: {},
  });
  return { personId: id, favorite: true };
}

/** Kennungen aller Favoriten des Benutzers, die er (noch) sehen darf. */
export async function favoritePersonIds(scope: Scope): Promise<Set<string>> {
  const rows = await prisma.personFavorite.findMany({
    where: { userId: scope.userId, person: personVisibilityFilter(scope) },
    select: { personId: true },
  });
  return new Set(rows.map((r) => r.personId));
}

/** Ist die (sichtbare) Person ein Favorit des Benutzers? Unsichtbar → false. */
export async function isFavorite(scope: Scope, personId: string): Promise<boolean> {
  const row = await prisma.personFavorite.findFirst({
    where: { userId: scope.userId, personId, person: personVisibilityFilter(scope) },
    select: { personId: true },
  });
  return row !== null;
}

export type FavoriteBirthdays = {
  day: CalendarDay;
  isRealToday: boolean;
  /** Zahl der sichtbaren Favoriten (0 → Hinweis, wie man welche markiert). */
  favoriteCount: number;
  /** Die nächsten Geburtstage lebender Favoriten, heute eingeschlossen. */
  birthdays: Anniversary[];
};

/**
 * Startseite, Abschnitt „Geburtstage deiner Favoriten“: die nächsten
 * Geburtstage lebender Favoriten ab dem gewählten Tag (lib/today.ts,
 * `nextBirthdays`; dieselben Regeln wie „Heute in der Familie“). Eine
 * Abfrage, schon in der Datenbank auf Favoriten des Benutzers und sichtbare
 * Personen eingegrenzt; je Person zusätzlich `canViewPerson`.
 */
export async function favoriteBirthdays(
  scope: Scope,
  opts: { day?: CalendarDay | null; now?: Date; limit?: number } = {},
): Promise<FavoriteBirthdays> {
  const realToday = calendarDayIn(opts.now ?? new Date());
  const day = opts.day ?? realToday;
  const rows = await prisma.person.findMany({
    where: { AND: [personVisibilityFilter(scope), favoritePersonFilter(scope)] },
    select: {
      id: true,
      givenName: true,
      familyName: true,
      birthDate: true,
      birthDatePrecision: true,
      birthDateQualifier: true,
      birthDateTo: true,
      birthDateToPrecision: true,
      deathDate: true,
      deathDatePrecision: true,
      deathDateQualifier: true,
      deathDateTo: true,
      deathDateToPrecision: true,
      deathDatePhrase: true,
      deathPlace: true,
      deathCause: true,
      deceased: true,
      families: { select: { familyId: true } },
    },
  });
  const persons = rows
    .map((r) => ({
      id: r.id,
      name: personName(r),
      visible: canViewPerson(scope, r.families.map((f) => f.familyId)),
      birth: fuzzyField(r, "birthDate"),
      death: fuzzyField(r, "deathDate"),
      deathWithoutDate: deceasedWithoutDeathDate(r),
    }))
    .filter((p) => p.visible);
  return {
    day,
    isRealToday: daysBetween(realToday, day) === 0,
    favoriteCount: persons.length,
    birthdays: nextBirthdays(day, persons, opts.limit),
  };
}
