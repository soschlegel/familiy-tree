/**
 * Favoriten gegen die Mock-Datenbank (lib/services/favorites.ts):
 * - markieren nur sichtbarer Personen (sonst NOT_FOUND), Entfernen immer;
 * - jeder Benutzer hat seine eigenen;
 * - verliert der Benutzer die Sicht, gibt der Favorit nirgends etwas preis
 *   (Kennungen, Personenliste, Geburtstage), die Zeile bleibt aber;
 * - Zusammenführen hängt Favoriten auf die bleibende Person um, ohne Duplikat;
 * - „Geburtstage deiner Favoriten“ mit festem Tag.
 * Nur erfundene Namen; räumt auf. Überspringt sich ohne Mock-Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import {
  createPerson,
  favoriteBirthdays,
  favoritePersonIds,
  isFavorite,
  mergePersons,
  scopeForEmail,
  searchPersons,
  ServiceError,
  setFavorite,
} from "@/lib/services";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Favoriten-Tests übersprungen: ${skipReason}\n`);

const FAMILY_A = "mock-family-a"; // Bearbeiter: bearbeiten, Betrachter: lesen
const FAMILY_B = "mock-family-b"; // Bearbeiter: lesen
const FAMILY_C = "mock-family-c"; // Bearbeiter und Betrachter: unsichtbar

async function scope(email: string): Promise<Scope> {
  const s = await scopeForEmail(email);
  if (!s) throw new Error(`Kein Scope für ${email}`);
  return s;
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return e instanceof ServiceError ? e.code : String(e);
  }
};

describe.skipIf(Boolean(skipReason))("Favoriten (Testdatenbank)", () => {
  const persons: string[] = [];
  const familyName = `Sternhagen${Date.now().toString(36)}`;
  let admin: Scope;
  let editor: Scope;
  let viewer: Scope;
  let nofamily: Scope;

  beforeAll(async () => {
    admin = await scope("admin@example.test");
    editor = await scope("editor@example.test");
    viewer = await scope("viewer@example.test");
    nofamily = await scope("nofamily@example.test");
  });

  afterAll(async () => {
    if (skipReason) return;
    // Favoriten fallen mit den Personen weg (Cascade).
    await prisma.person.deleteMany({ where: { id: { in: persons } } });
  });

  async function person(familyIds: string[], data: Record<string, unknown> = {}): Promise<string> {
    const p = await createPerson(admin, { givenName: "Hanna", gender: "FEMALE", familyName, familyIds, ...data });
    persons.push(p.id);
    return p.id;
  }

  it("markieren, doppelt markieren, entfernen — nur für sich selbst", async () => {
    const a = await person([FAMILY_A]);
    expect(await setFavorite(editor, a, true)).toEqual({ personId: a, favorite: true });
    expect(await setFavorite(editor, a, true)).toEqual({ personId: a, favorite: true });
    expect(await prisma.personFavorite.count({ where: { personId: a } })).toBe(1);
    expect((await favoritePersonIds(editor)).has(a)).toBe(true);
    expect(await isFavorite(editor, a)).toBe(true);
    // Ein anderer Benutzer sieht die Person, aber nicht den Favoriten des Bearbeiters.
    expect((await favoritePersonIds(viewer)).has(a)).toBe(false);
    expect(await isFavorite(viewer, a)).toBe(false);
    expect(await setFavorite(editor, a, false)).toEqual({ personId: a, favorite: false });
    expect(await setFavorite(editor, a, false)).toEqual({ personId: a, favorite: false });
    expect(await isFavorite(editor, a)).toBe(false);
  });

  it("nur sichtbare Personen: fremde Familie, ohne Familie und Unbekanntes → NOT_FOUND", async () => {
    const c = await person([FAMILY_C]);
    const none = await person([]);
    expect(await code(setFavorite(viewer, c, true))).toBe("NOT_FOUND");
    expect(await code(setFavorite(editor, c, true))).toBe("NOT_FOUND");
    expect(await code(setFavorite(editor, none, true))).toBe("NOT_FOUND");
    expect(await code(setFavorite(nofamily, c, true))).toBe("NOT_FOUND");
    expect(await code(setFavorite(viewer, "gibt-es-nicht", true))).toBe("NOT_FOUND");
    expect(await code(setFavorite(viewer, "", true))).toBe("VALIDATION");
    expect(await code(setFavorite(viewer, 42 as unknown as string, true))).toBe("VALIDATION");
    // Lesen genügt: der Bearbeiter darf Familie B nur lesen, markieren geht trotzdem.
    const b = await person([FAMILY_B]);
    expect(await code(setFavorite(editor, b, true))).toBe("ok");
    // Der Administrator sieht alles, auch Personen ohne Familie.
    expect(await code(setFavorite(admin, none, true))).toBe("ok");
    expect(await prisma.personFavorite.count({ where: { personId: c } })).toBe(0);
  });

  it("Sicht verloren: nichts mehr preisgeben, Zeile bleibt; Sicht zurück → Stern wieder da", async () => {
    const p = await person([FAMILY_A], { birthDate: "1990-11-28" });
    await setFavorite(viewer, p, true);
    const listed = await searchPersons(viewer, { q: familyName, onlyFavorites: true });
    expect(listed.items.map((x) => x.id)).toContain(p);

    // Person wandert in eine Familie, die der Betrachter nicht sieht.
    await prisma.personFamily.deleteMany({ where: { personId: p } });
    await prisma.personFamily.create({ data: { personId: p, familyId: FAMILY_C } });

    expect((await favoritePersonIds(viewer)).has(p)).toBe(false);
    expect(await isFavorite(viewer, p)).toBe(false);
    expect((await searchPersons(viewer, { onlyFavorites: true })).items.map((x) => x.id)).not.toContain(p);
    const bd = await favoriteBirthdays(viewer, { now: new Date("2026-11-27T10:00:00Z") });
    expect(bd.birthdays.flatMap((a) => a.persons.map((x) => x.id))).not.toContain(p);
    expect(await prisma.personFavorite.count({ where: { userId: viewer.userId, personId: p } })).toBe(1);
    // Entfernen geht auch ohne Sicht und verrät nichts.
    expect(await code(setFavorite(viewer, p, false))).toBe("ok");
    await setFavorite(admin, p, true);

    await prisma.personFamily.deleteMany({ where: { personId: p } });
    await prisma.personFamily.create({ data: { personId: p, familyId: FAMILY_A } });
    expect(await prisma.personFavorite.count({ where: { userId: viewer.userId, personId: p } })).toBe(0);
  });

  it("Filter „Nur Favoriten“: nur die eigenen, mit weiteren Filtern kombinierbar", async () => {
    // Eigener Nachname — Favoriten der übrigen Tests zählen hier nicht mit.
    const q = `Filterhof${Date.now().toString(36)}`;
    const [p1, p2, p3] = [
      await person([FAMILY_A], { familyName: q }),
      await person([FAMILY_A], { familyName: q }),
      await person([FAMILY_B], { familyName: q }),
    ];
    await setFavorite(editor, p1, true);
    await setFavorite(editor, p3, true);
    await setFavorite(viewer, p2, true);
    const mine = await searchPersons(editor, { q, onlyFavorites: true });
    expect(mine.items.map((x) => x.id).sort()).toEqual([p1, p3].sort());
    expect(mine.total).toBe(2);
    expect((await searchPersons(editor, { q })).total).toBe(3);
    const inA = await searchPersons(editor, { q, onlyFavorites: true, familyId: FAMILY_A });
    expect(inA.items.map((x) => x.id)).toEqual([p1]);
    const viewers = await searchPersons(viewer, { q, onlyFavorites: true });
    expect(viewers.items.map((x) => x.id)).toEqual([p2]);
  });

  it("Zusammenführen: Favoriten wandern auf die bleibende Person, ohne Duplikat", async () => {
    const keep = await person([FAMILY_A], { givenName: "Greta", birthDate: "1950-02-03" });
    const merge = await person([FAMILY_A], { givenName: "Greta", birthDate: "1950-02-03" });
    await setFavorite(editor, merge, true); // nur die aufgehende
    await setFavorite(viewer, keep, true); // beide
    await setFavorite(viewer, merge, true);
    const viewerBefore = await prisma.personFavorite.findUnique({
      where: { userId_personId: { userId: viewer.userId, personId: keep } },
    });

    await mergePersons(admin, { keepId: keep, mergeId: merge });

    expect(await prisma.personFavorite.count({ where: { personId: merge } })).toBe(0);
    const rows = await prisma.personFavorite.findMany({ where: { personId: keep }, orderBy: { userId: "asc" } });
    expect(rows.map((r) => r.userId).sort()).toEqual([editor.userId, viewer.userId].sort());
    // Die schon vorhandene Markierung an der bleibenden Person bleibt unverändert.
    expect(rows.find((r) => r.userId === viewer.userId)!.createdAt).toEqual(viewerBefore!.createdAt);
    expect(await isFavorite(editor, keep)).toBe(true);
  });

  it("Geburtstage deiner Favoriten: lebende, tagesgenaue, nach Datum, ab dem gewählten Tag", async () => {
    const now = new Date("2026-11-27T10:00:00Z");
    const ids = {
      today: await person([FAMILY_A], { givenName: "Ida", birthDate: "1990-11-27" }),
      soon: await person([FAMILY_A], { givenName: "Jola", birthDate: "1985-12-05" }),
      dead: await person([FAMILY_A], { givenName: "Kuno", birthDate: "1950-11-28", deathDate: "2010-01-01" }),
      month: await person([FAMILY_A], { givenName: "Lene", birthDate: "1990-11" }),
      leap: await person([FAMILY_A], { givenName: "Mats", birthDate: "2000-02-29" }),
      notFav: await person([FAMILY_A], { givenName: "Nele", birthDate: "1990-11-29" }),
    };
    for (const id of [ids.today, ids.soon, ids.dead, ids.month, ids.leap]) await setFavorite(scopeForBirthdays(), id, true);

    const bd = await favoriteBirthdays(scopeForBirthdays(), { now });
    expect(bd.isRealToday).toBe(true);
    const order = bd.birthdays.map((a) => a.persons[0].id);
    expect(order).toEqual([ids.today, ids.soon, ids.leap]);
    expect(bd.birthdays[0].daysAway).toBe(0);
    expect(bd.birthdays[0].years).toBe(36);
    // 29. Februar 2000 → 2027 kein Schaltjahr → am 28. Februar.
    expect(bd.birthdays[2].on).toEqual({ year: 2027, month: 2, day: 28 });

    // Anderer Tag: ab dem 1. Dezember steht „heute“ (27.11.) am Ende des Jahres.
    const later = await favoriteBirthdays(scopeForBirthdays(), { now, day: { year: 2026, month: 12, day: 1 } });
    expect(later.isRealToday).toBe(false);
    expect(later.birthdays.map((a) => a.persons[0].id)).toEqual([ids.soon, ids.leap, ids.today]);
    expect((await favoriteBirthdays(scopeForBirthdays(), { now, limit: 1 })).birthdays).toHaveLength(1);
  });

  it("ohne Favoriten bzw. ohne Familie: leer", async () => {
    const bd = await favoriteBirthdays(nofamily, { now: new Date("2026-11-27T10:00:00Z") });
    expect(bd.favoriteCount).toBe(0);
    expect(bd.birthdays).toEqual([]);
    expect((await favoritePersonIds(nofamily)).size).toBe(0);
  });

  // Ein eigener Benutzer für die Geburtstagsliste, damit Favoriten aus anderen
  // Tests (und aus E2E-Läufen gegen dieselbe Datenbank) nicht mitzählen.
  let birthdayScope: Scope | null = null;
  const scopeForBirthdays = () => birthdayScope!;
  beforeAll(async () => {
    if (skipReason) return;
    const email = `favoriten-${Date.now().toString(36)}@example.test`;
    const user = await prisma.user.create({ data: { email, role: "VIEWER", status: "ACTIVE" } });
    await prisma.userFamily.create({ data: { userId: user.id, familyId: FAMILY_A, role: "VIEWER" } });
    birthdayScope = await scope(email);
  });
  afterAll(async () => {
    if (skipReason || !birthdayScope) return;
    await prisma.user.delete({ where: { id: birthdayScope.userId } });
  });
});
