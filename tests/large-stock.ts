/**
 * Erzeugter großer Bestand für Tests an der Parametergrenze von Postgres
 * (höchstens 32 767 Werte je Anweisung): eine eigene Familie mit `persons`
 * Personen und Zubehör, nur erfundene Namen, in Sammelanweisungen
 * geschrieben. `remove()` löscht alles wieder.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";

export type LargeStock = {
  familyId: string;
  /** Benutzer, der nur diese Familie lesen darf. */
  viewer: Scope;
  personIds: string[];
  /** Angelegte Zeilen je Art. */
  counts: Record<
    "persons" | "relationships" | "events" | "personNames" | "sources" | "citations" | "externalIds" | "rawRecords" | "media",
    number
  >;
  remove: () => Promise<void>;
};

/**
 * Je Aufruf ein eigenes `prefix` (Teil aller Kennungen). Namensvarianten,
 * Belege, Fremdkennungen und Rohdaten trägt nur jede `every`-te Person: An
 * die Grenze kommt es auf die Zahl der Träger an, und so bleibt der Test kurz.
 * `couples`: dazu Paare (Person 1 und 2, 3 und 4 …), deren Kinder beide Eltern
 * haben, samt Belegen und Ereignissen daran — für die Familien im GEDCOM-Export.
 */
