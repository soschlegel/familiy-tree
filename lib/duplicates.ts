/**
 * Erkennung möglicher Dubletten — rein, ohne Datenbank, gemeinsam für die
 * Recherche-Seite (lib/services/duplicates.ts), die Importvorschläge und das
 * Zusammenlegen von Bäumen. Verglichen werden nur Personen mit gleichem
 * (erstem) Vornamen in Vergleichsform (auch aus Namensvarianten) — so bleibt
 * es bei einigen tausend Personen schnell (kein Vergleich aller Paare).
 *
 * ## Signale (Punkte, gedeckelt bei 1)
 * - Vorname: ganz gleich +0,2; einer hat einen Vornamen mehr („Anna“ /
 *   „Anna Maria“) +0,15; nur der erste gleich +0,05 und höchstens „unklar“.
 *   Ein gemeinsamer erster Vorname ist Pflicht.
 * - Nachname: gleicher Nachname +0,35; Nachname der einen = Geburtsname bzw.
 *   Namensvariante der anderen +0,3 (Ehe- und Geburtsname); ähnliche
 *   Schreibweise +0,25; sonst kein Kandidat.
 * - Geburt: gleiches tagesgenaues Datum +0,3; vereinbar („um 1760“ und
 *   „12.03.1760“) +0,25; Jahre höchstens `maxYearDiff` auseinander +0,15;
 *   weiter auseinander → kein Kandidat; nur bei einer bekannt +0,03.
 * - Tod: gleich +0,15, vereinbar +0,1; sicher verschieden (mehr als zwei Jahre)
 *   −0,4 und Widerspruch.
 * - Orte: gleicher Geburtsort +0,1.
 * - Verwandte: dieselben eingetragenen Eltern +0,3 (Dublette innerhalb eines
 *   Baums), Eltern gleichen Namens +0,1 je (höchstens 0,2); derselbe Partner
 *   +0,3, Partner gleichen Namens +0,1; dasselbe Kind +0,2. Zwei verschiedene,
 *   vollständige Elternpaare ohne gemeinsamen Namen: −0,2 und Widerspruch.
 * - Direkt verbunden (Eltern/Kind/Partner) oder verschiedenes Geschlecht:
 *   nie ein Kandidat (Vater und Sohn gleichen Namens).
 * - Eingetragene Vorfahren bzw. Nachkommen über beliebig viele Generationen
 *   (`ScoreOptions.lineage`, Standard in findDuplicatePairs: aus den
 *   `parents` der übergebenen Personen): nie ein Kandidat — der gleichnamige
 *   Urgroßvater ohne Lebensdaten ist nicht sein Urenkel. Es zählen alle
 *   Eltern-Kind-Kanten, auch Adoptiv-, Stief- und Pflegeeltern: Wer als
 *   (irgendein) Elternteil in der Vorfahrenkette des anderen steht, ist laut
 *   Eintrag eine andere Person; zusammenführen ließe sich das Paar ohnehin
 *   nicht (Zyklus-Sperre in lib/services/merge.ts, die ebenfalls alle
 *   PARENT_OF-Kanten nimmt).
 *
 * ## Klassen
 * - `high` („sicher“): gleicher ganzer Vor- und Nachname (auch über Geburts-
 *   name/Variante), gleiches tagesgenaues Geburtsdatum, beim Tod gleiches
 *   tagesgenaues Datum oder bei beiden keines — dann aber eingetragene
 *   gemeinsame Eltern/Partner bzw. Eltern gleichen Namens —, kein Widerspruch.
 *   Nur diese Klasse ist für das Zusammenführen in einem Rutsch vorgesehen.
 * - `medium` („wahrscheinlich“): ab 0,75 ohne Widerspruch.
 * - `low` („unklar — bitte prüfen“): ab der Schwelle (Standard 0,5).
 */
import { formatFuzzyDate, formatFuzzyYear, isPreciseDate, minYearDistance, sameFuzzyDate, type FuzzyDate } from "./dates";
import { datesCompatible } from "./merge-rules";
import { editDistance, firstGivenKey, nameKey, placeCompareKey } from "./name-keys";
import { runSync, type Steps } from "./pace";

