import { prisma } from "../prisma";
import { fuzzyField, type FuzzyDate } from "../dates";
import { nameKey } from "../name-keys";
import { bulkToFuzzy } from "../gedcom-import/dates";
import type { MappedImport, MappedPerson } from "../gedcom-import/mapping";
import { isRecordedDeceased } from "../life-status";
import { lifeSpanOf } from "../tree-layout";
import { conflictError, validationError } from "./errors";
import type { ImportSuggestionsResult } from "./import-suggestions";
import type { XrefMismatch } from "./import-xref-check";

/**
 * Zweifelsfälle beim erneuten GEDCOM-Import (Entscheidung des Eigentümers vom
 * 27.12.2026): Steht in der App unter der Nummer einer Person der Datei
 * jemand anderes (import-xref-check.ts), entscheidet der Administrator jeden
 * Fall ausdrücklich — dieselbe Person (Verknüpfung, `suggestions`) oder eine
 * andere (`different`). Ohne Entscheidung wird nichts importiert: weder still
 * doppelt angelegt noch still überschrieben.
 */

/** Person der Datei → vorhandene Personen, die unter ihrer Nummer stehen. */
export type DoubtfulCases = Record<string, string[]>;

export type DoubtfulPerson = {
  name: string;
  birthName: string | null;
  lifeSpan: string;
  gender: "MALE" | "FEMALE" | "OTHER" | "UNKNOWN";
};
export type DoubtfulField = keyof DoubtfulPerson;

export type DoubtfulHolder = DoubtfulPerson & {
  personId: string;
  /** Worin sie von der Person der Datei abweicht. */
  differs: DoubtfulField[];
  /** In der Datei schon als jemand anderes wiedererkannt: „dieselbe“ ist nicht wählbar. */
  taken: boolean;
};

/** Angaben eines Zweifelsfalls für die Vorschau (am Eintrag der Person). */
export type DoubtfulCase = { xref: string; file: DoubtfulPerson; holders: DoubtfulHolder[] };

/** Abweichung zwischen Entscheidung und heutigem Stand (Form wie LinkIssue). */
type DecisionIssue = { ref: string; personId: string; file: string; existing: string; reason: string };

/** Offene Fälle: abgelehnte Nummern-Treffer, die auch sonst nicht wiedererkannt wurden. */
export function doubtfulCases(mismatches: Map<string, XrefMismatch>, matched: Map<string, string>): DoubtfulCases {
  return Object.fromEntries([...mismatches].filter(([ref]) => !matched.has(ref)).map(([ref, m]) => [ref, m.persons.map((p) => p.id)]));
}

const fullName = (p: { givenName: string; familyName: string | null }) => [p.givenName, p.familyName].filter(Boolean).join(" ");
const span = (p: Parameters<typeof isRecordedDeceased>[0], birth: FuzzyDate | null, birthPhrase: string | null | undefined, death: FuzzyDate | null, deathPhrase: string | null | undefined) =>
  lifeSpanOf({ birth, birthPhrase, death, deathPhrase, deceased: isRecordedDeceased(p) });

function filePerson(p: MappedPerson): DoubtfulPerson {
  const death = bulkToFuzzy(p.death);
  return {
    name: fullName(p),
    birthName: p.birthName,
    lifeSpan: span(
      { deathDate: death ? p.death?.date : null, deathDatePhrase: p.death?.phrase, deathPlace: p.deathPlace, deathCause: p.deathCause, deceased: p.deceased },
      bulkToFuzzy(p.birth),
      p.birth?.phrase,
      death,
      p.death?.phrase,
    ),
    gender: p.gender,
  };
}

const CHUNK = 2000;

/** Heutiger Stand der vorhandenen Personen, wie ihn die Vorschau zeigt. */
export async function doubtfulPersons(ids: string[]): Promise<Map<string, DoubtfulPerson>> {
  const out = new Map<string, DoubtfulPerson>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    for (const p of await prisma.person.findMany({ where: { id: { in: ids.slice(i, i + CHUNK) } } })) {
      out.set(p.id, {
        name: fullName(p),
        birthName: p.birthName,
        lifeSpan: span(p, fuzzyField(p, "birthDate"), p.birthDatePhrase, fuzzyField(p, "deathDate"), p.deathDatePhrase),
        gender: p.gender,
      });
    }
  }
  return out;
}

/** Hat sich die gezeigte Person seit der Vorschau geändert? */
export const sameShown = (a: DoubtfulPerson, b: DoubtfulPerson) =>
  a.name === b.name && a.birthName === b.birthName && a.lifeSpan === b.lifeSpan && a.gender === b.gender;

