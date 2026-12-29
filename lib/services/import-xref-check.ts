import { prisma } from "../prisma";
import { formatFuzzyYear, fuzzyField } from "../dates";
import { plausiblySameEntry, relativeNameKey, type DupPerson } from "../duplicates";
import { bulkToFuzzy } from "../gedcom-import/dates";
import { originalPersonIdentity, RAW_TYPES, type MappedImport } from "../gedcom-import/mapping";
import { pace } from "../pace";
import { personName } from "../person-name";

/**
 * Schutz vor falscher Zuordnung beim erneuten GEDCOM-Import. Ohne `_UID` und
 * RIN ist der Schlüssel einer Person ihre Xref — eine laufende Nummer, die in
 * jeder Datei bei 1 beginnt und die manche Programme neu vergeben. Zeigt sie
 * auf eine Person, die nach Name, Geburt und Geschlecht nicht dieselbe sein
 * kann (`plausiblySameEntry` in lib/duplicates.ts), ist der Baum falsch
 * gewählt oder die Datei neu nummeriert: Der Treffer gilt nicht.
 *
 * Verglichen wird mit dem heutigen Stand der App UND mit dem Original des
 * letzten Imports (Rohdaten): Wurde eine Person in der App umbenannt, führt
 * die Datei weiter den alten Namen — das ist kein Widerspruch.
 */

export type XrefMismatch = {
  ref: string;
  xref: string;
  /** Person der Datei. */
  file: DupPerson;
  /** Vorhandene Personen, die unter dieser Nummer stehen (meist genau eine). */
  persons: DupPerson[];
};

export type TreeMismatch = {
  /** Personen der Datei, deren Xref im gewählten Baum schon vergeben ist. */
  checked: number;
  /** Davon passen nicht zur Person, die dort steht. */
  mismatched: number;
  /** Viele: vermutlich der falsche Baum — Ausführen nur nach Bestätigung. */
  warn: boolean;
  examples: { xref: string; file: string; existing: string }[];
};

/**
 * Ab wann ein einzelner Zweifelsfall zum Verdacht „falscher Baum“ wird:
 * mindestens zwei Personen und mindestens ein Fünftel der geprüften — oder 20
 * Personen, egal bei welcher Größe. Zwei fremde Bäume passen praktisch nie
 * zueinander (Anteil nahe 100 %), beim richtigen Baum sind es Einzelne; die
 * niedrige Schwelle fängt auch Dateien, die nur zum Teil neu nummeriert sind.
 */
export const MISMATCH_WARN = { min: 2, share: 0.2, absolute: 20 } as const;

export function mismatchWarns(checked: number, mismatched: number): boolean {
  return mismatched >= MISMATCH_WARN.absolute || (mismatched >= MISMATCH_WARN.min && mismatched >= checked * MISMATCH_WARN.share);
}

const MAX_EXAMPLES = 5;
const CHUNK = 2000;

const labelOf = (p: DupPerson) => {
  const year = formatFuzzyYear(p.birth);
  return personName(p) + (year ? ` (*${year})` : "");
};
export const existingLabel = (m: XrefMismatch) => m.persons.map(labelOf).join("“ bzw. „");

export function treeMismatchOf(mapped: MappedImport, checked: number, mismatches: Map<string, XrefMismatch>): TreeMismatch {
  const label = new Map(mapped.personMeta.map((m) => [m.ref, m.label]));
  return {
    checked,
    mismatched: mismatches.size,
    warn: mismatchWarns(checked, mismatches.size),
    examples: [...mismatches.values()].slice(0, MAX_EXAMPLES).map((m) => ({ xref: m.xref, file: label.get(m.ref) ?? labelOf(m.file), existing: labelOf(m.persons[0]) })),
  };
}

const blank = { birthPlace: null, death: null, parents: [], partners: [], children: [] };

/** Personen der Datei als Vergleichsform, samt Namen ihrer nächsten Verwandten. */
function filePeople(mapped: MappedImport, sourceTreeId: string, refs: Set<string>): Map<string, DupPerson> {
  const names = new Map(mapped.persons.map((p) => [p.ref, relativeNameKey(p.givenName, p.familyName)]));
  const out = new Map<string, DupPerson>();
  for (const p of mapped.persons) {
    if (!refs.has(p.ref)) continue;
    out.set(p.ref, {
      ...blank,
      id: `@datei:${p.ref}`,
      givenName: p.givenName,
      familyName: p.familyName,
      birthName: p.birthName,
      gender: p.gender,
      birth: bulkToFuzzy(p.birth),
      variants: [],
      parentNames: [],
      partnerNames: [],
      childNames: [],
      trees: [sourceTreeId],
    });
  }
  for (const n of mapped.names) out.get(n.personRef)?.variants.push({ givenName: n.givenName, familyName: n.familyName });
  for (const r of mapped.relationships) {
    const from = names.get(r.fromRef) ?? "";
    const to = names.get(r.toRef) ?? "";
    if (r.type === "PARENT_OF") {
      out.get(r.fromRef)?.childNames!.push(to);
      out.get(r.toRef)?.parentNames.push(from);
    } else {
      out.get(r.fromRef)?.partnerNames.push(to);
      out.get(r.toRef)?.partnerNames.push(from);
    }
  }
  return out;
}

