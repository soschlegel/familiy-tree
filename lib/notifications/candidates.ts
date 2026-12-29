/**
 * Kandidaten der Geburtstags-Erinnerungen: je Benutzer mit mindestens einem
 * Push-Abo die Personen, an deren Geburtstag erinnert werden soll — seine
 * Favoriten —, geladen mit den Rechten, die der Benutzer JETZT hat.
 * Beschreibung: docs/komponenten/benachrichtigungen.md.
 *
 * Nahtstelle zu den Favoriten: Welche Personen ein Benutzer markiert hat,
 * liefert allein `favoritePersonIdsOf` (siehe dort). Alles andere — wer ein
 * Abo hat, Rechte, Lebensdaten — ist hier fertig und getestet.
 */
import { prisma } from "../prisma";
import { fuzzyField } from "../dates";
import { deceasedWithoutDeathDate } from "../life-status";
import { canViewPerson, loadScope, personVisibilityFilter, type Scope } from "../scope";
import { personName } from "../person-name";
import type { BirthdayPerson } from "./birthdays";

export type UserBirthdayCandidates = {
  userId: string;
  persons: BirthdayPerson[];
};

/**
 * Kennungen der Favoriten eines Benutzers (Tabelle PersonFavorite, Paket
 * „Favoriten“, lib/services/favorites.ts). Sichtbarkeit und „lebend“ prüfen
 * `loadBirthdayPersons` bzw. `dueBirthdayReminders` danach — hier also nur
 * die Kennungen.
 */
export async function favoritePersonIdsOf(userId: string): Promise<string[]> {
  const rows = await prisma.personFavorite.findMany({
    where: { userId },
    select: { personId: true },
  });
  return rows.map((r) => r.personId);
}

const PERSON_SELECT = {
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
} as const;

/**
 * Personen zu Kennungen, nur die für `scope` sichtbaren (schon in der
 * Abfrage eingegrenzt, zusätzlich mit canViewPerson geprüft). Nicht
 * sichtbare oder unbekannte Kennungen fallen still heraus.
 */
export async function loadBirthdayPersons(scope: Scope, personIds: readonly string[]): Promise<BirthdayPerson[]> {
  if (personIds.length === 0) return [];
  const rows = await prisma.person.findMany({
    where: { AND: [{ id: { in: [...new Set(personIds)] } }, personVisibilityFilter(scope)] },
    select: PERSON_SELECT,
  });
  return rows
    .map((r) => ({
      id: r.id,
      name: personName(r),
      visible: canViewPerson(
        scope,
        r.families.map((f) => f.familyId),
      ),
      birth: fuzzyField(r, "birthDate"),
      death: fuzzyField(r, "deathDate"),
      deathWithoutDate: deceasedWithoutDeathDate(r),
    }))
    .filter((p) => p.visible);
}

/** Aktive Benutzer mit mindestens einem Push-Abo. */
export async function usersWithSubscriptions(): Promise<{ id: string; role: import("@prisma/client").Role }[]> {
  return prisma.user.findMany({
    where: { status: "ACTIVE", pushSubscriptions: { some: {} } },
    select: { id: true, role: true },
    orderBy: { id: "asc" },
  });
}

/**
 * Je Benutzer mit Push-Abo die sichtbaren Favoriten samt Lebensdaten — der
 * einzige Weg, auf dem der Zeitplan (lib/notifications/run.ts) Kandidaten
 * bekommt. `idsOf` ist nur für Tests ersetzbar.
 */
export async function favoriteBirthdayCandidates(
  idsOf: (userId: string) => Promise<string[]> = favoritePersonIdsOf,
): Promise<UserBirthdayCandidates[]> {
  const out: UserBirthdayCandidates[] = [];
  for (const user of await usersWithSubscriptions()) {
    const ids = await idsOf(user.id);
    if (ids.length === 0) continue;
    const scope = await loadScope(user.id, user.role);
    const persons = await loadBirthdayPersons(scope, ids);
    if (persons.length > 0) out.push({ userId: user.id, persons });
  }
  return out;
}