export type DupPerson = {
  id: string;
  givenName: string;
  familyName: string | null;
  birthName: string | null;
  gender: string;
  birth: FuzzyDate | null;
  death: FuzzyDate | null;
  birthPlace: string | null;
  /** Weitere Namen (PersonName). */
  variants: { givenName: string | null; familyName: string | null }[];
  /** Eingetragene Eltern, Partner, Kinder (IDs). */
  parents: string[];
  partners: string[];
  children: string[];
  /** Vergleichsformen der Namen von Eltern/Partnern („vorname nachname“). */
  parentNames: string[];
  partnerNames: string[];
  /** Wie `partnerNames` für Kinder — nur für `plausiblySameEntry`. */
  childNames?: string[];
  /** Quell-Bäume (ImportLink.sourceTreeId); leer = von Hand angelegt. */
  trees: string[];
};

export type Confidence = "high" | "medium" | "low";

export const CONFIDENCE_LABEL: Record<Confidence, string> = {
  high: "sicher",
  medium: "wahrscheinlich",
  low: "unklar — bitte prüfen",
};

/**
 * Begründung als Kennung plus Text: Der Text ist nur Anzeige (er enthält auch
 * Namen und Orte — „Kindelbrück“); entschieden wird allein über die Kennung.
 */
export type ReasonCode =
  | "GIVEN_NAME"
  | "SURNAME"
  | "BIRTH_SAME_DAY"
  | "BIRTH_FITS"
  | "BIRTH_ONE_SIDED"
  | "DEATH_SAME_DAY"
  | "DEATH_FITS"
  | "BIRTH_PLACE"
  | "SHARED_PARENTS"
  | "PARENTS_SAME_NAME"
  | "SHARED_PARTNER"
  | "PARTNER_SAME_NAME"
  | "SHARED_CHILD"
  | "CROSS_IMPORT"
  // nur lib/import-linking.ts:
  | "RELATIVE_MATCHED"
  | "NAME_AND_YEAR_ONLY"
  | "NO_OWN_SCORE"
  | "ONLY_BRIDGE"
  | "NOT_DUPLICATE_IN_GROUP";
export type Reason = { code: ReasonCode; text: string };

/** Begründungen, die auf übereinstimmenden Verwandten beruhen. */
const RELATIVE_CODES: ReadonlySet<ReasonCode> = new Set<ReasonCode>([
  "SHARED_PARENTS",
  "PARENTS_SAME_NAME",
  "SHARED_PARTNER",
  "PARTNER_SAME_NAME",
  "SHARED_CHILD",
  "RELATIVE_MATCHED",
]);
export const isRelativeReason = (r: Reason): boolean => RELATIVE_CODES.has(r.code);
export const hasReason = (reasons: Reason[], ...codes: ReasonCode[]): boolean => reasons.some((r) => codes.includes(r.code));
/** Nur die Texte (Anzeige, Schnittstelle, gespeicherte Läufe). */
export const reasonTexts = (reasons: Reason[]): string[] => reasons.map((r) => r.text);

export type DupScore = {
  score: number;
  confidence: Confidence;
  reasons: Reason[];
  conflicts: string[];
  /** Aus verschiedenen Quell-Bäumen importiert. */
  crossTree: boolean;
};

/**
 * Abstammung: true, wenn eine der beiden Personen eingetragener Vorfahre der
 * anderen ist (beliebig viele Generationen). Siehe lineageFromParents.
 */
export type Lineage = (a: string, b: string) => boolean;

export type ScoreOptions = { maxYearDiff?: number; lineage?: Lineage };

/**
 * Abstammungsprüfung aus einer Eltern-Abfrage. Vorfahrenmengen werden nur für
 * Personen gebildet, die tatsächlich geprüft werden (also nur für Kandidaten,
 * die alle übrigen Regeln schon bestanden haben), und dann gemerkt.
 * Kreise in fehlerhaften Daten sind unschädlich (besuchte Personen merken).
 */
