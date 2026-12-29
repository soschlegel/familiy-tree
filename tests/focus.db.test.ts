/**
 * Fokus-Ausschnitt gegen die Mock-Datenbank: Sichtbarkeit und Rückfall auf
 * die Startperson. Lesend bis auf drei Ereignisse, die ein Test anlegt und
 * wieder entfernt. Überspringt sich, wenn die Mock-Datenbank
 * fehlt (siehe services.db.test.ts).
 */
import { afterAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import { mockDbSkipReason } from "./db-ready";
import type { Scope } from "@/lib/scope";
import { loadFocusTree, loadTree, scopeForEmail } from "@/lib/services";
import { mockData } from "./helpers";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Fokus-Tests übersprungen: ${skipReason}\n`);

const L = mockData().landmarks;

async function scope(email: string): Promise<Scope> {
  const s = await scopeForEmail(email);
  if (!s) throw new Error(`Kein Scope für ${email}`);
  return s;
}

describe.skipIf(Boolean(skipReason))("loadFocusTree (Mock-Datenbank)", () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("liefert nur den Ausschnitt, nicht den ganzen Graphen", async () => {
    const admin = await scope("admin@example.test");
    const full = await loadTree(admin);
    const { tree, notFound, counts } = await loadFocusTree(admin, { focusId: L.divorced.person });
    expect(notFound).toBe(false);
    expect(tree?.focusId).toBe(L.divorced.person);
    expect(tree!.persons.length).toBeLessThan(full.persons.length / 3);
    expect(counts.visible + counts.hidden).toBe(full.persons.length);
    expect(counts.relationships).toBe(full.relationships.length);
  });

  it("maskiert fremde Personen im Ausschnitt wie im Gesamtbaum", async () => {
    const viewer = await scope("viewer@example.test");
    const { tree } = await loadFocusTree(viewer, { focusId: L.crossMarriedIntoA });
    const inLaw = tree!.persons.find((p) => p.id === L.inLawOnlyB);
    expect(inLaw?.restricted).toBe(true);
    expect(inLaw?.givenName).toBe("Nicht freigegeben");
    expect(inLaw?.birthDate).toBeNull();
    for (const p of tree!.persons) {
      if (p.restricted) expect(p.familyIds ?? []).toEqual([]);
    }
  });

  it("gibt Taufe und Beerdigung mit, wo das eigene Datum fehlt — nur für sichtbare Personen", async () => {
    const admin = await scope("admin@example.test");
    const id = mockData().persons.find((p) => !p.birthDate && !p.deathDate)!.id;
    const dates = [["BAPTISM", 1802], ["CHRISTENING", 1801], ["BURIAL", 1860]] as const;
    const created = await Promise.all(dates.map(([type, year]) => prisma.event.create({ data: { personId: id, type, date: new Date(Date.UTC(year, 0, 1)) } })));
    try {
      const find = async (s: Scope) => (await loadTree(s)).persons.find((p) => p.id === id)!;
      // Die früheste Angabe zählt; das Geburtsdatum selbst bleibt leer.
      expect(await find(admin)).toMatchObject({ birthDate: null, birthHint: "1801-01-01T00:00:00.000Z", deathHint: "1860-01-01T00:00:00.000Z" });
      const hidden = await find(await scope("nofamily@example.test"));
      expect(hidden.restricted).toBe(true);
      expect(hidden).not.toHaveProperty("birthHint");
      expect(hidden).not.toHaveProperty("deathHint");
    } finally {
      await prisma.event.deleteMany({ where: { id: { in: created.map((e) => e.id) } } });
    }
    // Wer sein Datum hat, bekommt keinen Anhaltspunkt dazu.
    for (const p of (await loadTree(admin)).persons) if (p.birthDate) expect(p.birthHint, p.id).toBeUndefined();
  });

  it("lässt gesperrte und unbekannte Personen nicht in den Fokus", async () => {
    const viewer = await scope("viewer@example.test");
    for (const id of [L.inLawOnlyB, L.biologicalMotherNoFamily, "gibt-es-nicht"]) {
      const result = await loadFocusTree(viewer, { focusId: id });
      expect(result.notFound, id).toBe(true);
      expect(result.tree).toBeNull();
    }
    // Mit Rückfall (gemerkte Person) gibt es stattdessen die Startperson.
    const fallback = await loadFocusTree(viewer, { focusId: L.inLawOnlyB, fallback: true });
    expect(fallback.notFound).toBe(false);
    expect(fallback.tree).not.toBeNull();
    const start = fallback.tree!.persons.find((p) => p.id === fallback.tree!.focusId);
    expect(start?.restricted).toBe(false);
  });

  it("liefert ohne Familienzugriff keinen Ausschnitt", async () => {
    const none = await scope("nofamily@example.test");
    const result = await loadFocusTree(none);
    expect(result.tree).toBeNull();
    expect(result.counts.visible).toBe(0);
  });
});