const FIELDS: { key: DoubtfulField; same: (a: DoubtfulPerson, b: DoubtfulPerson) => boolean }[] = [
  { key: "name", same: (a, b) => nameKey(a.name) === nameKey(b.name) },
  { key: "birthName", same: (a, b) => nameKey(a.birthName) === nameKey(b.birthName) },
  { key: "lifeSpan", same: (a, b) => a.lifeSpan === b.lifeSpan },
  { key: "gender", same: (a, b) => a.gender === b.gender },
];

/** Angaben beider Seiten je Fall. `matched`: schon wiedererkannte Personen der Datei. */
export async function describeDoubtful(
  mapped: MappedImport,
  cases: DoubtfulCases,
  mismatches: Map<string, XrefMismatch>,
  matched: Map<string, string>,
): Promise<Map<string, DoubtfulCase>> {
  const out = new Map<string, DoubtfulCase>();
  const persons = await doubtfulPersons([...new Set(Object.values(cases).flat())]);
  const taken = new Set(matched.values());
  for (const p of mapped.persons) {
    const ids = Object.hasOwn(cases, p.ref) ? cases[p.ref] : undefined;
    if (!ids) continue;
    const file = filePerson(p);
    const holders = ids.flatMap((personId): DoubtfulHolder[] => {
      const h = persons.get(personId);
      return h ? [{ ...h, personId, differs: FIELDS.filter((f) => !f.same(file, h)).map((f) => f.key), taken: taken.has(personId) }] : [];
    });
    out.set(p.ref, { xref: mismatches.get(p.ref)!.xref, file, holders });
  }
  return out;
}

/**
 * Die Person unter derselben Nummer steht nur beim Zweifelsfall zur Wahl,
 * nicht zusätzlich in den Vorschlägen — sonst gäbe es dieselbe Frage zweimal,
 * und der Sammelknopf dort könnte sie mit beantworten.
 */
export function dropDoubtfulPairs(linked: ImportSuggestionsResult, cases: DoubtfulCases): void {
  for (const [ref, ids] of Object.entries(cases)) {
    const list = linked.byRef.get(ref);
    if (!list?.length) continue;
    const rest = list.filter((s) => !ids.includes(s.personId));
    if (rest.length === list.length) continue;
    linked.summary.persons[list[0].cls]--;
    if (rest.length) {
      linked.summary.persons[rest[0].cls]++;
      linked.byRef.set(ref, rest);
    } else linked.byRef.delete(ref);
  }
}

/**
 * Jeder Zweifelsfall ist entschieden, und jedes „andere Person“ gehört zu
 * genau dem Fall, der gezeigt wurde. Als entschieden gilt auch eine gewählte
 * Verknüpfung mit einer dritten Person — was dort erlaubt ist, prüft
 * `verifyImportLinks`. `label`: Bezeichnung der Person der Datei.
 */
export function assertDoubtfulDecided(
  cases: DoubtfulCases,
  decisions: { suggestions: Record<string, unknown>; different: Record<string, string[]> },
  label: (ref: string) => string,
): void {
  const issues: DecisionIssue[] = [];
  for (const [ref, seen] of Object.entries(decisions.different)) {
    if (Object.hasOwn(decisions.suggestions, ref)) {
      throw validationError([{ path: ["different", ref], message: `„${label(ref)}“ ist zugleich als dieselbe und als andere Person entschieden` }]);
    }
    const ids = Object.hasOwn(cases, ref) ? cases[ref] : undefined;
    const fits = ids && ids.length === new Set(seen).size && ids.every((id) => seen.includes(id));
    if (fits) continue;
    issues.push({
      ref,
      personId: seen[0],
      file: label(ref),
      existing: "die vorhandene Person mit derselben Nummer",
      reason: ids ? "unter dieser Nummer steht jetzt jemand anderes — bitte die Datei erneut in die Vorschau laden" : "ist kein Zweifelsfall (mehr) — bitte die Datei erneut in die Vorschau laden",
    });
  }
  if (issues.length) {
    throw conflictError(
      issues.length === 1
        ? "Eine Entscheidung passt nicht zum heutigen Stand — es wurde nichts importiert."
        : `${issues.length} Entscheidungen passen nicht zum heutigen Stand — es wurde nichts importiert.`,
      { linkIssues: issues },
    );
  }
  const open = Object.keys(cases).filter((ref) => !Object.hasOwn(decisions.suggestions, ref) && !Object.hasOwn(decisions.different, ref));
  if (open.length) {
    const names = open.slice(0, 3).map((ref) => `„${label(ref)}“`).join(", ");
    throw conflictError(
      `Noch nicht entschieden: ${names}${open.length > 3 ? ` und ${open.length - 3} weitere` : ""} — es wurde nichts importiert. Bitte in der Vorschau unter „Bitte entscheiden“ wählen, ob es dieselbe oder eine andere Person ist.`,
      { undecided: open.length },
    );
  }
}
