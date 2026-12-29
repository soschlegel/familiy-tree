import type { DateQualifier } from "./dates";
import { indexTree, type TreeData, type TreePerson } from "./tree-layout";

/**
 * Ungefähres Geburtsjahr für Personen ohne Geburtsdatum — nur um sie im Baum
 * dort einzuordnen, wo sie hingehören (Ebene der Generationenansicht, Höhe im
 * Zeitstrahl). Es wird nirgends als Datum angezeigt oder gespeichert; der
 * Zeitstrahl kennzeichnet die Karte mit „Lage geschätzt“.
 */

/** Üblicher Abstand zweier Generationen in Jahren. */
export const GENERATION_YEARS = 28;
/** Übliches Alter beim Tod eines Menschen, der im Stammbaum steht (also meist eigene Kinder hatte). */
const USUAL_LIFESPAN = 60;
/** Übliches Alter bei der Heirat. */
const USUAL_MARRIAGE_AGE = 26;
/** „vor 1788“ und „nach 1723“ nennen nur eine Grenze — so weit davon liegt das Jahr vermutlich entfernt. */
const OPEN_END = 5;
/** Grenzen, die eine Schätzung nicht überschreitet: Eltern sind so viel älter als ihre Kinder. */
const YOUNGEST_PARENT = 15;
const OLDEST_PARENT = 55;
const YOUNGEST_SPOUSE = 14;

export const yearOf = (iso: string | null | undefined): number | null => {
  if (!iso) return null;
  const year = new Date(iso).getUTCFullYear();
  return Number.isFinite(year) ? year : null;
};

/** Jahr eines Datums; bei „vor“, „nach“ und Bereichen das wahrscheinlichste. */
function likelyYear(iso: string | null | undefined, qualifier?: DateQualifier, to?: string | null): number | null {
  const year = yearOf(iso);
  if (year === null) return null;
  if (qualifier === "BEFORE" || qualifier === "UNTIL") return year - OPEN_END;
  if (qualifier === "AFTER") return year + OPEN_END;
  const end = yearOf(to);
  return end !== null && end > year ? Math.round((year + end) / 2) : year;
}

/**
 * Geschätztes Geburtsjahr je Person ohne Geburtsdatum. Wer keinen Anhaltspunkt
 * hat — auch nicht über Verwandte —, fehlt im Ergebnis.
 *
 * Anhaltspunkte in dieser Reihenfolge: Taufe oder abweichende Geburtsangabe,
 * Sterbedatum (bzw. Beerdigung), Heirat, sonst die Jahre von Eltern, Partnern
 * und Kindern, auch über mehrere Undatierte hinweg. Danach gilt: nie nach dem
 * eigenen Tod, der eigenen Heirat oder der Geburt eines Kindes.
 *
 * `first: "kin"` fragt zuerst datierte Verwandte, dann erst die eigenen Daten —
 * für die Ebenen der Generationenansicht: Dort zählt der Abstand zur Familie,
 * und wer mit 85 starb, rutschte über sein Sterbejahr eine Ebene zu tief.
 */