async function appPeople(ids: string[], sourceTreeId: string): Promise<Map<string, DupPerson>> {
  const out = new Map<string, DupPerson>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await prisma.person.findMany({
      where: { id: { in: ids.slice(i, i + CHUNK) } },
      select: {
        id: true,
        givenName: true,
        familyName: true,
        birthName: true,
        gender: true,
        birthDate: true,
        birthDatePrecision: true,
        birthDateQualifier: true,
        birthDateTo: true,
        birthDateToPrecision: true,
        names: { select: { givenName: true, familyName: true } },
      },
    });
    for (const p of rows) {
      await pace();
      out.set(p.id, {
        ...blank,
        id: p.id,
        givenName: p.givenName,
        familyName: p.familyName,
        birthName: p.birthName,
        gender: p.gender,
        birth: fuzzyField(p, "birthDate"),
        variants: p.names,
        parentNames: [],
        partnerNames: [],
        childNames: [],
        trees: [sourceTreeId],
      });
    }
  }
  return out;
}

/** Zweiter Blick, nur für die Zweifelsfälle: Namen der Verwandten in der App und das Original des letzten Imports. */
async function withRelatives(people: DupPerson[]): Promise<Map<string, DupPerson>> {
  const out = new Map(people.map((p) => [p.id, { ...p, parentNames: [] as string[], partnerNames: [] as string[], childNames: [] as string[] }]));
  const ids = [...out.keys()];
  const name = { select: { givenName: true, familyName: true } } as const;
  const key = (p: { givenName: string; familyName: string | null }) => relativeNameKey(p.givenName, p.familyName);
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const inChunk = new Set(chunk);
    const rels = await prisma.relationship.findMany({
      where: { OR: [{ fromPersonId: { in: chunk } }, { toPersonId: { in: chunk } }] },
      select: { id: true, type: true, fromPersonId: true, toPersonId: true, fromPerson: name, toPerson: name },
    });
    for (const r of rels) {
      const from = inChunk.has(r.fromPersonId) ? out.get(r.fromPersonId) : undefined;
      const to = inChunk.has(r.toPersonId) ? out.get(r.toPersonId) : undefined;
      if (r.type === "PARENT_OF") {
        from?.childNames.push(key(r.toPerson));
        to?.parentNames.push(key(r.fromPerson));
      } else {
        from?.partnerNames.push(key(r.toPerson));
        to?.partnerNames.push(key(r.fromPerson));
      }
    }
  }
  return out;
}

async function originals(ids: string[], sourceTreeId: string): Promise<Map<string, ReturnType<typeof originalPersonIdentity>[]>> {
  const out = new Map<string, ReturnType<typeof originalPersonIdentity>[]>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await prisma.importRawRecord.findMany({
      where: { personId: { in: ids.slice(i, i + CHUNK) }, recordType: RAW_TYPES.person, supersededAt: null, batch: { sourceTreeId } },
      select: { personId: true, content: true },
    });
    for (const r of rows) {
      await pace();
      out.set(r.personId!, [...(out.get(r.personId!) ?? []), originalPersonIdentity(r.content)]);
    }
  }
  return out;
}

/**
 * Treffer über die bloße Xref prüfen. `hits`: Person der Datei → vorhandene
 * Personen, die dieser Baum unter derselben Xref kennt (mehrere, wenn sie
 * schon einmal abgelehnt und deshalb eine weitere angelegt wurde).
 */
export async function findXrefMismatches(
  mapped: MappedImport,
  sourceTreeId: string,
  hits: { ref: string; personIds: string[] }[],
): Promise<{ accepted: Map<string, string>; mismatches: Map<string, XrefMismatch> }> {
  const accepted = new Map<string, string>();
  const mismatches = new Map<string, XrefMismatch>();
  if (!hits.length) return { accepted, mismatches };
  const files = filePeople(mapped, sourceTreeId, new Set(hits.map((h) => h.ref)));
  const app = await appPeople([...new Set(hits.flatMap((h) => h.personIds))], sourceTreeId);
  const doubtful: typeof hits = [];
  for (const h of hits) {
    await pace();
    const file = files.get(h.ref)!;
    const fit = h.personIds.find((id) => app.has(id) && plausiblySameEntry(file, app.get(id)!));
    if (fit) accepted.set(h.ref, fit);
    else doubtful.push(h);
  }
  if (!doubtful.length) return { accepted, mismatches };

  const ids = [...new Set(doubtful.flatMap((h) => h.personIds))].filter((id) => app.has(id));
  const full = await withRelatives(ids.map((id) => app.get(id)!));
  const before = await originals(ids, sourceTreeId);
  const xrefOf = new Map(mapped.personMeta.map((m) => [m.ref, m.xref]));
  for (const h of doubtful) {
    await pace();
    const file = files.get(h.ref)!;
    const fits = (id: string) => {
      const p = full.get(id);
      if (!p) return false;
      if (plausiblySameEntry(file, p)) return true;
      return (before.get(id) ?? []).some((o) => o && plausiblySameEntry(file, { ...p, ...o, birth: bulkToFuzzy(o.birth) }));
    };
    const fit = h.personIds.find(fits);
    if (fit) accepted.set(h.ref, fit);
    else {
      const persons = h.personIds.flatMap((id) => full.get(id) ?? []);
      if (persons.length) mismatches.set(h.ref, { ref: h.ref, xref: xrefOf.get(h.ref) ?? h.ref, file, persons });
    }
  }
  return { accepted, mismatches };
}
