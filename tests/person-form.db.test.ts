/**
 * Zwei Bearbeiter an derselben Person: Das Formular sendet nur Geändertes
 * samt Stand-Kennung (lib/person-form.ts, lib/services/person-form.ts),
 * `updatePerson` erkennt daran Konflikte. Gegen die Mock-Datenbank, mit
 * eigenen Personen.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; role: string } } }));
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }));

import { PATCH } from "@/app/api/persons/[id]/route";
import {
  changedPersonFields,
  personPayload,
  type PersonFormState,
  type PersonFormValues,
} from "@/lib/person-form";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { createPerson, scopeForEmail, ServiceError, updatePerson } from "@/lib/services";
import { personFormState } from "@/lib/services/person-form";
import { mockDbSkipReason } from "./db-ready";
import { mockData } from "./helpers";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests zum Personenformular übersprungen: ${skipReason}\n`);

const created: string[] = [];
afterAll(async () => {
  if (skipReason) return;
  const where = { entityType: "Person", entityId: { in: created } };
  const sets = await prisma.auditLog.findMany({ where: { ...where, changeSetId: { not: null } }, select: { changeSetId: true } });
  await prisma.auditLog.deleteMany({ where });
  await prisma.changeSet.deleteMany({ where: { id: { in: sets.map((s) => s.changeSetId!) }, entries: { none: {} } } });
  await prisma.person.deleteMany({ where: { id: { in: created } } });
});

describe.skipIf(Boolean(skipReason))("Personenformular: gleichzeitige Änderungen", () => {
  let editor: Scope;
  beforeEach(async () => {
    editor = (await scopeForEmail("editor@example.test"))!;
  });

  const row = (id: string) => prisma.person.findUniqueOrThrow({ where: { id } });
  /** Person anlegen und das Formular „öffnen“. */
  async function open(data: Record<string, unknown> = {}) {
    const p = await createPerson(editor, { givenName: "Stand", familyName: "Vitest", ...data });
    created.push(p.id);
    return { id: p.id, form: personFormState(await row(p.id)) };
  }
  /** Speichern wie components/PersonForm.tsx. */
  const save = (id: string, form: PersonFormState, edits: Partial<PersonFormValues>) => {
    const values = { ...form.values, ...edits };
    return updatePerson(editor, id, personPayload(values, changedPersonFields(form.values, values)), { base: form.base });
  };
  async function conflictOf(promise: Promise<unknown>) {
    const err = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ServiceError);
    expect((err as ServiceError).code).toBe("CONFLICT");
    return (err as ServiceError).details as {
      conflicts: { field: string; label: string; current: string | null; fixed?: boolean }[];
      current: PersonFormState;
    };
  }

  it("eine Notiz speichern löscht den inzwischen ergänzten Geburtsort nicht", async () => {
    const { id, form } = await open();
    await updatePerson(editor, id, { birthPlace: "Musterdorf" });
    const saved = await save(id, form, { notes: "Notiz" });
    expect(saved).toMatchObject({ birthPlace: "Musterdorf", notes: "Notiz" });
  });

  it("auch wer alle Felder mit altem Stand schickt, löscht den Ort nicht: Konflikt", async () => {
    const { id, form } = await open();
    await updatePerson(editor, id, { birthPlace: "Musterdorf" });
    const d = await conflictOf(
      updatePerson(editor, id, personPayload({ ...form.values, notes: "Notiz" }), { base: form.base }),
    );
    expect(d.conflicts).toEqual([{ field: "birthPlace", label: "Geburtsort", current: "Musterdorf" }]);
    expect(await row(id)).toMatchObject({ birthPlace: "Musterdorf", notes: null });
  });

  it("dasselbe Feld: Konflikt mit heutigem Wert, nichts gespeichert; mit dem neuen Stand geht es", async () => {
    const { id, form } = await open({ birthPlace: "Altdorf" });
    await updatePerson(editor, id, { birthPlace: "Musterdorf" });
    const audits = () => prisma.auditLog.count({ where: { entityType: "Person", entityId: id } });
    const before = await audits();
    const d = await conflictOf(save(id, form, { birthPlace: "Beispielstadt", notes: "Notiz" }));
    expect(d.conflicts).toEqual([{ field: "birthPlace", label: "Geburtsort", current: "Musterdorf" }]);
    expect(d.current.values.birthPlace).toBe("Musterdorf");
    expect(await row(id)).toMatchObject({ birthPlace: "Musterdorf", notes: null });
    expect(await audits()).toBe(before);

    expect(await save(id, d.current, { birthPlace: "Beispielstadt", notes: "Notiz" })).toMatchObject({
      birthPlace: "Beispielstadt",
      notes: "Notiz",
    });
  });

  it("beide tragen dasselbe ein: kein Konflikt", async () => {
    const { id, form } = await open();
    await updatePerson(editor, id, { birthPlace: "Musterdorf", birthDate: "um 1850" });
    expect(await save(id, form, { birthPlace: "Musterdorf", birthDate: "ca. 1850" })).toMatchObject({ birthPlace: "Musterdorf" });
  });

  it("ein Datum ist ein Feld: geänderte Genauigkeit oder neuer Wortlaut ergibt einen Konflikt", async () => {
    const a = await open({ birthDate: "1850" });
    await updatePerson(editor, a.id, { birthDate: "um 1850" });
    expect((await conflictOf(save(a.id, a.form, { birthDate: "12.03.1850" }))).conflicts).toEqual([
      { field: "birthDate", label: "Geburtsdatum", current: "um 1850" },
    ]);
    expect(await row(a.id)).toMatchObject({ birthDatePrecision: "YEAR", birthDateQualifier: "ABOUT" });

    const b = await open({ birthDate: "1850" });
    await updatePerson(editor, b.id, { birthDatePhrase: "Weihnachten 1850" });
    expect((await conflictOf(save(b.id, b.form, { birthDate: "1851" }))).conflicts[0].current).toBe("1850 („Weihnachten 1850“)");
    // Anderes Feld geändert: Datum und Wortlaut bleiben zusammen erhalten.
    await save(b.id, b.form, { notes: "x" });
    expect(await row(b.id)).toMatchObject({ birthDatePhrase: "Weihnachten 1850", birthDatePrecision: "YEAR" });
  });

  it("Datumsregel gegen ein inzwischen ergänztes Datum: Fehler nennt den heutigen Stand", async () => {
    const { id, form } = await open();
    await updatePerson(editor, id, { birthDate: "1850" });
    const err = (await save(id, form, { deathDate: "1840" }).catch((e: unknown) => e)) as ServiceError;
    expect(err.code).toBe("VALIDATION");
    expect((err.details?.current as PersonFormState).values.birthDate).toBe("1850");
    expect((await row(id)).deathDate).toBeNull();
  });

  it("„verstorben“ abgewählt, inzwischen steht ein Sterbedatum da: Konflikt statt stillem Verlust", async () => {
    const { id, form } = await open({ deceased: true });
    await updatePerson(editor, id, { deathDate: "1900" });
    expect((await conflictOf(save(id, form, { deceased: false }))).conflicts).toEqual([
      { field: "deceased", label: "Verstorben", current: "verstorben", fixed: true },
    ]);
    // Ohne neue Sterbeangabe wirkt das Häkchen wie bisher.
    const b = await open({ deceased: true });
    expect((await save(b.id, b.form, { deceased: false })).deceased).toBe(false);
  });

  it("zwei gleichzeitige Speicherungen desselben Felds: genau eine gewinnt, die andere meldet den Konflikt", async () => {
    const { id, form } = await open();
    const results = await Promise.allSettled([
      save(id, form, { birthPlace: "Ort 1" }),
      save(id, form, { birthPlace: "Ort 2" }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const winner = results[0].status === "fulfilled" ? "Ort 1" : "Ort 2";
    expect((await row(id)).birthPlace).toBe(winner);
  });

  it("ohne Stand-Kennung (KI-Zugang) bleibt es beim einfachen Teil-Update", async () => {
    const { id } = await open({ birthPlace: "Altdorf" });
    await updatePerson(editor, id, { birthPlace: "Musterdorf" });
    expect(await updatePerson(editor, id, { birthPlace: "Beispielstadt" })).toMatchObject({ birthPlace: "Beispielstadt" });
  });

  it("API: 409 mit Feldern und heutigem Stand; ungültige Kennung 400; ohne Kennung 200", async () => {
    const user = mockData().users.find((u) => u.email === "editor@example.test")!;
    session.current = { user: { id: user.id, role: user.role } };
    const { id, form } = await open();
    await updatePerson(editor, id, { birthPlace: "Musterdorf" });
    const patch = (data: unknown) => {
      const body = JSON.stringify(data);
      return PATCH(
        new Request(`http://localhost:3999/api/persons/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) },
          body,
        }),
        { params: Promise.resolve({ id }) },
      );
    };
    const res = await patch({ birthPlace: "Beispielstadt", base: form.base });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: "Inzwischen von jemand anderem geändert: Geburtsort. Gespeichert wurde nichts.",
      issues: [{ path: ["birthPlace"] }],
      conflicts: [{ field: "birthPlace", current: "Musterdorf" }],
      current: { values: { birthPlace: "Musterdorf" } },
    });
    expect((await patch({ birthPlace: "Beispielstadt", base: "alt" })).status).toBe(400);
    expect((await patch({ birthPlace: "Beispielstadt" })).status).toBe(200);
  });
});