export function estimateBirthYears(data: TreeData, { first = "own" }: { first?: "own" | "kin" } = {}): Map<string, number> {
  const estimates = new Map<string, number>();
  const undated = data.persons.filter((p) => yearOf(p.birthDate) === null);
  if (undated.length === 0) return estimates;

  const { byId, parentsOf, childrenOf, partnersOf } = indexTree(data);
  const weddings = new Map<string, { likely: number; year: number }>();
  let latest = -Infinity;
  const note = (year: number | null) => {
    if (year !== null) latest = Math.max(latest, year);
    return year;
  };
  for (const r of data.relationships) {
    if (r.type !== "PARTNER_OF") continue;
    const likely = likelyYear(r.startDate, r.startDateQualifier, r.startDateTo);
    const year = note(yearOf(r.startDate));
    if (likely === null || year === null) continue;
    for (const id of [r.fromPersonId, r.toPersonId]) {
      const known = weddings.get(id);
      if (!known || year < known.year) weddings.set(id, { likely, year });
    }
  }
  const born = new Map<string, number>();
  for (const p of data.persons) {
    const year = note(yearOf(p.birthDate));
    if (year !== null) born.set(p.id, year);
    note(yearOf(p.birthHint));
    note(yearOf(p.deathDateTo ?? p.deathDate ?? p.deathHint));
  }

  /** Spätestes mögliches Jahr aus eigenen Daten und denen der Kinder. */
  const latestFor = (p: TreePerson): number => {
    let limit = latest;
    const death = yearOf(p.deathDateTo) ?? yearOf(p.deathDate ?? p.deathHint);
    if (death !== null && p.deathDateQualifier !== "AFTER") limit = Math.min(limit, death);
    const wedding = weddings.get(p.id);
    if (wedding) limit = Math.min(limit, wedding.year - YOUNGEST_SPOUSE);
    for (const child of childrenOf.get(p.id) ?? []) {
      const year = born.get(child) ?? estimates.get(child);
      if (year !== undefined) limit = Math.min(limit, year - YOUNGEST_PARENT);
    }
    return limit;
  };
  /** Frühestes plausibles Jahr aus Eltern und Kindern; die obere Grenze geht vor. */
  const earliestFor = (p: TreePerson): number => {
    let limit = -Infinity;
    for (const child of childrenOf.get(p.id) ?? []) if (born.has(child)) limit = Math.max(limit, born.get(child)! - OLDEST_PARENT);
    for (const parent of parentsOf.get(p.id) ?? []) if (born.has(parent)) limit = Math.max(limit, born.get(parent)! + YOUNGEST_PARENT);
    return limit;
  };
  const settle = (p: TreePerson, year: number) => estimates.set(p.id, Math.min(latestFor(p), Math.max(earliestFor(p), Math.round(year))));

  /** Mittel aus den Jahren der Verwandten, die schon eines haben. */
  const fromKin = (p: TreePerson): number | null => {
    const hints: number[] = [];
    const hint = (ids: string[] | undefined, offset: number) => {
      for (const id of ids ?? []) {
        const year = born.get(id) ?? estimates.get(id);
        if (year !== undefined) hints.push(year + offset);
      }
    };
    hint(parentsOf.get(p.id), GENERATION_YEARS);
    hint(childrenOf.get(p.id), -GENERATION_YEARS);
    hint(partnersOf.get(p.id), 0);
    return hints.length > 0 ? hints.reduce((a, b) => a + b, 0) / hints.length : null;
  };
  const fromOwn = (p: TreePerson): number | null => {
    const death = p.deathDate ? likelyYear(p.deathDate, p.deathDateQualifier, p.deathDateTo) : yearOf(p.deathHint);
    if (death !== null) return death - USUAL_LIFESPAN;
    const wedding = weddings.get(p.id);
    return wedding ? wedding.likely - USUAL_MARRIAGE_AGE : null;
  };

  /** Eine Runde: Jede sieht nur, was vor ihr feststand. Ergebnis sind die noch Offenen. */
  const round = (persons: TreePerson[], guess: (p: TreePerson) => number | null): TreePerson[] => {
    const found = persons.map((p) => [p, guess(p)] as const);
    for (const [p, year] of found) if (year !== null) settle(p, year);
    return found.filter(([, year]) => year === null).map(([p]) => p);
  };
  let open: TreePerson[] = [];
  for (const p of undated) {
    const baptism = yearOf(p.birthHint);
    if (baptism === null) open.push(p);
    else estimates.set(p.id, baptism);
  }
  for (const guess of first === "kin" ? [fromKin, fromOwn] : [fromOwn]) open = round(open, guess);
  // Der Rest von den Eingeordneten aus nach außen.
  for (let before = Infinity; open.length > 0 && open.length < before; ) {
    before = open.length;
    open = round(open, fromKin);
  }

  // Undatierte untereinander: Auch hier steht kein Elternteil unter seinem Kind.
  // Die Obergrenze an Runden fängt Ringschlüsse in fehlerhaften Daten ab.
  for (let round = 0; round < 20; round++) {
    let changed = false;
    for (const [id, year] of estimates) {
      const limit = latestFor(byId.get(id)!);
      if (year <= limit) continue;
      estimates.set(id, limit);
      changed = true;
    }
    if (!changed) break;
  }
  return estimates;
}