export async function createLargeStock(prefix: string, persons: number, { eventsPerPerson = 3, every = 20, couples = false } = {}): Promise<LargeStock> {
  // Verschiedene Vor- und Nachnamen — lauter gleiche ergäben Millionen „Dubletten“.
  const word = (i: number) => {
    let s = "";
    for (let n = i + 400; n > 0; n = Math.floor(n / 20)) s += ["ba", "co", "du", "fe", "gi", "ka", "lo", "mu", "ne", "pi", "ra", "so", "tu", "ve", "wi", "za", "bro", "kle", "stu", "tri"][n % 20];
    return s[0].toUpperCase() + s.slice(1);
  };
  const id = (kind: string, i: number) => `${prefix}${kind}${String(i).padStart(6, "0")}`;
  const list = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
  const familyId = `${prefix}familie`;
  const mediaCount = Math.ceil(persons / 100);
  const sourceCount = Math.ceil(persons / 20);
  const events = persons * eventsPerPerson;
  const some = Math.ceil(persons / every);
  const pairs = couples ? Math.floor((persons - 1) / 2) : 0;
  /** Partner im Paar: 1↔2, 3↔4 … (Person 0 hat keinen). */
  const partnerOf = (i: number) => (i % 2 ? i + 1 : i - 1);

  const remove = async () => {
    const mine = { startsWith: prefix };
    // Belege, Ereignisse, Namen, Kennungen, Rohdaten und Herkunft hängen an Personen, Beziehungen bzw. Quellen (Kaskade).
    await prisma.person.deleteMany({ where: { id: mine } });
    await prisma.source.deleteMany({ where: { id: mine } });
    await prisma.mediaAsset.deleteMany({ where: { id: mine } });
    await prisma.family.deleteMany({ where: { id: mine } });
  };
  let coupleRelationships = 0;
  await remove(); // Reste eines abgebrochenen Laufs

  try {
    await prisma.family.create({ data: { id: familyId, name: `${prefix}Musterfamilie` } });
    await prisma.person.createMany({
      data: list(persons, (i) => ({
        id: id("p", i),
        givenName: word(i),
        familyName: `Muster${word(i % 1500).toLowerCase()}`,
        birthDate: new Date(Date.UTC(1700 + (i % 250), i % 12, 1)),
        birthPlace: `Musterdorf ${i % 300}`,
      })),
    });
    await prisma.personFamily.createMany({ data: list(persons, (i) => ({ personId: id("p", i), familyId })) });
    // Eine lange Abstammung (jede Person außer der ersten hat einen Elternteil).
    await prisma.relationship.createMany({
      data: list(persons - 1, (i) => ({
        id: id("r", i),
        type: "PARENT_OF" as const,
        subtype: "BIOLOGICAL" as const,
        fromPersonId: id("p", Math.floor(i / 2)),
        toPersonId: id("p", i + 1),
      })),
    });
    if (pairs) {
      const secondParents = list(persons - 1, (i) => ({ child: i + 1, parent: partnerOf(Math.floor(i / 2)) })).filter((x) => x.parent > 0 && x.parent < persons);
      await prisma.relationship.createMany({
        data: [
          ...list(pairs, (i) => ({
            id: id("q", i),
            type: "PARTNER_OF" as const,
            subtype: (["MARRIED", "UNMARRIED", "DIVORCED"] as const)[i % 3],
            fromPersonId: id("p", 2 * i + 1),
            toPersonId: id("p", 2 * i + 2),
            startDate: new Date(Date.UTC(1730 + (i % 250), i % 12, 1)),
            startPlace: `Musterdorf ${i % 300}`,
          })),
          ...secondParents.map((x) => ({
            id: id("z", x.child),
            type: "PARENT_OF" as const,
            subtype: x.child % 7 ? ("BIOLOGICAL" as const) : ("ADOPTIVE" as const),
            fromPersonId: id("p", x.parent),
            toPersonId: id("p", x.child),
          })),
        ],
      });
      coupleRelationships = pairs + secondParents.length;
      await prisma.event.createMany({ data: list(pairs, (i) => ({ id: id("f", i), relationshipId: id("q", i), type: "ENGAGEMENT" as const, date: new Date(Date.UTC(1729 + (i % 250), i % 12, 1)), place: `Musterdorf ${i % 300}`, notes: `Notiz ${i}` })) });
    }
    await prisma.event.createMany({
      data: list(events, (i) => ({ id: id("e", i), personId: id("p", i % persons), type: "OCCUPATION" as const, value: `Beruf ${i % 40}`, place: `Musterdorf ${i % 300}` })),
    });
    await prisma.personName.createMany({ data: list(some, (i) => ({ id: id("n", i), personId: id("p", i * every), type: "ALIAS" as const, givenName: `Alias${i}` })) });
    await prisma.source.createMany({ data: list(sourceCount, (i) => ({ id: id("s", i), title: `Musterbuch ${i}`, kind: "OTHER" as const })) });
    await prisma.citation.createMany({
      data: list(some, (i) => ({ id: id("c", i), sourceId: id("s", i % sourceCount), personId: id("p", i * every), fact: "BIRTH" as const, detail: `Seite ${i}` })),
    });
    if (pairs) {
      await prisma.citation.createMany({
        data: list(pairs, (i) => ({ id: id("d", i), sourceId: id("s", i % sourceCount), relationshipId: id("q", i), fact: "PARTNERSHIP" as const, detail: `Eintrag ${i}` })),
      });
    }
    await prisma.mediaAsset.createMany({
      data: list(mediaCount, (i) => ({ id: id("m", i), storageKey: `${prefix}${i}.webp`, mimeType: "image/webp", sizeBytes: 1 })),
    });
    await prisma.personMedia.createMany({ data: list(mediaCount, (i) => ({ personId: id("p", i), mediaId: id("m", i), isPrimary: true })) });
    await prisma.externalId.createMany({ data: list(some, (i) => ({ id: id("x", i), system: "UID", value: `${prefix}UID${i}`, personId: id("p", i * every) })) });
    await prisma.importRawRecord.createMany({
      data: list(some, (i) => ({ id: id("w", i), personId: id("p", i * every), recordType: "MUSTER", content: { nr: i } as Prisma.InputJsonValue, sizeBytes: 10 })),
    });
    const link = { sourceTreeId: `${prefix}baum`, importHash: "muster" };
    await prisma.importLink.createMany({
      data: [
        ...list(persons, (i) => ({ ...link, entityType: "PERSON", personId: id("p", i), externalKey: `I${i}` })),
        ...list(persons - 1, (i) => ({ ...link, entityType: "RELATIONSHIP", relationshipId: id("r", i), externalKey: `F${i}` })),
        ...list(events, (i) => ({ ...link, entityType: "EVENT", eventId: id("e", i), externalKey: `E${i}` })),
        ...list(some, (i) => ({ ...link, entityType: "CITATION", citationId: id("c", i), externalKey: `C${i}` })),
      ],
    });
  } catch (err) {
    await remove();
    throw err;
  }
  return {
    familyId,
    viewer: { userId: "mock-user-viewer", isAdmin: false, families: new Map([[familyId, "VIEWER"]]) } as Scope,
    personIds: list(persons, (i) => id("p", i)),
    counts: {
      persons,
      relationships: persons - 1 + coupleRelationships,
      events: events + pairs,
      personNames: some,
      sources: sourceCount,
      citations: some + pairs,
      externalIds: some,
      rawRecords: some,
      media: mediaCount,
    },
    remove,
  };
}
