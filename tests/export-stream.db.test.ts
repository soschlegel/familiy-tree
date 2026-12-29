/**
 * Export in zwei Schritten (festlegen, dann in Teilen laden und schreiben):
 * Was zwischen beiden geändert wird, darf keine Datei mit Verweisen ins Leere
 * ergeben — und nie etwas nicht Freigegebenes. Dazu Zeiger in Rohdaten auf
 * nicht Exportiertes. Räumt auf; überspringt sich ohne Datenbank.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { exchangeSchema } from "@/lib/exchange";
import { RAW_FORMAT, RAW_TYPES } from "@/lib/gedcom-import/mapping";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { exchangeJson, planExport } from "@/lib/services/exchange-export";
import { prepareGedcomExport } from "@/lib/services/gedcom-export";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests „Export in Stücken“ übersprungen: ${skipReason}\n`);

const P = "strom-";
const joined = async (parts: AsyncIterable<string>) => {
  let text = "";
  for await (const part of parts) text += part;
  return text;
};
const json = async (parts: AsyncIterable<string>) => exchangeSchema.parse(JSON.parse(await joined(parts)));

describe.skipIf(Boolean(skipReason))("Export in Stücken (Testdatenbank)", () => {
  /** Darf nur die eigene Familie sehen: Eltern und Kind; „fremd“ gehört nicht dazu. */
  const viewer = { userId: "mock-user-viewer", isAdmin: false, families: new Map([[`${P}familie`, "VIEWER"]]) } as Scope;

  const clean = async () => {
    await prisma.person.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.source.deleteMany({ where: { id: { startsWith: P } } });
    await prisma.family.deleteMany({ where: { id: { startsWith: P } } });
  };
  const fill = async () => {
    await clean();
    await prisma.family.create({ data: { id: `${P}familie`, name: "Strom" } });
    await prisma.person.createMany({
      data: ["mutter", "vater", "kind", "fremd"].map((n) => ({ id: P + n, givenName: n, familyName: "Strom" })),
    });
    await prisma.personFamily.createMany({ data: ["mutter", "vater", "kind"].map((n) => ({ personId: P + n, familyId: `${P}familie` })) });
    await prisma.relationship.createMany({
      data: [
        { id: `${P}paar`, type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: `${P}vater`, toPersonId: `${P}mutter` },
        { id: `${P}abst`, type: "PARENT_OF", subtype: "BIOLOGICAL", fromPersonId: `${P}vater`, toPersonId: `${P}kind` },
      ],
    });
    await prisma.source.create({ data: { id: `${P}quelle`, title: "Musterbuch", repository: "Musterarchiv" } });
    await prisma.event.create({ data: { id: `${P}ereignis`, relationshipId: `${P}paar`, type: "ENGAGEMENT", notes: "Verlobung" } });
    await prisma.citation.create({ data: { id: `${P}beleg`, sourceId: `${P}quelle`, personId: `${P}kind`, fact: "BIRTH" } });
  };
  beforeAll(fill);
  afterAll(clean);

  it("gelöschte Person: fehlt samt allem, was auf sie verweist", async () => {
    await fill();
    const plan = await planExport(viewer);
    await prisma.person.delete({ where: { id: `${P}kind` } });
    const data = await json(exchangeJson(plan));
    expect(data.persons.map((p) => p.id).sort()).toEqual([`${P}mutter`, `${P}vater`]);
    expect(data.relationships.map((r) => r.id)).toEqual([`${P}paar`]);
    expect(data.citations).toEqual([]);
  });

  it("Beziehung zeigt inzwischen auf eine nicht freigegebene Person: fehlt samt ihren Ereignissen", async () => {
    await fill();
    const plan = await planExport(viewer);
    const gedcom = await prepareGedcomExport(viewer);
    await prisma.relationship.update({ where: { id: `${P}paar` }, data: { toPersonId: `${P}fremd` } });
    const text = await joined(exchangeJson(plan));
    expect(text).not.toContain(`${P}fremd`);
    const data = JSON.parse(text);
    expect(data.relationships.map((r: { id: string }) => r.id)).toEqual([`${P}abst`]);
    expect(data.events).toEqual([]);
    expect(await joined(gedcom.text())).not.toContain("fremd");
  });

  it("GEDCOM: gelöschte Person bricht den Export ab, statt Verweise ins Leere zu schreiben", async () => {
    await fill();
    const g = await prepareGedcomExport(viewer);
    await prisma.person.delete({ where: { id: `${P}kind` } });
    await expect(joined(g.text())).rejects.toThrow(/während des Exports gelöscht/);
  });

  it("GEDCOM: Zeiger in Rohdaten nur auf Exportiertes, andere entfallen", async () => {
    await fill();
    const raw = (id: string, xref: string, extensions: object[] = []) => ({
      id: `${P}roh-${id}`,
      personId: P + id,
      recordType: RAW_TYPES.person,
      xref,
      sizeBytes: 1,
      content: { format: RAW_FORMAT, record: { id: xref, names: [], events: [], notes: [], media: [], extensions } },
    });
    const pointer = (tag: string, to: string) => ({ path: [], node: { tag, pointer: to, children: [] } });
    await prisma.importRawRecord.createMany({
      data: [raw("kind", "X1", [pointer("_FREUND", "X2"), pointer("_GEHEIM", "X3")]), raw("vater", "X2"), raw("fremd", "X3")],
    });
    const g = await prepareGedcomExport(viewer);
    const records = (await joined(g.text())).split(/\r\n(?=0 )/);
    const father = /^0 (@[^@]+@) INDI/.exec(records.find((r) => r.includes("vater /Strom/"))!)![1];
    const child = records.find((r) => r.includes("kind /Strom/"))!;
    expect(child).toContain(`1 _FREUND ${father}`);
    expect(child).not.toContain("_GEHEIM");
    expect(g.stats).toMatchObject({ persons: 3, extensionsFromRaw: 2, droppedPointers: 1 });
    expect(records.some((r) => r.startsWith("0 @R1@ REPO"))).toBe(true);
  });
});