export function lineageFromParents(parentsOf: (id: string) => readonly string[] | undefined): Lineage {
  const memo = new Map<string, Set<string>>();
  // Der Merkzettel ist ein reiner Zwischenspeicher: In tiefen Bäumen hat jede
  // geprüfte Person Tausende Vorfahren — für Zehntausende Personen sprengte
  // das den Arbeitsspeicher. Wird er zu groß, fängt er von vorn an (gleiches
  // Ergebnis, nur neu berechnet).
  let memoEntries = 0;
  const ancestors = (id: string): Set<string> => {
    let seen = memo.get(id);
    if (seen) return seen;
    if (memoEntries > LINEAGE_MEMO_MAX_ENTRIES) {
      memo.clear();
      memoEntries = 0;
    }
    seen = new Set<string>();
    const stack = [...(parentsOf(id) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const known = memo.get(cur);
      if (known) {
        for (const x of known) seen.add(x);
        continue;
      }
      for (const p of parentsOf(cur) ?? []) if (!seen.has(p)) stack.push(p);
    }
    memo.set(id, seen);
    memoEntries += seen.size;
    return seen;
  };
  return (a, b) => ancestors(a).has(b) || ancestors(b).has(a);
}

/** Höchstzahl gemerkter Vorfahren (Summe über alle Mengen, etwa 50 MB). */
const LINEAGE_MEMO_MAX_ENTRIES = 2_000_000;

/**
 * Abstammung nur über die übergebenen Personen und ihre `parents`: Eine Kette
 * läuft nur über Personen der Liste — bei den Diensten sind das die für den
 * Benutzer sichtbaren. Über unsichtbare Personen wird bewusst nicht geprüft,
 * sonst verriete das Fehlen eines Paares eine verborgene Abstammung.
 */
export function lineageOf(people: DupPerson[]): Lineage {
  const byId = new Map(people.map((p) => [p.id, p]));
  return lineageFromParents((id) => byId.get(id)?.parents);
}

const fullName = (given: string | null | undefined, family: string | null | undefined) => `${nameKey(given)} ${nameKey(family)}`.trim();

/** Vergleichsformen je Person, einmal berechnet (nameKey ist teuer). */
type Prepared = { given: string[]; first: string[]; surnames: { key: string; via: "family" | "birth" | "variant" }[]; parentNames: Set<string> };
const prepared = new WeakMap<DupPerson, Prepared>();
function prep(p: DupPerson): Prepared {
  let x = prepared.get(p);
  if (!x) {
    x = {
      given: givenKeysRaw(p),
      first: blockKeysRaw(p),
      surnames: surnameKeysRaw(p),
      parentNames: new Set(p.parentNames.filter(Boolean)),
    };
    prepared.set(p, x);
  }
  return x;
}

function surnameKeysRaw(p: DupPerson): { key: string; via: "family" | "birth" | "variant" }[] {
  const out: { key: string; via: "family" | "birth" | "variant" }[] = [];
  const add = (v: string | null, via: "family" | "birth" | "variant") => {
    const k = nameKey(v);
    if (k && !out.some((x) => x.key === k)) out.push({ key: k, via });
  };
  add(p.familyName, "family");
  add(p.birthName, "birth");
  for (const v of p.variants) add(v.familyName, "variant");
  return out;
}

function givenKeysRaw(p: DupPerson): string[] {
  return [...new Set([nameKey(p.givenName), ...p.variants.map((v) => nameKey(v.givenName))].filter(Boolean))];
}

/** Blockschlüssel: erste Vornamen (Hauptname und Varianten). */
export function blockKeys(p: DupPerson): string[] {
  return prep(p).first;
}
function blockKeysRaw(p: DupPerson): string[] {
  return [...new Set([firstGivenKey(p.givenName), ...p.variants.map((v) => firstGivenKey(v.givenName))].filter(Boolean))];
}

const dateText = (f: FuzzyDate) => formatFuzzyDate(f);

/** Ähnliche Schreibweise zweier Vergleichsformen. */
function similarKeys(x: string, y: string): boolean {
  if (x === y) return true;
  const limit = Math.min(x.length, y.length) >= 7 ? 2 : 1;
  if (Math.abs(x.length - y.length) > limit) return false;
  return editDistance(x, y) <= limit;
}

/** Platzhalter statt eines Vornamens („N.N.“ aus dem GEDCOM-Import, „?“, „unbekannt“) in Vergleichsform. */
const UNKNOWN_GIVEN_KEYS: ReadonlySet<string> = new Set(["n", "n n", "unbekant", "unknown"]);

/**
 * Kann ein Datensatz der Datei derselbe sein wie der vorhandene, auf den nur
 * seine laufende Nummer (Xref) zeigt? Andere Frage als `scoreDuplicate`: Dort
 * wird ein Paar gesucht, hier behauptet die Nummer schon, es sei dieselbe
 * Person — geprüft wird, ob Name, Geburt und Geschlecht dem widersprechen.
 * Dieselben Bausteine (Vergleichsformen, Geburtsname und Namensvarianten,
 * ähnliche Schreibweise, vereinbare Daten), aber nachsichtig bei EINER echten
 * Änderung, wenn etwas anderes sie stützt:
 * - Vorname: gleich; einer mehr („Anna“/„Anna Maria“) bei vereinbarer oder
 *   fehlender Geburt; ähnlich geschrieben bei vereinbarer Geburt — sonst nie
 *   dieselbe („Lena“ und „Lina“ sind eher Schwestern). Nur der erste gleich
 *   („Anna Maria“/„Anna Katharina“) genügt nicht: Geschwister stehen in der Datei nebeneinander. Unbekannt („N.N.“) ist
 *   kein Widerspruch.
 * - Nachname verschieden (Heirat): vereinbare Geburt oder gleichnamige Eltern,
 *   Partner oder Kinder.
 * - Geburt mehr als zwei Jahre auseinander (berichtigt): gleicher Nachname und
 *   gleichnamiger Partner bzw. gleichnamiges Kind. Eltern genügen nicht — ein
 *   später geborenes Geschwister trägt oft den Namen eines verstorbenen.
 * - Geschlecht verschieden (berichtigt): Name und Geburt gleich.
 * - Zwei Widersprüche: nie dieselbe. Kein Widerspruch, aber auch keine
 *   einzige Übereinstimmung: nur, wenn der vorhandene Eintrag namenlos ist.
 */
export function plausiblySameEntry(file: DupPerson, app: DupPerson): boolean {
  const pf = prep(file);
  const pa = prep(app);
  const known = (keys: string[]) => keys.filter((k) => !UNKNOWN_GIVEN_KEYS.has(k));
  const gf = known(pf.given);
  const ga = known(pa.given);
  const bothBorn = Boolean(file.birth && app.birth);
  const birthCompatible = bothBorn && datesCompatible(file.birth, app.birth);
  const givenFits = gf.some((x) =>
    ga.some((y) => {
      if (x === y) return true;
      const tx = x.split(" ");
      const ty = y.split(" ");
      const [short, long] = tx.length <= ty.length ? [tx, ty] : [ty, tx];
      if (short.every((t) => long.includes(t))) return birthCompatible || !bothBorn;
      return similarKeys(x, y) && birthCompatible;
    }),
  );
  if (gf.length && ga.length && !givenFits) return false;

  const surnameFits = pf.surnames.some((x) => pa.surnames.some((y) => similarKeys(x.key, y.key)));
  const surnameDiffers = !surnameFits && pf.surnames.length > 0 && pa.surnames.length > 0;
  const birthFits = bothBorn && (birthCompatible || minYearDistance(file.birth!, app.birth!) <= 2);
  const birthDiffers = bothBorn && !birthFits;
  const genderDiffers = file.gender !== "UNKNOWN" && app.gender !== "UNKNOWN" && file.gender !== app.gender;
  const share = (a: string[], b: string[]) => a.some((x) => x && b.includes(x));
  const closeFits = share(file.partnerNames, app.partnerNames) || share(file.childNames ?? [], app.childNames ?? []);
  const parentsFit = share(file.parentNames, app.parentNames);

  const contradictions = Number(surnameDiffers) + Number(birthDiffers) + Number(genderDiffers);
  if (contradictions > 1) return false;
  if (surnameDiffers) return birthCompatible || closeFits || parentsFit;
  if (birthDiffers) return surnameFits && closeFits;
  if (genderDiffers) return givenFits && surnameFits && birthFits;
  return givenFits || surnameFits || birthFits || closeFits || (!ga.length && !pa.surnames.length);
}

/** Bewertung eines Paares; null = kein Kandidat. */
export function scoreDuplicate(a: DupPerson, b: DupPerson, options: ScoreOptions = {}): DupScore | null {
  const maxYearDiff = options.maxYearDiff ?? 2;
  if (a.id === b.id) return null;
  if (a.gender !== "UNKNOWN" && b.gender !== "UNKNOWN" && a.gender !== b.gender) return null;
  if (a.parents.includes(b.id) || b.parents.includes(a.id) || a.partners.includes(b.id) || a.children.includes(b.id) || b.children.includes(a.id)) {
    return null;
  }
  const reasons: Reason[] = [];
  const because = (code: ReasonCode, text: string) => reasons.push({ code, text });
  const conflicts: string[] = [];
  let score = 0;

  // Vorname
  const pa = prep(a);
  const pb = prep(b);
  const ga = pa.given;
  const gb = pb.given;
  const fullGiven = ga.some((x) => gb.includes(x));
  const firstA = pa.first;
  const firstB = pb.first;
  // „Anna“ und „Anna Maria“: ein Vorname mehr — ziemlich sicher dieselbe;
  // „Anna Maria“ und „Anna Katharina“: nur der erste gleich — schwach.
  const tokens = (k: string) => k.split(" ").filter(Boolean);
  const subset = ga.some((x) => gb.some((y) => {
    const tx = tokens(x);
    const ty = tokens(y);
    const [short, long] = tx.length <= ty.length ? [tx, ty] : [ty, tx];
    return short.length > 0 && short.every((t) => long.includes(t));
  }));
  let weakGiven = false;
  if (fullGiven) {
    score += 0.2;
    because("GIVEN_NAME", ga[0] === gb[0] ? "gleicher Vorname" : "gleicher Vorname (über einen weiteren Namen)");
  } else if (subset) {
    score += 0.15;
    because("GIVEN_NAME", `Vorname mit weiterem Vornamen (${a.givenName} / ${b.givenName})`);
  } else if (firstA.some((x) => firstB.includes(x))) {
    score += 0.05;
    weakGiven = true;
    because("GIVEN_NAME", `nur der erste Vorname gleich (${a.givenName} / ${b.givenName})`);
  } else return null;

  // Nachname
  const sa = pa.surnames;
  const sb = pb.surnames;
  let exactSurname = false;
  const famA = sa.find((x) => x.via === "family")?.key ?? "";
  const famB = sb.find((x) => x.via === "family")?.key ?? "";
  if (famA && famA === famB) {
    score += 0.35;
    exactSurname = true;
    because("SURNAME", a.familyName === b.familyName ? "gleicher Nachname" : `gleicher Nachname (${a.familyName} / ${b.familyName})`);
  } else {
    const hit = sa.find((x) => sb.some((y) => y.key === x.key));
    if (hit) {
      const other = sb.find((y) => y.key === hit.key)!;
      score += 0.3;
      exactSurname = true;
      const viaText = (p: DupPerson, via: string) =>
        via === "birth" ? `Geburtsname von ${p.givenName}` : via === "variant" ? `Namensvariante von ${p.givenName}` : `Nachname von ${p.givenName}`;
      because("SURNAME", `${viaText(a, hit.via)} = ${viaText(b, other.via)} (${hit.key === nameKey(a.familyName) ? a.familyName : (a.birthName ?? hit.key)})`);
    } else if (sa.some((x) => sb.some((y) => similarKeys(x.key, y.key)))) {
      score += 0.25;
      because("SURNAME", `ähnliche Schreibweise des Nachnamens (${a.familyName ?? a.birthName} / ${b.familyName ?? b.birthName})`);
    } else if (sa.length || sb.length) {
      return null;
    }
  }

  // Geburt
  let birthIdentical = false;
  if (a.birth && b.birth) {
    if (isPreciseDate(a.birth) && isPreciseDate(b.birth) && sameFuzzyDate(a.birth, b.birth)) {
      score += 0.3;
      birthIdentical = true;
      because("BIRTH_SAME_DAY", `gleiches Geburtsdatum (${dateText(a.birth)})`);
    } else if (datesCompatible(a.birth, b.birth)) {
      score += 0.25;
      because("BIRTH_FITS", 
        sameFuzzyDate(a.birth, b.birth) ? `gleiche Geburtsangabe (${dateText(a.birth)})` : `Geburt ${dateText(a.birth)} passt zu ${dateText(b.birth)}`,
      );
    } else {
      const exactYears = a.birth.qualifier === "EXACT" && b.birth.qualifier === "EXACT";
      const diff = exactYears ? Math.abs(a.birth.date.getUTCFullYear() - b.birth.date.getUTCFullYear()) : Math.ceil(minYearDistance(a.birth, b.birth) - 1e-9);
      if (diff > maxYearDiff) return null;
      score += diff === 0 ? 0.2 : 0.15;
      because("BIRTH_FITS", diff === 0 ? `gleiches Geburtsjahr (${formatFuzzyYear(a.birth)})` : `Geburtsjahre ${formatFuzzyYear(a.birth)} / ${formatFuzzyYear(b.birth)}`);
    }
  } else if (a.birth || b.birth) {
    score += 0.03;
    because("BIRTH_ONE_SIDED", "Geburtsdatum nur bei einer Person bekannt");
  }

  // Tod
  let deathIdentical = false;
  if (a.death && b.death) {
    if (isPreciseDate(a.death) && isPreciseDate(b.death) && sameFuzzyDate(a.death, b.death)) {
      score += 0.15;
      deathIdentical = true;
      because("DEATH_SAME_DAY", `gleiches Sterbedatum (${dateText(a.death)})`);
    } else if (datesCompatible(a.death, b.death) || minYearDistance(a.death, b.death) <= 1) {
      score += 0.1;
      because("DEATH_FITS", `Tod ${dateText(a.death)} passt zu ${dateText(b.death)}`);
    } else if (minYearDistance(a.death, b.death) > 2) {
      score -= 0.4;
      conflicts.push(`verschiedene Sterbedaten (${dateText(a.death)} / ${dateText(b.death)})`);
    }
  }

  if (a.birthPlace && b.birthPlace && placeCompareKey(a.birthPlace) === placeCompareKey(b.birthPlace)) {
    score += 0.1;
    because("BIRTH_PLACE", `gleicher Geburtsort (${a.birthPlace})`);
  }

  // Verwandte
  let relativesAgree = false;
  const sharedParents = a.parents.filter((x) => b.parents.includes(x)).length;
  if (sharedParents) {
    score += 0.3;
    relativesAgree = true;
    because("SHARED_PARENTS", sharedParents > 1 ? "dieselben Eltern eingetragen" : "ein Elternteil derselbe");
  } else {
    const shared = [...new Set(b.parentNames.filter((x) => x && pa.parentNames.has(x)))].length;
    if (shared) {
      score += 0.1 * Math.min(2, shared);
      relativesAgree = true;
      because("PARENTS_SAME_NAME", shared > 1 ? "Eltern mit gleichen Namen" : "ein Elternteil mit gleichem Namen");
    } else if (a.parentNames.length >= 2 && b.parentNames.length >= 2) {
      score -= 0.2;
      conflicts.push("verschiedene Eltern");
    }
  }
  if (a.partners.some((x) => b.partners.includes(x))) {
    score += 0.3;
    relativesAgree = true;
    because("SHARED_PARTNER", "derselbe Partner eingetragen");
  } else if (a.partnerNames.some((x) => x && b.partnerNames.includes(x))) {
    score += 0.1;
    relativesAgree = true;
    because("PARTNER_SAME_NAME", "Partner mit gleichem Namen");
  }
  if (a.children.some((x) => b.children.includes(x))) {
    score += 0.2;
    relativesAgree = true;
    because("SHARED_CHILD", "dasselbe Kind eingetragen");
  }

  // Vorfahre/Nachkomme über mehrere Generationen — erst hier geprüft, damit
  // die Vorfahrenmengen nur für echte Kandidaten entstehen.
  if (options.lineage?.(a.id, b.id)) return null;

  const crossTree = a.trees.length > 0 && b.trees.length > 0 && !a.trees.some((t) => b.trees.includes(t));
  if (crossTree) because("CROSS_IMPORT", "aus verschiedenen Importen");

  score = Math.max(0, Math.min(1, Math.round(score * 100) / 100));
  const sameFullName = fullGiven && exactSurname;
  const deathOk = deathIdentical || (!a.death && !b.death && relativesAgree);
  let confidence: Confidence = "low";
  if (conflicts.length === 0 && sameFullName && birthIdentical && deathOk) confidence = "high";
  else if (conflicts.length === 0 && !weakGiven && score >= 0.75) confidence = "medium";
  return { score, confidence, reasons, conflicts, crossTree };
}

export type DupPair = DupScore & { a: string; b: string };

type FindOptions = ScoreOptions & {
  minScore?: number;
  include?: (a: DupPerson, b: DupPerson) => boolean;
  /**
   * Höchstzahl gefundener Paare; darüber bricht der Abgleich mit
   * `TooManyPairsError` ab, statt den Arbeitsspeicher zu sprengen. Ohne
   * Angabe unbegrenzt (bisheriges Verhalten).
   */
  maxPairs?: number;
};

/** Der Abgleich fände mehr Paare als `maxPairs` erlaubt. */
export class TooManyPairsError extends Error {
  constructor(readonly maxPairs: number) {
    super(`Mehr als ${maxPairs} mögliche Paare`);
    this.name = "TooManyPairsError";
  }
}

/**
 * Alle Kandidatenpaare (a < b nach ID) ab `minScore`, nach Klasse und Punkten
 * sortiert. `include(a, b)` filtert vorab (z.B. nur Paare über zwei Bäume,
 * ohne „kein Duplikat“-Markierungen). Ohne `lineage` gilt die Abstammung über
 * die übergebenen Personen (lineageOf).
 */
export function findDuplicatePairs(people: DupPerson[], options: FindOptions = {}): DupPair[] {
  return runSync(findDuplicatePairsSteps(people, options));
}

/**
 * Ablauf von `findDuplicatePairs` als Schritt-Generator (lib/pace.ts):
 * `yield` zwischen Stücken des Vergleichs, damit große Abgleiche die
 * Ereignisschleife nicht am Stück blockieren. Gleiches Ergebnis.
 */
export function* findDuplicatePairsSteps(people: DupPerson[], options: FindOptions = {}): Steps<DupPair[]> {
  const minScore = options.minScore ?? 0.5;
  const scoreOptions: ScoreOptions = { maxYearDiff: options.maxYearDiff, lineage: options.lineage ?? lineageOf(people) };
  const blocks = new Map<string, DupPerson[]>();
  for (const p of people) {
    for (const k of blockKeys(p)) {
      const list = blocks.get(k);
      if (list) list.push(p);
      else blocks.set(k, [p]);
    }
  }
  yield;
  const seen = new Set<string>();
  const out: DupPair[] = [];
  const consider = (x: DupPerson, y: DupPerson) => {
    if (x === y) return;
    const [a, b] = x.id < y.id ? [x, y] : [y, x];
    // Erst filtern (include ist eine reine Prüfung), dann merken: Paare, die
    // ohnehin ausscheiden (z.B. zwei vorhandene Personen beim Importabgleich),
    // füllen so nicht die Menge der gesehenen Paare.
    if (options.include && !options.include(a, b)) return;
    const key = `${a.id}|${b.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const s = scoreDuplicate(a, b, scoreOptions);
    if (s && s.score >= minScore) {
      out.push({ ...s, a: a.id, b: b.id });
      if (options.maxPairs !== undefined && out.length > options.maxPairs) throw new TooManyPairsError(options.maxPairs);
    }
  };
  for (const group of blocks.values()) {
    // Innerhalb eines Vornamens nur Paare mit gleichem oder ähnlichem
    // Nachnamen (inkl. Geburtsname/Varianten); Personen ohne Nachnamen mit allen.
    const bySurname = new Map<string, DupPerson[]>();
    const noSurname: DupPerson[] = [];
    for (const p of group) {
      const keys = prep(p).surnames.map((x) => x.key);
      if (!keys.length) noSurname.push(p);
      for (const k of keys) {
        const list = bySurname.get(k);
        if (list) list.push(p);
        else bySurname.set(k, [p]);
      }
    }
    const keys = [...bySurname.keys()];
    for (let i = 0; i < keys.length; i++) {
      const own = bySurname.get(keys[i])!;
      for (let x = 0; x < own.length; x++) {
        for (let y = x + 1; y < own.length; y++) consider(own[x], own[y]);
        yield;
      }
      for (let j = i + 1; j < keys.length; j++) {
        if (!similarKeys(keys[i], keys[j])) continue;
        for (const x of own) {
          for (const y of bySurname.get(keys[j])!) consider(x, y);
          yield;
        }
      }
      yield;
    }
    for (const x of noSurname) {
      for (const y of group) consider(x, y);
      yield;
    }
    yield;
  }
  const rank: Record<Confidence, number> = { high: 0, medium: 1, low: 2 };
  return out.sort((x, y) => rank[x.confidence] - rank[y.confidence] || y.score - x.score || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
}

export { fullName as relativeNameKey };
