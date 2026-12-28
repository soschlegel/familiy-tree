/**
 * Zwei Bearbeiter an demselben Ereignis, derselben Beziehung, derselben
 * Quelle, demselben weiteren Namen oder demselben Beleg: Das Formular sendet
 * nur Geändertes samt Stand-Kennung (lib/form-state.ts,
 * lib/services/form-base.ts), die Dienste erkennen daran Konflikte. Gegen die
 * Mock-Datenbank, mit eigenen Datensätzen. (Personen: person-form.db.test.ts.)
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; role: string } } }));
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }));

import { PATCH as patchCitation } from "@/app/api/citations/[id]/route";
import { PATCH as patchEvent } from "@/app/api/events/[id]/route";
import { PATCH as patchName } from "@/app/api/names/[id]/route";
import { PATCH as patchRelationship } from "@/app/api/relationships/[id]/route";
import { PATCH as patchSource } from "@/app/api/sources/[id]/route";
import { CITATION_FORM } from "@/lib/citation-form";
import { EVENT_FORM } from "@/lib/event-form";
import type { FormRules, FormState } from "@/lib/form-state";
import { NAME_FORM } from "@/lib/name-form";
import { prisma } from "@/lib/prisma";
import { RELATIONSHIP_FORM } from "@/lib/relationship-form";
import type { Scope } from "@/lib/scope";
import {
  citationFormState, createCitation, createEvent, createPerson, createPersonName, createRelationship, createSource,
  deleteCitation, deleteEvent, deletePersonName, deleteRelationship, deleteSource, eventFormState, getEvent, getPersonDetail,
  getSourceForm, nameFormState, relationshipFormState, scopeForEmail, ServiceError, updateCitation, updateEvent,
  updatePersonName, updateRelationship, updateSource,
} from "@/lib/services";
import { SOURCE_FORM } from "@/lib/source-form";
import { mockDbSkipReason } from "./db-ready";
import { mockData } from "./helpers";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests zu Bearbeitungsformularen übersprungen: ${skipReason}\n`);

type Values = Record<string, unknown>;
type State = FormState<Values>;
type Update = (scope: Scope, id: string, patch: unknown, options?: { base?: unknown }) => Promise<unknown>;

/** Eine Formularart: anlegen, Formular öffnen, ändern, löschen. */
type Kind = {
  name: string;
  entity: string;
  rules: FormRules<Values, string>;
  create: (data?: Values) => Promise<string>;
  open: (id: string) => Promise<State>;
  update: Update;
  remove: (scope: Scope, id: string) => Promise<unknown>;
  route: (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  /** Textfeld, das beide ändern, und ein zweites Feld (`other` = neuer Wert in der API, `otherShown` im Formular). */
  field: string;
  label: string;
  second: string;
  other: unknown;
  otherShown: unknown;
  mineSecond: unknown;
};

const persons: string[] = [];
const sources: string[] = [];
const entries: string[] = [];
let editor: Scope;
let person: string;

async function newPerson() {
  const p = await createPerson(editor, { givenName: "Eintrag", familyName: "Vitest" });
  persons.push(p.id);
  return p.id;
}
const kind = <V extends object, F extends string>(
  k: Omit<Kind, "rules" | "open"> & { rules: FormRules<V, F>; open: (id: string) => Promise<FormState<V, F>> },
): Kind => k as unknown as Kind;

const KINDS: Kind[] = [
  kind({
    name: "Ereignis", entity: "Event", rules: EVENT_FORM, update: updateEvent, remove: deleteEvent, route: patchEvent,
    create: async (d = {}) => (await createEvent(editor, { personId: person, type: "OCCUPATION", ...d })).id,
    open: async (id) => eventFormState((await getEvent(editor, id))!),
    field: "place", label: "Ort", second: "value", other: "Müller", otherShown: "Müller", mineSecond: "Schmied",
  }),
  kind({
    name: "Beziehung", entity: "Relationship", rules: RELATIONSHIP_FORM, update: updateRelationship, remove: deleteRelationship,
    route: patchRelationship,
    create: async (d = {}) =>
      (await createRelationship(editor, { type: "PARTNER_OF", subtype: "DIVORCED", fromPersonId: await newPerson(), toPersonId: await newPerson(), ...d })).id,
    open: async (id) => {
      const r = await prisma.relationship.findUniqueOrThrow({ where: { id } });
      const detail = await getPersonDetail(editor, r.fromPersonId);
      return relationshipFormState(detail!.relations.find((x) => x.relationshipId === id)!);
    },
    field: "startPlace", label: "Hochzeitsort", second: "endPlace", other: "Neudorf", otherShown: "Neudorf", mineSecond: "Altdorf",
  }),
  kind({
    name: "Quelle", entity: "Source", rules: SOURCE_FORM, update: updateSource, remove: deleteSource, route: patchSource,
    create: async (d = {}) => {
      const s = await createSource(editor, { title: "Vitest-Quelle", kind: "CHURCH_BOOK", ...d });
      sources.push(s.id);
      return s.id;
    },
    open: async (id) => (await getSourceForm(editor, id))!.state,
    field: "repository", label: "Archiv / Aufbewahrungsort", second: "callNumber", other: "KB 1", otherShown: "KB 1", mineSecond: "KB 2",
  }),
  kind({
    name: "Weiterer Name", entity: "PersonName", rules: NAME_FORM, update: updatePersonName, remove: deletePersonName, route: patchName,
    create: async (d = {}) => (await createPersonName(editor, { personId: person, type: "VARIANT", givenName: "Anna", ...d })).id,
    open: async (id) => nameFormState((await getPersonDetail(editor, person))!.names.find((n) => n.id === id)!),
    field: "familyName", label: "Nachname", second: "nickname", other: "Anni", otherShown: "Anni", mineSecond: "Änne",
  }),
  kind({
    name: "Beleg", entity: "Citation", rules: CITATION_FORM, update: updateCitation, remove: deleteCitation, route: patchCitation,
    create: async (d = {}) => (await createCitation(editor, { sourceId: sources[0], personId: person, fact: "BIRTH", ...d })).id,
    open: async (id) => citationFormState((await getPersonDetail(editor, person))!.citations.find((c) => c.id === id)!),
    field: "detail", label: "Fundstelle", second: "confidence", other: "HIGH", otherShown: "HIGH", mineSecond: "LOW",
  }),
];

/** Speichern wie components/useEditForm.ts. */
function save(k: Kind, id: string, form: State, edits: Values) {
  const values = { ...form.values, ...edits };
  return k.update(editor, id, k.rules.payload(values, k.rules.changed(form.values, values)), { base: form.base });
}
async function errorOf(promise: Promise<unknown>) {
  const err = await promise.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(ServiceError);
  return err as ServiceError & { details: { conflicts: { field: string }[]; current: State } };
}

describe.skipIf(Boolean(skipReason))("Bearbeitungsformulare: gleichzeitige Änderungen", () => {
  beforeAll(async () => {
    editor = (await scopeForEmail("editor@example.test"))!;
    person = await newPerson();
    const s = await createSource(editor, { title: "Vitest-Belegquelle", kind: "CHURCH_BOOK" });
    sources.push(s.id);
  });
  afterAll(async () => {
    await prisma.source.deleteMany({ where: { id: { in: sources } } });
    await prisma.person.deleteMany({ where: { id: { in: persons } } });
    const where = { entityId: { in: [...persons, ...sources, ...entries] } };
    const sets = await prisma.auditLog.findMany({ where: { ...where, changeSetId: { not: null } }, select: { changeSetId: true } });
    await prisma.auditLog.deleteMany({ where });
    await prisma.changeSet.deleteMany({ where: { id: { in: sets.map((s) => s.changeSetId!) }, entries: { none: {} } } });
  });

  describe.each(KINDS)("$name", (k) => {
    async function open(data?: Values) {
      const id = await k.create(data);
      entries.push(id);
      return { id, form: await k.open(id) };
    }
    const now = async (id: string) => (await k.open(id)).values;
    const audits = (id: string) => prisma.auditLog.count({ where: { entityType: k.entity, entityId: id } });

    it("nur Geändertes wird geschrieben — inzwischen Ergänztes bleibt", async () => {
      const { id, form } = await open();
      await k.update(editor, id, { [k.second]: k.other });
      await save(k, id, form, { [k.field]: "Mein Text" });
      expect(await now(id)).toMatchObject({ [k.field]: "Mein Text", [k.second]: k.otherShown });
    });

    it("dasselbe Feld: Konflikt mit heutigem Stand, nichts gespeichert, kein Protokoll; danach geht es", async () => {
      const { id, form } = await open({ [k.field]: "Alt" });
      await k.update(editor, id, { [k.field]: "Von anderen" });
      const before = await audits(id);
      const err = await errorOf(save(k, id, form, { [k.field]: "Mein Text", [k.second]: k.mineSecond }));
      expect(err.code).toBe("CONFLICT");
      expect(err.details.conflicts).toEqual([{ field: k.field, label: k.label, current: "Von anderen" }]);
      expect(err.details.current.values[k.field]).toBe("Von anderen");
      expect(await now(id)).toEqual({ ...form.values, [k.field]: "Von anderen" });
      expect(await audits(id)).toBe(before);

      await save(k, id, err.details.current, { [k.field]: "Mein Text" });
      expect((await now(id))[k.field]).toBe("Mein Text");
    });

    it("beide tragen dasselbe ein: kein Konflikt; ohne Kennung (KI-Zugang) gilt die letzte Änderung", async () => {
      const { id, form } = await open({ [k.field]: "Alt" });
      await k.update(editor, id, { [k.field]: "Gleich" });
      await save(k, id, form, { [k.field]: "Gleich " });
      await k.update(editor, id, { [k.field]: "Ohne Kennung" });
      expect((await now(id))[k.field]).toBe("Ohne Kennung");
    });

    it("gleichzeitig: genau eine Speicherung gewinnt, die andere meldet den Konflikt", async () => {
      const { id, form } = await open();
      const results = await Promise.allSettled(["Text 1", "Text 2"].map((t) => save(k, id, form, { [k.field]: t })));
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect((await now(id))[k.field]).toBe(results[0].status === "fulfilled" ? "Text 1" : "Text 2");
    });

    it("API: 409 mit Feldern, ungültige Kennung 400, ohne Kennung 200, inzwischen gelöscht 404 ohne Neuanlage", async () => {
      const user = mockData().users.find((u) => u.email === "editor@example.test")!;
      session.current = { user: { id: user.id, role: user.role } };
      const { id, form } = await open({ [k.field]: "Alt" });
      await k.update(editor, id, { [k.field]: "Von anderen" });
      const patch = (data: unknown) => {
        const body = JSON.stringify(data);
        const headers = { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) };
        return k.route(new Request("http://localhost:3999/api/x", { method: "PATCH", headers, body }), {
          params: Promise.resolve({ id }),
        });
      };
      const res = await patch({ [k.field]: "Mein Text", base: form.base });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ issues: [{ path: [k.field] }], conflicts: [{ field: k.field }] });
      expect((await patch({ [k.field]: "x", base: "alt" })).status).toBe(400);
      expect((await patch({ [k.field]: "x" })).status).toBe(200);
      await k.remove(editor, id);
      expect((await patch({ [k.field]: "Mein Text", base: form.base })).status).toBe(404);
      expect((await errorOf(save(k, id, form, { [k.field]: "Mein Text" }))).code).toBe("NOT_FOUND");
    });
  });

  it("ein Datum ist ein Feld, auch mit Wortlaut (Ereignis, Beziehung, Quelle)", async () => {
    for (const [k, field] of [[KINDS[0], "date"], [KINDS[1], "startDate"], [KINDS[2], "date"]] as const) {
      const id = await k.create({ [field]: "1850" });
      entries.push(id);
      const form = await k.open(id);
      await k.update(editor, id, { [`${field}Phrase`]: "Ostern 1850" });
      const err = await errorOf(save(k, id, form, { [field]: "1851" }));
      expect(err.details.conflicts).toMatchObject([{ field, current: "1850 („Ostern 1850“)" }]);
      await save(k, id, form, { [k.field]: "Ort" });
      expect((await k.open(id)).values).toMatchObject({ [field]: "1850", [`${field}Phrase`]: "Ostern 1850" });
    }
  });

  it("Beziehung: Ende vor inzwischen geändertem Beginn nennt den heutigen Stand", async () => {
    const k = KINDS[1];
    const id = await k.create();
    entries.push(id);
    const form = await k.open(id);
    await k.update(editor, id, { startDate: "1880" });
    const err = await errorOf(save(k, id, form, { endDate: "1870" }));
    expect(err.code).toBe("VALIDATION");
    expect(err.details.current.values.startDate).toBe("1880");
    // Ohne Kennung wie bisher, ohne Stand.
    expect((await errorOf(k.update(editor, id, { endDate: "1870" }))).details).toBeUndefined();
  });

  it("Beziehung: ein nie gezeigtes Enddatum bleibt; Wechsel zu „verheiratet“ leert das gezeigte", async () => {
    const k = KINDS[1];
    const married = await k.create({ subtype: "MARRIED", endDate: "1890" });
    const divorced = await k.create({ endDate: "1890" });
    entries.push(married, divorced);
    await save(k, married, await k.open(married), { startPlace: "Musterdorf" });
    expect((await k.open(married)).values).toMatchObject({ startPlace: "Musterdorf", endDate: "1890" });
    await save(k, divorced, await k.open(divorced), { subtype: "MARRIED" });
    expect((await k.open(divorced)).values).toMatchObject({ subtype: "MARRIED", endDate: "" });
  });

  it("Ereignis: ein GEDCOM-Kürzel als Bezeichnung bleibt gespeichert, solange es niemand ändert", async () => {
    const k = KINDS[0];
    const id = await k.create({ type: "CUSTOM", label: "MARR" });
    entries.push(id);
    const form = await k.open(id);
    expect(form.values.label).toBe("Heirat");
    await save(k, id, form, { place: "Musterdorf" });
    expect((await getEvent(editor, id))!.label).toBe("MARR");
  });

  it("Quelle: ein neuer Beleg, der die angezeigte Art verändert, ist kein Konflikt", async () => {
    const k = KINDS[2];
    const id = await k.create({ kind: "OTHER", title: "Sammlung" });
    const form = await k.open(id);
    await createCitation(editor, { sourceId: id, personId: person, fact: "OTHER", detail: "https://www.myheritage.de/research/record-1/x" });
    await save(k, id, form, { kind: "CENSUS" });
    expect((await prisma.source.findUniqueOrThrow({ where: { id } })).kind).toBe("CENSUS");
  });
});
