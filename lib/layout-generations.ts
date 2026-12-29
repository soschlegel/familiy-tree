import { estimateBirthYears, GENERATION_YEARS, yearOf } from "./birth-estimate";
import { alphabeticalOrder, layerOrders, orderLayers, type LayerGraph } from "./layer-order";
import { placeLayers } from "./layer-place";
import { crossingCount, misleadingSpots, stackedPairs, type Misleading } from "./line-check";
import {
  indexTree,
  NODE_HEIGHT,
  NODE_WIDTH,
  type CardSide,
  type LayoutEdge,
  type LayoutNode,
  type LineRoute,
  type MarriageEvent,
  type ParentJunction,
  type TreeData,
  type TreePerson,
  type Waypoint,
} from "./tree-layout";
import { TimelineRouter, type TimelineNet } from "./timeline-lines";
import { HANDLE_OFFSET, HANDLE_TOP, JUNCTION_SIZE, layLanes, layoutLines, marriageAnchorX, type LineNet, type Point } from "./tree-lines";

/**
 * Generationen-Layout.
 *
 * Ersetzt die frühere Strang-Zerlegung, die von jeder elternlosen Person aus
 * nach unten lief. Die hatte zwei Schwächen, die sich nicht durch Umsortieren
 * beheben ließen:
 *
 * 1. Ein Ehepaar wurde getrennt, sobald BEIDE Partner eigene Eltern haben —
 *    einer landete im Strang seiner Eltern, der andere weit entfernt.
 * 2. Zusammengehörige Teile derselben Familie kamen in verschiedene Stränge
 *    und wurden von fremden Strängen auseinandergeschoben.
 *
 * Stattdessen wird jetzt jeder Person eine Generation zugewiesen (längster
 * Weg von einer elternlosen Person), Ehepaare werden auf dieselbe Generation
 * gezogen und innerhalb einer Generation so angeordnet, dass möglichst wenige
 * Linien kreuzen.
 */

const H_GAP = 40;
/**
 * Abstand zwischen zwei Kartenreihen. Er trägt: die Sammelschienen der
 * Abstammungslinien, die unter der Reihe geführten Ehe-Kanten samt Marker und
 * die Treffpunkte — auf so vielen Höhen, wie sich überlappende Linien brauchen
 * (layLanes in lib/tree-lines.ts). 112 reicht dafür mit Luft; vorher 130
 * plus 26px ungenutzte Knotenhöhe.
 */
const V_GAP = 112;
const CONNECTOR = 56;

/**
 * Platzbedarf einer Hochzeit auf dem Zeitstrahl (components/MarriageNode:
 * Bild bis 56px, darunter das Datum), gemessen ab ihrer linken oberen Ecke.
 */
export const EVENT_BOX = { width: 88, height: 84 } as const;
const EVENT_GAP = 6;
/** Zeitstrahl: Platz über und unter einem Kasten, damit eine Linie dort noch abbiegen kann. */
const LINE_ROOM = 32;

/**
 * Ein Kasten im Layout: eine Person, ein Ehepaar auf einer Doppelkarte — oder
 * ein Platzhalter.
 *
 * Platzhalter werden für Linien eingefügt, die mehr als eine Generation
 * überspannen. Das kommt vor, sobald jemand durch Heirat eine Ebene nach unten
 * gezogen wird: dann liegt ein Elternteil zwei Ebenen höher, und die Linie
 * müsste quer durch die Zeile dazwischen. Der Platzhalter belegt dort
 * Breite und hält so einen freien Korridor frei, durch den die Linie läuft,
 * ohne fremde Karten zu schneiden.
 */
type Unit = {
  id: string;
  person: TreePerson | null;
  partner: TreePerson | null;
  generation: number;
  order: number;
  x: number;
  dummy: boolean;
};

/**
 * Zeitstrahl: Abstand zweier Nachbarn, die auf verschiedener Höhe stehen. Gut
 * eine halbe Karte — die Linie in die Mitte der unteren läuft noch neben der
 * oberen vorbei, die aus der Mitte der oberen neben der unteren.
 */
const STAGGER = NODE_WIDTH / 2 + 20;

/** Breite des Korridors, den eine durchlaufende Linie beansprucht. */
const DUMMY_WIDTH = 24;

/** Zusätzlicher Abstand zwischen Familien, die nichts verbindet. */
const FAMILY_GAP = 40;

const unitWidth = (u: Unit) =>
  u.dummy ? DUMMY_WIDTH : u.partner ? NODE_WIDTH * 2 + CONNECTOR : NODE_WIDTH;

/** Ein Stück Linie zwischen zwei benachbarten Ebenen. */
type Segment = {
  upper: Unit;
  lower: Unit;
  /** Führt von einem Vorfahren der Bezugsperson zum nächsten. */
  lineage: boolean;
};

/**
 * Generation = längster Weg von einer elternlosen Person. Der längste (nicht
 * der kürzeste) Weg ist entscheidend: sonst rutschte ein Kind, das über einen
 * kurzen Zweig erreichbar ist, neben seine eigenen Großeltern.
 */
function computeGenerations(data: TreeData): Map<string, number> {
  const idx = indexTree(data);
  const gen = new Map<string, number>();
  const visiting = new Set<string>();

  const depth = (id: string): number => {
    const cached = gen.get(id);
    if (cached !== undefined) return cached;

    // Ringschluss-Absicherung. Zyklen werden beim Anlegen verhindert, aber ein
    // Layout darf daran nicht endlos laufen.
    if (visiting.has(id)) return 0;
    visiting.add(id);

    const parents = idx.parentsOf.get(id) ?? [];
    const value =
      parents.length === 0 ? 0 : Math.max(...parents.map(depth)) + 1;

    visiting.delete(id);
    gen.set(id, value);
    return value;
  };

  for (const p of data.persons) depth(p.id);

  /**
   * Geburtsjahre schlagen die Ahnenzahl.
   *
   * Die reine Abstammungstiefe verschiebt Zweige gegeneinander, sobald in
   * einem die Vorfahren tiefer erfasst sind als im anderen — wer viele
   * Generationen kennt, rutscht nach unten, obwohl er gleich alt ist. Wo
   * Geburtsjahre vorliegen, geben sie das ehrlichere Bild: Menschen ähnlichen
   * Jahrgangs gehören auf eine Ebene, unabhängig davon, wie weit die Ahnen
   * erforscht sind.
   */
  const estimates = estimateBirthYears(data, { first: "kin" });
  const years = new Map<string, number>();
  let known = 0;
  for (const p of data.persons) {
    const own = yearOf(p.birthDate);
    // Ohne Geburtsdatum geschätzt, statt auf der alten Ahnentiefe stehen zu
    // bleiben — die passt nicht zur neuen Skala und risse sie aus ihrer Familie.
    const year = own ?? estimates.get(p.id);
    if (own !== null) known++;
    if (year !== undefined) years.set(p.id, year);
  }
  if (known >= 2) {
    const reference = Math.min(...years.values());
    // Die Regeln unten korrigieren Ausreißer ohnehin.
    for (const [id, year] of years) gen.set(id, Math.round((year - reference) / GENERATION_YEARS));
  }

  // Geschwisterpaare vorbereiten: wer einen Elternteil teilt, gehört
  // derselben Generation an.
  const siblings: [string, string][] = [];
  for (const kids of idx.childrenOf.values()) {
    for (let i = 0; i < kids.length; i++) {
      for (let j = i + 1; j < kids.length; j++) {
        siblings.push([kids[i], kids[j]]);
      }
    }
  }

  /**
   * Drei Regeln gegeneinander ausgleichen, bis sich nichts mehr ändert:
   *
   * 1. Ehepartner stehen auf derselben Ebene.
   * 2. Geschwister stehen auf derselben Ebene.
   * 3. Ein Kind steht mindestens eine Ebene unter jedem Elternteil.
   *
   * Regel 2 ist der Grund für diese Schleife. Die reine Abstammungstiefe
   * verschiebt Zweige gegeneinander, sobald in einem die Vorfahren tiefer
   * erfasst sind als im anderen. Eine Ehe über diese Verschiebung hinweg zieht
   * dann einen Partner auf die Ebene des anderen — ohne Regel 2 bliebe dessen
   * Geschwister allein zurück, obwohl beide dieselben Eltern haben.
   *
   * Werte wachsen nur (Maximum), deshalb terminiert das normalerweise. Die
   * Obergrenze fängt widersprüchliche Daten ab, etwa wenn jemand mit einem
   * eigenen Nachfahren verheiratet ist — dann sind die Regeln nicht alle
   * gleichzeitig erfüllbar.
   */
  for (let round = 0; round < 20; round++) {
    let changed = false;

    const align = (a: string, b: string) => {
      const x = gen.get(a);
      const y = gen.get(b);
      if (x === undefined || y === undefined || x === y) return;
      const target = Math.max(x, y);
      gen.set(a, target);
      gen.set(b, target);
      changed = true;
    };

    for (const r of data.relationships) {
      if (r.type !== "PARTNER_OF") continue;
      align(r.fromPersonId, r.toPersonId);
    }

    for (const [a, b] of siblings) align(a, b);

    // Abstammung zuletzt: sie darf durch die Angleichung nicht verletzt werden.
    for (const p of data.persons) {
      const parents = idx.parentsOf.get(p.id) ?? [];
      if (parents.length === 0) continue;
      const lowest = Math.max(...parents.map((id) => gen.get(id) ?? 0));
      if ((gen.get(p.id) ?? 0) < lowest + 1) {
        gen.set(p.id, lowest + 1);
        changed = true;
      }
    }

    if (!changed) break;
  }

  // Leere Ebenen herausnehmen. Die Jahrgangsschätzung erzeugt Lücken, sobald
  // zwischen zwei Generationen mehr als ein Generationenabstand liegt — sonst
  // klaffte im Baum eine leere Zeile.
  const used = [...new Set(gen.values())].sort((a, b) => a - b);
  const compact = new Map(used.map((value, index) => [value, index]));
  for (const [id, value] of gen) gen.set(id, compact.get(value) ?? 0);

  return gen;
}

/** Vorgegebene Ebenen auf 0 … n verschieben; fehlende Personen auf Ebene 0. */
function normalizeGenerations(
  data: TreeData,
  given: Map<string, number>,
): Map<string, number> {
  const gen = new Map<string, number>();
  for (const p of data.persons) gen.set(p.id, given.get(p.id) ?? 0);
  const min = Math.min(0, ...gen.values());
  for (const [id, g] of gen) gen.set(id, g - min);
  return gen;
}

/**
 * Fasst Ehepaare zu einer Doppelkarte zusammen. Anders als früher wird dabei
 * NICHT verlangt, dass ein Partner elternlos ist: die Kanten werden ohnehin
 * aus den Beziehungsdaten abgeleitet und am Kasten verankert, also geht durch
 * das Zusammenfassen keine Verbindung zu den jeweiligen Eltern verloren.
 */
function buildUnits(
  data: TreeData,
  gen: Map<string, number>,
  mergeCouples = true,
): Unit[] {
  const idx = indexTree(data);
  const used = new Set<string>();
  const units: Unit[] = [];

  // Feste Reihenfolge, damit dasselbe Datenbild immer gleich aussieht.
  const ordered = [...data.persons].sort(
    (a, b) =>
      (gen.get(a.id) ?? 0) - (gen.get(b.id) ?? 0) ||
      (a.familyName ?? "").localeCompare(b.familyName ?? "") ||
      a.givenName.localeCompare(b.givenName),
  );

  for (const person of ordered) {
    if (used.has(person.id)) continue;
    used.add(person.id);

    const generation = gen.get(person.id) ?? 0;
    // Im Zeitstrahl wird nicht zusammengefasst: dort ergibt sich die Höhe aus
    // dem Geburtsjahr, und eine gemeinsame Karte zwänge beide Partner auf
    // dieselbe Höhe — auch bei Jahrzehnten Altersunterschied.
    const partnerId = mergeCouples
      ? (idx.partnersOf.get(person.id) ?? []).find(
          (pid) => !used.has(pid) && (gen.get(pid) ?? 0) === generation,
        )
      : undefined;
    if (partnerId) used.add(partnerId);

    units.push({
      id: person.id,
      person,
      partner: partnerId ? (idx.byId.get(partnerId) ?? null) : null,
      generation,
      order: 0,
      x: 0,
      dummy: false,
    });
  }

  return units;
}

/**
 * Kästen und Linienstücke als Nummern für lib/layer-order.ts. `couples`:
 * Ehepaare auf zwei getrennten Karten. Ihre Ehe-Linie läuft unter der Reihe
 * entlang und kreuzt alles, was dazwischen nach unten führt — ein gedachter
 * gemeinsamer Punkt in der Ebene darunter lässt sie mitzählen und holt die
 * beiden nebeneinander.
 */
function layerGraph(units: Unit[], segments: Segment[], couples: [Unit, Unit][]): LayerGraph {
  const number = new Map(units.map((u, i) => [u, i]));
  const layer = units.map((u) => u.generation);
  const space = units.map((u) => unitWidth(u) + H_GAP);
  // Widersprüchliche Daten: Kind auf oder über der Ebene der Eltern.
  const drawn = segments.filter(({ upper, lower }) => lower.generation === upper.generation + 1);
  const links = drawn.map(({ upper, lower }): [number, number] => [number.get(upper)!, number.get(lower)!]);
  const weight = drawn.map(linkWeight);
  for (const [a, b] of couples) {
    links.push([number.get(a)!, layer.length], [number.get(b)!, layer.length]);
    weight.push(1, 1);
    layer.push(a.generation + 1);
    space.push(0);
  }
  return { layer, links, space, weight };
}

/**
 * Weist die waagerechten Positionen zu — der Schritt, der Eltern über ihren
 * Kindern ausrichtet (Verfahren: lib/layer-place.ts). Ohne ihn träfe die
 * senkrechte Linie ins Kind irgendwo auf, womöglich unter einem ganz anderen
 * Kasten der Elterngeneration, und das Kind schiene zu diesem zu gehören. Die
 * Reihenfolge innerhalb einer Generation bleibt dabei erhalten.
 */
function placeHorizontally(
  byGeneration: Map<number, Unit[]>,
  units: Unit[],
  segments: Segment[],
  options: GenerationsOptions,
  { shifts, center }: Placing,
): void {
  /** Abstand der linken Kanten zweier Nachbarn. */
  const pitchOf = (left: Unit, right: Unit) =>
    left !== right && left.person && right.person && options.staggered?.(left.person, right.person) ? STAGGER : unitWidth(left) + H_GAP;
  const number = new Map(units.map((u, i) => [u, i]));
  const generations = [...byGeneration.keys()].sort((a, b) => a - b);
  center.x ??= placeLayers({
    layers: generations.map((g) => byGeneration.get(g)!.map((u) => number.get(u)!)),
    width: units.map(unitWidth),
    pitch: (a, b) => pitchOf(units[a], units[b]),
    links: segments.map(({ upper, lower }) => [number.get(upper)!, number.get(lower)!] as const),
    // Lange Linien sollen in ihrem Korridor gerade durchlaufen.
    weight: segments.map((s) => (s.upper.dummy && s.lower.dummy ? 8 : s.upper.dummy || s.lower.dummy ? 2 : 1) * linkWeight(s)),
    apart: FAMILY_GAP,
  });
  units.forEach((u, i) => (u.x = center.x![i] - unitWidth(u) / 2));

  // Einzelne Kästen zur Seite rücken; Nachbarn weichen nur so weit wie nötig.
  if (shifts.size > 0) {
    for (const layer of byGeneration.values()) {
      layer.forEach((u, i) => {
        const by = u.person ? (shifts.get(u.person.id) ?? shifts.get(u.partner?.id ?? "")) : undefined;
        if (!by) return;
        u.x += by;
        for (let k = i; by > 0 && k + 1 < layer.length; k++) layer[k + 1].x = Math.max(layer[k + 1].x, layer[k].x + pitchOf(layer[k], layer[k + 1]));
        for (let k = i; by < 0 && k > 0; k--) layer[k - 1].x = Math.min(layer[k - 1].x, layer[k].x - pitchOf(layer[k - 1], layer[k]));
      });
    }
  }

  const minX = units.reduce((least, u) => Math.min(least, u.x), Infinity);
  for (const u of units) u.x -= minX;
}

/** So viel wichtiger ist ein kurzer Weg auf den Ahnenlinien der Bezugsperson. */
const LINEAGE_PULL = 8;
const linkWeight = (s: Segment) => (s.lineage ? LINEAGE_PULL : 1);

/** Kennung der Ehe-Linie zwischen zwei Kästen, unabhängig von der Richtung. */
export const partnerEdgeId = (a: string, b: string) => `partner:${a < b ? `${a}-${b}` : `${b}-${a}`}`;

const pairKey = (source: Unit, target: Unit) => `${source.id}->${target.id}`;

/** Eltern-Kind-Beziehungen zwischen zwei Kästen, gebündelt zu einer Linie. */
type Pair = {
  source: Unit;
  target: Unit;
  from: Set<string>;
  to: Set<string>;
  via: Unit[];
};

/**
 * Auf welcher Karte des Kastens sitzen die beteiligten Personen? Bei einer
 * Doppelkarte muss die Linie an der richtigen Hälfte ansetzen — die Mitte
 * ist dort das Ehe-Verbindungsstück. Sind beide Partner beteiligt (ein Paar
 * als Eltern desselben Kindes), ist die Mitte dagegen genau richtig.
 */
function sideIn(unit: Unit, people: Iterable<string>): CardSide {
  if (!unit.partner || !unit.person) return "center";
  let self = false;
  let other = false;
  for (const id of people) {
    if (id === unit.person.id) self = true;
    if (id === unit.partner.id) other = true;
  }
  if (self && other) return "center";
  return other ? "right" : "left";
}

/** Waagerechte Stelle, an der eine Linie an dieser Seite des Kastens ansetzt. */
const sideX = (u: Unit, side: CardSide) =>
  side === "left"
    ? u.x + NODE_WIDTH / 2
    : side === "right"
      ? u.x + unitWidth(u) - NODE_WIDTH / 2
      : u.x + unitWidth(u) / 2;

/**
 * Wer steht auf der Doppelkarte links, wer rechts? Bisher entschied das
 * Alphabet — hatten beide Partner Eltern im Bild, kreuzten sich deren Linien
 * in der Hälfte der Fälle unmittelbar über der Karte. Jetzt steht jeder auf
 * der Seite, auf der seine eigenen Eltern (und Kinder aus anderen
 * Verbindungen) stehen; sonst dort, wo eine weitere Partnerschaft hinführt.
 * Ohne Unterschied bleibt die bisherige Ordnung.
 */
function orientCouples(units: Unit[], pairs: Iterable<Pair>, data: TreeData, unitOf: (personId: string) => Unit | undefined): void {
  type Links = { up: number[]; down: number[] };
  const links = new Map<string, Links>();
  const add = (id: string, dir: keyof Links, x: number) => {
    const l = links.get(id) ?? { up: [], down: [] };
    l[dir].push(x);
    links.set(id, l);
  };
  for (const p of pairs) {
    const above = p.via[p.via.length - 1] ?? p.source;
    const below = p.via[0] ?? p.target;
    if (p.target.partner && p.to.size === 1) add([...p.to][0], "up", above.x + unitWidth(above) / 2);
    if (p.source.partner && p.from.size === 1) add([...p.from][0], "down", below.x + unitWidth(below) / 2);
  }
  /** Zug zur Seite durch Partner auf anderen Karten: > 0 nach rechts. */
  const pull = new Map<string, number>();
  for (const r of data.relationships) {
    if (r.type !== "PARTNER_OF") continue;
    const a = unitOf(r.fromPersonId);
    const b = unitOf(r.toPersonId);
    if (!a || !b || a === b) continue;
    const dir = Math.sign(b.x - a.x);
    pull.set(r.fromPersonId, (pull.get(r.fromPersonId) ?? 0) + dir);
    pull.set(r.toPersonId, (pull.get(r.toPersonId) ?? 0) - dir);
  }
  for (const u of units) {
    if (!u.person || !u.partner) continue;
    const left = links.get(u.person.id);
    const right = links.get(u.partner.id);
    let balance = 0;
    for (const dir of ["up", "down"] as const) {
      for (const a of left?.[dir] ?? []) for (const b of right?.[dir] ?? []) balance += Math.sign(a - b);
    }
    if (balance === 0) balance = (pull.get(u.person.id) ?? 0) - (pull.get(u.partner.id) ?? 0);
    if (balance > 0) [u.person, u.partner] = [u.partner, u.person];
  }
}

export type GenerationsOptions = {
  mergeCouples?: boolean;
  /**
   * Fest vorgegebene Ebene je Person statt der Schätzung aus Abstammung und
   * Geburtsjahren — für die Fokus-Ansicht, deren Ebenen sich aus dem Abstand
   * zur Fokusperson ergeben. Personen ohne Eintrag landen auf Ebene 0.
   */
  generations?: Map<string, number>;
  /**
   * Dürfen sich diese beiden Nachbarn einer Reihe seitlich überdecken? Für den
   * Zeitstrahl, in dem sie auf verschiedener Höhe stehen können.
   */
  staggered?: (left: TreePerson, right: TreePerson) => boolean;
  /** Senkrechter Mindestabstand zwischen zwei Kartenreihen (Standard: V_GAP). */
  rowGap?: number;
  /**
   * Bezugsperson samt ihren Vorfahren: Ihre Verbindungen werden bevorzugt kurz
   * und gerade geführt, denn der Schalter „Linien“ färbt sie ein.
   */
  lineage?: ReadonlySet<string>;
  /**
   * Reihenfolge der Kästen: `best` (Standard) vergleicht mehrere an den
   * gezeichneten Linien, `quick` nimmt den ersten Vorschlag — für den
   * Zeitstrahl, der seine Linien selbst führt. `former` ist das frühere
   * Verfahren, nur als Vergleichsmaß für die Tests.
   */
  order?: "best" | "quick" | "former";
};

export type GenerationsLayout = {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  junctions: ParentJunction[];
};

/** Kästen, die nach dem Anordnen um so viele Pixel zur Seite rücken, je Person. */
type Shifts = ReadonlyMap<string, number>;

/** `center`: Lage der Kästen ohne Verschiebungen — einmal gerechnet, gilt sie für jeden Versuch mit derselben Reihenfolge. */
type Placing = { shifts: Shifts; center: { x?: Float64Array } };

/**
 * Bis zu so vielen Kästen (samt Korridoren) wird mit dem früheren Verfahren
 * verglichen. Darüber kostet allein das spürbar Zeit, und der Baum liegt
 * ohnehin bei einem Bruchteil von dessen Kreuzungen.
 */
export const COMPARE_LIMIT = 2000;
/** Bis zu so vielen Kästen wird überhaupt an den gezeichneten Linien nachgebessert, darüber gilt der erste Vorschlag. */
const JUDGE_LIMIT = 6000;
/** So viele Kreuzungen wiegt eine Stelle auf, die eine falsche Abstammung vortäuscht. */
const FAULT = 20;
/** So viele Pixel waagerechter Weg oder Breite des ganzen Baums wiegen eine Kreuzung auf. */
const WAY = 1500;
/** Ab so vielen Kästen werden täuschende Stellen nur noch beim besten Vorschlag aufgelöst. */
const MANY = 500;
/** So viele Verschiebungen werden je Layout höchstens einzeln probiert; bei vielen Kästen entsprechend weniger. */
const MAX_SHIFTS = 60;
const SHIFT_BUDGET = 8000;
/** Runden, in denen alle täuschenden Stellen auf einmal angegangen werden: Versatz und der wievielte Kasten rückt. */
const SPREAD: [by: number, choice: number][] = [[16, 0], [-16, 0], [28, 1], [-16, 2], [16, 3]];

/**
 * Generationen-Layout mit Gegenprobe: ausgelegt wird jeder Vorschlag für die
 * Reihenfolge der Kästen, auch der des früheren Verfahrens, und gemessen wird
 * an den gezeichneten Linien.
 *
 * - Nie mehr Kreuzungen als mit dem früheren Verfahren.
 * - Stellen, die eine falsche Abstammung vortäuschen (`misleadingSpots`), sind
 *   schwere Fehler; um sie aufzulösen, rücken einzelne Kästen zur Seite.
 * - Sonst gewinnt, was zusammen am wenigsten kostet: Kreuzungen und lange Wege.
 *   Bei Gleichstand der erste Vorschlag.
 */
export function layoutGenerations(data: TreeData, options: GenerationsOptions = {}): GenerationsLayout {
  const gen = options.generations
    ? normalizeGenerations(data, options.generations)
    : computeGenerations(data);
  const { units, segments, couples } = prepareUnits(data, gen, options);
  const graph = layerGraph(units, segments, couples);
  const arrange = (order: number[], placing: Placing = { shifts: new Map(), center: {} }) => arrangeUnits(data, gen, options, order, placing);
  // Früher zählten Ehe-Linien zwischen zwei Karten beim Ordnen nicht mit.
  const formerOrder = () => alphabeticalOrder(layerGraph(units, segments, []));
  if (options.order === "quick" || (units.length > JUDGE_LIMIT && options.order !== "former")) return arrange(orderLayers(graph));

  type Judged = { order: number[]; layout: GenerationsLayout; placing: Placing; crossings: number; ways: number; width: number; faults: number; spots: Misleading[] };
  const judge = (order: number[], placing: Placing = { shifts: new Map(), center: {} }): Judged => {
    const layout = arrange(order, placing);
    const lines = layoutLines(layout);
    const spots = misleadingSpots(lines, layout.junctions);
    const ways = lines.reduce((sum, { points }) => sum + Math.abs(points[0][0] - points[points.length - 1][0]), 0);
    // Der Baum beginnt bei 0.
    const width = layout.nodes.reduce((most, n) => Math.max(most, n.x + NODE_WIDTH), 0);
    return { order, layout, placing, crossings: crossingCount(lines), ways, width, faults: spots.length + stackedPairs(lines).length, spots };
  };
  /** Dieselbe Reihenfolge, einzelne Kästen anders gerückt. */
  const nudge = (j: Judged, shifts: Shifts) => judge(j.order, { shifts, center: j.placing.center });
  const cost = (j: Judged) => j.crossings + (j.ways + j.width) / WAY + FAULT * j.faults;

  const judged: Judged[] = [];
  const seen = new Set<string>();
  for (const order of options.order === "former" ? [] : layerOrders(graph)) {
    // Zahlen gedachter Punkte (Ehepaare) am Ende spielen keine Rolle.
    const key = order.slice(0, units.length).join();
    if (seen.has(key)) continue;
    seen.add(key);
    judged.push(judge(order));
  }

  /** Mehr Kreuzungen darf kein Ergebnis haben. */
  let limit = Infinity;
  /**
   * Alle täuschenden Stellen auf einmal angehen. Danach bleiben nur die
   * Verschiebungen, die ihre Stelle aufgelöst und keine neue geschaffen haben.
   */
  const spread = (from: Judged): Judged => {
    let current = from;
    for (const [by, choice] of SPREAD) {
      if (current.spots.length === 0) break;
      const moves = new Map<string, string[]>();
      const taken = new Set<string>();
      for (const { id, movable } of current.spots) {
        const cards = movable[choice % movable.length];
        if (cards.some((c) => taken.has(c))) continue;
        for (const c of cards) taken.add(c);
        moves.set(id, cards);
      }
      const attempt = (keep: (cards: string[]) => boolean) => {
        const shifts = new Map(current.placing.shifts);
        for (const cards of moves.values()) if (keep(cards)) for (const id of cards) shifts.set(id, (shifts.get(id) ?? 0) + by);
        return nudge(current, shifts);
      };
      const all = attempt(() => true);
      const involved = new Set(all.spots.flatMap((s) => s.movable.flat()));
      const better = all.spots.length === 0 ? all : attempt((cards) => !cards.some((id) => involved.has(id)));
      for (const next of [all, better]) if (next.crossings <= limit && cost(next) < cost(current)) current = next;
    }
    return current;
  };

  const allowance = Math.min(MAX_SHIFTS, Math.floor(SHIFT_BUDGET / units.length));
  let tries = allowance;
  /** Kästen rücken, solange das täuschende Stellen auflöst — möglichst ohne neue Kreuzung. */
  const straighten = (from: Judged): Judged => {
    let current = from;
    const hopeless = new Set<string>();
    /** Schon probiert, seit sich zuletzt etwas gebessert hat: Viele Stellen betreffen dieselben Kästen. */
    const tried = new Set<string>();
    for (;;) {
      const spot = current.spots.find((s) => !hopeless.has(s.id));
      if (!spot) return current;
      let better: Judged | null = null;
      search: for (const cards of spot.movable) {
        for (const by of [16, -16, 28, -28]) {
          const key = `${cards.join()}|${by}`;
          if (tried.has(key)) continue;
          tried.add(key);
          if (tries-- <= 0) return better ?? current;
          const shifts = new Map(current.placing.shifts);
          for (const id of cards) shifts.set(id, (shifts.get(id) ?? 0) + by);
          const next = nudge(current, shifts);
          if (next.faults >= current.faults || next.crossings > limit || cost(next) >= cost(better ?? current)) continue;
          better = next;
          if (next.crossings <= current.crossings) break search;
        }
      }
      if (better) {
        current = better;
        tried.clear();
      } else hopeless.add(spot.id);
    }
  };

  // Vergleichsmaß ist das frühere Verfahren ohne täuschende Stellen: Liegen
  // zwei Linien aufeinander, verdecken sie Kreuzungen, die dann nicht zählen.
  if (options.order === "former" || units.length <= COMPARE_LIMIT) {
    const drafted = judge(formerOrder());
    const former = units.length > MANY ? drafted : straighten(spread(drafted));
    if (options.order === "former") return former.layout;
    limit = former.crossings;
    judged.push(former);
    tries = allowance;
  }

  /** Kosten, wenn sich alle täuschenden Stellen auflösen ließen. */
  const atBest = (j: Judged) => cost(j) - FAULT * j.faults;
  let best: Judged | null = null;
  for (const candidate of judged.filter((j) => j.crossings <= limit).sort((a, b) => atBest(a) - atBest(b))) {
    if (best && atBest(candidate) >= cost(best)) break;
    const j = straighten(spread(candidate));
    if (!best || cost(j) < cost(best)) best = j;
    if (best.faults === 0 || units.length > MANY) break;
  }
  return best!.layout;
}

/** Kästen, Eltern-Kind-Paare und Korridore — vor jedem Anordnen frisch, denn das verändert sie. */
function prepareUnits(data: TreeData, gen: Map<string, number>, options: GenerationsOptions) {
  const realUnits = buildUnits(data, gen, options.mergeCouples ?? true);

  const anchorOf = new Map<string, string>();
  const unitById = new Map<string, Unit>();
  for (const u of realUnits) {
    unitById.set(u.id, u);
    anchorOf.set(u.person!.id, u.id);
    if (u.partner) anchorOf.set(u.partner.id, u.id);
  }

  /**
   * Eltern-Kind-Beziehungen je Kastenpaar bündeln: erst wenn alle beteiligten
   * Personen bekannt sind, lässt sich bestimmen, an welcher Kartenhälfte die
   * Linie ansetzen muss.
   */
  const pairs = new Map<string, Pair>();

  for (const r of data.relationships) {
    if (r.type !== "PARENT_OF") continue;
    const source = unitById.get(anchorOf.get(r.fromPersonId) ?? "");
    const target = unitById.get(anchorOf.get(r.toPersonId) ?? "");
    if (!source || !target || source.id === target.id) continue;

    const key = pairKey(source, target);
    let pair = pairs.get(key);
    if (!pair) {
      pair = { source, target, from: new Set(), to: new Set(), via: [] };
      pairs.set(key, pair);
    }
    pair.from.add(r.fromPersonId);
    pair.to.add(r.toPersonId);
  }

  // Platzhalter für Linien über mehrere Ebenen. Sie nehmen am Sortieren und
  // Positionieren teil wie echte Kästen und halten so einen freien Korridor.
  const units: Unit[] = [...realUnits];
  const segments: Segment[] = [];

  const { lineage: ancestors } = options;
  const among = (ids: Set<string>) => ancestors !== undefined && [...ids].some((id) => ancestors.has(id));

  for (const pair of pairs.values()) {
    const from = pair.source.generation;
    const to = pair.target.generation;
    const lineage = among(pair.from) && among(pair.to);

    if (to - from <= 1) {
      segments.push({ upper: pair.source, lower: pair.target, lineage });
      continue;
    }

    let previous = pair.source;
    for (let g = from + 1; g < to; g++) {
      const dummy: Unit = {
        id: `via:${pair.source.id}->${pair.target.id}@${g}`,
        person: null,
        partner: null,
        generation: g,
        order: 0,
        x: 0,
        dummy: true,
      };
      units.push(dummy);
      pair.via.push(dummy);
      segments.push({ upper: previous, lower: dummy, lineage });
      previous = dummy;
    }
    segments.push({ upper: previous, lower: pair.target, lineage });
  }

  const couples: [Unit, Unit][] = [];
  for (const r of data.relationships) {
    if (r.type !== "PARTNER_OF") continue;
    const a = unitById.get(anchorOf.get(r.fromPersonId) ?? "");
    const b = unitById.get(anchorOf.get(r.toPersonId) ?? "");
    if (a && b && a !== b && a.generation === b.generation) couples.push([a, b]);
  }
  return { realUnits, units, segments, couples, pairs, anchorOf, unitById };
}

/** Legt den Baum mit dieser Reihenfolge der Kästen aus und führt seine Linien. */
function arrangeUnits(
  data: TreeData,
  gen: Map<string, number>,
  options: GenerationsOptions,
  order: number[],
  placing: Placing,
): GenerationsLayout {
  const idx = indexTree(data);
  const { realUnits, units, segments, pairs, anchorOf, unitById } = prepareUnits(data, gen, options);
  units.forEach((u, i) => (u.order = order[i]));

  const byGeneration = new Map<number, Unit[]>();
  for (const u of units) {
    const list = byGeneration.get(u.generation);
    if (list) list.push(u);
    else byGeneration.set(u.generation, [u]);
  }
  for (const layer of byGeneration.values()) {
    layer.sort((a, b) => a.order - b.order);
  }

  placeHorizontally(byGeneration, units, segments, options, placing);

  // Seiten der Partner erst jetzt festlegen: dafür müssen die Eltern stehen.
  // Ein Kasten heißt wie seine linke Person, danach also neu verankern.
  orientCouples(realUnits, pairs.values(), data, (id) => unitById.get(anchorOf.get(id) ?? ""));
  unitById.clear();
  for (const u of realUnits) {
    u.id = u.person!.id;
    unitById.set(u.id, u);
    anchorOf.set(u.person!.id, u.id);
    if (u.partner) anchorOf.set(u.partner.id, u.id);
  }

  const bundled = [...pairs.values()];
  pairs.clear();
  for (const pair of bundled) pairs.set(pairKey(pair.source, pair.target), pair);

  const marriageByPair = new Map<string, (typeof data.relationships)[number]>();
  for (const r of data.relationships) {
    if (r.type !== "PARTNER_OF") continue;
    const [a, b] =
      r.fromPersonId < r.toPersonId
        ? [r.fromPersonId, r.toPersonId]
        : [r.toPersonId, r.fromPersonId];
    marriageByPair.set(`${a}|${b}`, r);
  }

  // Doppelkarten, von deren Mitte (dem Ehe-Verbindungsstück) Kinder ausgehen.
  const centered = new Set<Unit>();
  for (const pair of pairs.values()) if (sideIn(pair.source, pair.from) === "center") centered.add(pair.source);

  // Platzhalter sind reine Layout-Hilfen und werden nicht gezeichnet.
  const nodes: LayoutNode[] = realUnits.map((u) => {
    const person = u.person!;
    let marriage: LayoutNode["marriage"] = null;
    if (u.partner) {
      const [a, b] =
        person.id < u.partner.id
          ? [person.id, u.partner.id]
          : [u.partner.id, person.id];
      const rel = marriageByPair.get(`${a}|${b}`);
      if (rel) {
        marriage = {
          relationshipId: rel.id,
          personId: rel.fromPersonId,
          date: rel.startDate,
          endDate: rel.endDate,
          datePrecision: rel.startDatePrecision,
          dateQualifier: rel.startDateQualifier,
          dateTo: rel.startDateTo ?? null,
          dateToPrecision: rel.startDateToPrecision,
          subtype: rel.subtype,
          primaryMediaId: rel.primaryMediaId,
        };
      }
    }

    return {
      person,
      partner: u.partner,
      x: u.x,
      // Die Höhe der Reihe steht erst fest, wenn die Linien geführt sind.
      y: 0,
      marriage,
      hasDescendants:
        u.partner ? centered.has(u) : (idx.childrenOf.get(person.id)?.length ?? 0) > 0,
    };
  });

  const edges: LayoutEdge[] = [];
  const seen = new Set<string>();

  for (const pair of pairs.values()) {
    edges.push({
      id: `parent:${pair.source.id}->${pair.target.id}`,
      sourceId: pair.source.id,
      targetId: pair.target.id,
      kind: "parent",
      sourceSide: sideIn(pair.source, pair.from),
      targetSide: sideIn(pair.target, pair.to),
    });
  }

  for (const r of data.relationships) {
    if (r.type === "PARENT_OF") continue;
    const source = anchorOf.get(r.fromPersonId);
    const target = anchorOf.get(r.toPersonId);
    if (!source || !target || source === target) continue;

    {
      const [a, b] = source < target ? [source, target] : [target, source];
      const id = partnerEdgeId(a, b);
      if (seen.has(id)) continue;
      seen.add(id);
      edges.push({
        id,
        sourceId: a,
        targetId: b,
        kind: "partner",
        // Die Linie beginnt unter der Person, die die Ehe eingeht — nicht unter ihrem anderen Partner.
        sourceSide: sideIn(unitById.get(a)!, a === source ? [r.fromPersonId] : [r.toPersonId]),
        targetSide: sideIn(unitById.get(b)!, a === source ? [r.toPersonId] : [r.fromPersonId]),
        marriage: {
          relationshipId: r.id,
          personId: r.fromPersonId,
          date: r.startDate,
          endDate: r.endDate,
          datePrecision: r.startDatePrecision,
          dateQualifier: r.startDateQualifier,
          dateTo: r.startDateTo ?? null,
          dateToPrecision: r.startDateToPrecision,
          subtype: r.subtype,
          primaryMediaId: r.primaryMediaId,
        },
      });
    }
  }

  const junctions = buildJunctions(data, realUnits, anchorOf);

  // Kanten entfernen, die ein Treffpunkt ersetzt: sonst liefe zusätzlich zur
  // Gabelung noch je eine Einzellinie von jedem Elternteil zu jedem Kind.
  const superseded = new Set<string>();
  for (const j of junctions) {
    for (const parent of j.parentUnitIds) {
      for (const child of j.childUnitIds) {
        superseded.add(`parent:${parent}->${child}`);
      }
    }
  }

  const drawn = edges.filter((e) => !superseded.has(e.id));
  const rowY = routeLines({ edges: drawn, junctions, pairs, unitById, rowGap: options.rowGap ?? V_GAP });
  realUnits.forEach((u, i) => (nodes[i].y = rowY(u.generation)));
  return { nodes, edges: drawn, junctions };
}

/**
 * Höhe aller waagerechten Stücke festlegen — je Zwischenraum gemeinsam für
 * Abstammungslinien, Treffpunkte und Ehe-Linien (layLanes), damit sie sich
 * möglichst nicht kreuzen und nie aufeinanderliegen. Wo viele Linien
 * nebeneinander laufen, wächst der Zwischenraum, statt sie zusammenzudrängen.
 * Trägt die Höhen in Kanten und Treffpunkte ein; Ergebnis ist die Oberkante
 * jeder Kartenreihe.
 */
function routeLines({
  edges,
  junctions,
  pairs,
  unitById,
  rowGap,
}: {
  edges: LayoutEdge[];
  junctions: ParentJunction[];
  pairs: Map<string, Pair>;
  unitById: Map<string, Unit>;
  rowGap: number;
}): (row: number) => number {
  const gaps = new Map<number, Map<string, LineNet>>();
  const apply: ((dropOf: (gap: number, key: string) => number) => void)[] = [];
  const rows: number[] = [];
  const netOf = (gap: number, key: string): LineNet => {
    const nets = gaps.get(gap) ?? new Map<string, LineNet>();
    gaps.set(gap, nets);
    const net = nets.get(key) ?? { key, up: [], down: [] };
    nets.set(key, net);
    return net;
  };
  // Die Höhe folgt, sobald alle Reihen stehen.
  const corridor = (v: Unit): Waypoint => {
    const point = { x: v.x + DUMMY_WIDTH / 2, y: 0 };
    apply.push(() => (point.y = rows[v.generation] + NODE_HEIGHT / 2));
    return point;
  };
  const cx = (v: Unit) => v.x + DUMMY_WIDTH / 2;

  /**
   * Linie von (x, Reihe) durch Korridore bis zum Ziel. `key` ist das Netz des
   * ersten Stücks, `hub` das des Treffpunkts, falls sie dort beginnt oder endet.
   */
  const route = (key: string, x: number, row: number, via: Unit[], endX: number, hub?: { key: string; at: "start" | "end" }): LineRoute => {
    const result: LineRoute = { waypoints: via.map(corridor) };
    const stops = [...via.map(cx), endX];
    let fromX = x;
    stops.forEach((toX, i) => {
      const last = i === stops.length - 1;
      const atEnd = last && hub?.at === "end";
      const netKey = atEnd ? hub.key : i === 0 ? key : via[i - 1].id;
      const gap = row + i;
      const net = netOf(gap, netKey);
      if (!(i === 0 && hub?.at === "start")) net.up.push(fromX);
      if (!atEnd) net.down.push(toX);
      apply.push((dropOf) => {
        const drop = dropOf(gap, netKey);
        if (i === 0) result.drop = drop;
        else result.waypoints![i - 1].drop = drop;
      });
      fromX = toX;
    });
    return result;
  };

  for (const e of edges) {
    const source = unitById.get(e.sourceId)!;
    const target = unitById.get(e.targetId)!;
    if (e.kind === "partner") {
      // Verläuft unter der tiefer stehenden der beiden Karten.
      const gap = Math.max(source.generation, target.generation);
      const key = e.id;
      const a = marriageAnchorX(source.x, unitWidth(source), "source", e.sourceSide);
      const b = marriageAnchorX(target.x, unitWidth(target), "target", e.targetSide);
      Object.assign(netOf(gap, key), { up: [a, b], marriage: true });
      apply.push((dropOf) => (e.drop = dropOf(gap, key)));
      continue;
    }
    // Widersprüchliche Daten (Kind auf oder über der Ebene der Eltern): Linie wie bisher.
    if (target.generation <= source.generation) continue;
    const via = pairs.get(e.id.slice("parent:".length))?.via ?? [];
    const side = e.sourceSide ?? "center";
    const result = route(`${source.id}:${side}`, sideX(source, side), source.generation, via, sideX(target, e.targetSide ?? "center"));
    // Erst übernehmen, wenn die Höhen feststehen.
    apply.push(() => Object.assign(e, result));
  }

  for (const j of junctions) {
    const parents = j.parentUnitIds.map((id) => unitById.get(id)!);
    const children = j.childUnitIds.map((id) => unitById.get(id)!);
    const row = Math.max(...parents.map((u) => u.generation));
    if (Math.min(...children.map((u) => u.generation)) <= row) continue;
    const viaOf = (p: Unit, c: Unit) => pairs.get(pairKey(p, c))?.via ?? [];
    // Alles trifft sich auf EINER Höhe unter der tieferen Elternreihe.
    netOf(row, j.id).mid = j.x;
    j.parentRoutes = {};
    j.childRoutes = {};
    for (const p of parents) {
      const via = viaOf(p, children[0]).filter((v) => v.generation <= row);
      j.parentRoutes[p.id] = route(`${j.id}<${p.id}`, sideX(p, j.parentSides?.[p.id] ?? "center"), p.generation, via, j.x, { key: j.id, at: "end" });
    }
    const lowest = parents.find((u) => u.generation === row)!;
    for (const c of children) {
      const via = viaOf(lowest, c);
      j.childRoutes[c.id] = route(j.id, j.x, row, via, sideX(c, j.childSides?.[c.id] ?? "center"), { key: j.id, at: "start" });
    }
    apply.push((dropOf) => {
      const drop = dropOf(row, j.id);
      j.y = rows[row] + NODE_HEIGHT + HANDLE_OFFSET + drop - JUNCTION_SIZE / 2;
      // Die Linien zu den Kindern beginnen unter dem Punkt, laufen aber auf seiner Höhe.
      for (const r of Object.values(j.childRoutes!)) r.drop = -JUNCTION_SIZE / 2;
    });
  }

  const last = [...unitById.values()].reduce((most, u) => Math.max(most, u.generation), 0);
  const drops = new Map<number, Map<string, number>>();
  let y = 0;
  for (let row = 0; row <= last; row++) {
    rows.push(y);
    const lanes = layLanes([...(gaps.get(row)?.values() ?? [])], rowGap);
    drops.set(row, lanes.drops);
    y += NODE_HEIGHT + lanes.gap;
  }
  for (const run of apply) run((gap, key) => drops.get(gap)!.get(key)!);
  return (row) => rows[row];
}

/**
 * Elternpaare, die auf zwei getrennten Karten sitzen (im Zeitstrahl immer,
 * sonst bei Wiederheirat), bekommen einen Treffpunkt. Ohne ihn zöge jeder
 * Elternteil einzeln zu jedem Kind — bei zwei Eltern und zwei Kindern also
 * vier Linien statt einer Gabelung.
 */
function buildJunctions(
  data: TreeData,
  units: Unit[],
  anchorOf: Map<string, string>,
): ParentJunction[] {
  const unitById = new Map(units.map((u) => [u.id, u]));

  // Kinder nach ihrem Elternpaar gruppieren.
  const parentsOf = new Map<string, string[]>();
  for (const r of data.relationships) {
    if (r.type !== "PARENT_OF") continue;
    const list = parentsOf.get(r.toPersonId);
    if (list) list.push(r.fromPersonId);
    else parentsOf.set(r.toPersonId, [r.fromPersonId]);
  }

  const groups = new Map<string, { parents: string[]; children: string[] }>();
  for (const [child, parents] of parentsOf) {
    if (parents.length < 2) continue;

    const unitIds = [...new Set(parents.map((p) => anchorOf.get(p)!))];
    // Sitzen beide Eltern auf derselben Doppelkarte, ist der Ehe-Marker
    // bereits der Treffpunkt — dann braucht es keinen zusätzlichen.
    if (unitIds.length < 2) continue;

    const key = [...parents].sort().join("|");
    const group = groups.get(key);
    if (group) group.children.push(child);
    else groups.set(key, { parents, children: [child] });
  }

  const junctions: ParentJunction[] = [];

  for (const [key, group] of groups) {
    const parentUnits = [
      ...new Set(group.parents.map((p) => anchorOf.get(p)!)),
    ]
      .map((id) => unitById.get(id))
      .filter((u): u is Unit => Boolean(u));
    const childUnits = [
      ...new Set(group.children.map((c) => anchorOf.get(c)!)),
    ]
      .map((id) => unitById.get(id))
      .filter((u): u is Unit => Boolean(u));

    if (parentUnits.length < 2 || childUnits.length === 0) continue;

    const sides = (list: Unit[], people: string[]) =>
      Object.fromEntries(list.map((u) => [u.id, sideIn(u, people)]));
    const parentSides = sides(parentUnits, group.parents);
    const childSides = sides(childUnits, group.children);

    junctions.push({
      id: `junction:${key}`,
      // Über der Mitte der Kinder: die Elternlinien laufen dort zusammen und
      // gehen ohne Umweg nach unten weiter.
      x: childUnits.reduce((sum, u) => sum + sideX(u, childSides[u.id]), 0) / childUnits.length,
      // Auf der Höhe des waagerechten Stücks (routeLines).
      y: 0,
      parentUnitIds: parentUnits.map((u) => u.id),
      childUnitIds: childUnits.map((u) => u.id),
      parentSides,
      childSides,
    });
  }

  return junctions;
}

// --- Zeitstrahl-Ansicht -----------------------------------------------------

// Höhe je Jahr. Großzügig, damit Personen ähnlichen Jahrgangs nicht auf
// derselben Höhe landen und sich in die Breite ausweichen müssen — der
// Zeitstrahl wird dadurch höher statt breiter, was beim Blättern angenehmer
// ist als ein weit auseinandergezogenes Bild.
const PX_PER_YEAR = 30;
const TIMELINE_TOP = 60;

/**
 * Zeitliche Ansicht: die Höhe ergibt sich aus dem Jahr, nicht aus der
 * Generation. Die waagerechte Position wird aus der Generationenansicht
 * übernommen — so bleiben Familienstränge als Spalten beieinander, statt dass
 * Verwandte quer über die Fläche verstreut werden.
 *
 * Wer kein Geburtsdatum hat, steht auf seinem geschätzten Jahr
 * (lib/birth-estimate.ts) und ist als geschätzt gekennzeichnet (`estimated`).
 * Nur wer gar keinen Anhaltspunkt hat, kommt in ein eigenes Band unterhalb der
 * Achse; die Jahre laufen dort nicht weiter.
 */
export function layoutTimeline(data: TreeData, { lineage }: Pick<GenerationsOptions, "lineage"> = {}) {
  // Ohne Zusammenfassen der Ehepaare: auf einer Zeitachse bestimmt das
  // Geburtsjahr die Höhe, und eine gemeinsame Karte zwänge beide Partner auf
  // dieselbe — bei Norbert (*1962) und Petra (*1967) sichtbar falsch. Die Ehe
  // erscheint hier ohnehin als eigener Knoten an ihrem Datum.
  const idx = indexTree(data);

  const estimates = estimateBirthYears(data);
  const yearFor = (p: TreePerson) => yearOf(p.birthDate) ?? estimates.get(p.id) ?? null;
  const years = data.persons.map(yearFor).filter((y): y is number => y !== null);

  const marriageYears = data.relationships
    .filter((r) => r.type === "PARTNER_OF")
    .map((r) => yearOf(r.startDate))
    .filter((y): y is number => y !== null);

  const allYears = [...years, ...marriageYears];
  // Ohne ein einziges Jahr bleibt die Achse leer.
  const minYear = allYears.reduce((a, b) => Math.min(a, b), Infinity);
  const maxYear = allYears.reduce((a, b) => Math.max(a, b), -Infinity);

  /**
   * Jahre ohne Einträge zusammenstauchen.
   *
   * Eine gleichmäßige Skala verschwendet den Platz dort, wo nichts passiert:
   * zwischen einer Urgroßmutter und ihren Enkeln liegen leicht vierzig leere
   * Jahre, die den Zeitstrahl in die Länge ziehen, ohne etwas zu zeigen.
   * Belegte Jahre behalten ihre volle Höhe, leere schrumpfen auf einen
   * Bruchteil — die zeitliche Reihenfolge bleibt dabei erhalten, nur die
   * Abstände sind nicht mehr streng maßstabsgetreu.
   */
  const occupied = new Set([...years, ...marriageYears]);
  const EMPTY_YEAR = 3;
  // Ein Jahr gilt als belegt, wenn in seiner Nähe etwas liegt: sonst würde
  // ein Eintrag hart an der Grenze zwischen zwei gestauchten Bereichen kleben.
  const isNear = (year: number) => {
    for (let d = -2; d <= 2; d++) if (occupied.has(year + d)) return true;
    return false;
  };

  const offsets = new Map<number, number>();
  let cursor = TIMELINE_TOP;
  for (let year = minYear; year <= maxYear; year++) {
    offsets.set(year, cursor);
    cursor += isNear(year) ? PX_PER_YEAR : EMPTY_YEAR;
  }

  const toY = (year: number) =>
    offsets.get(year) ??
    (year < minYear ? TIMELINE_TOP : cursor);

  // Wie weit zwei Karten senkrecht mindestens auseinander sein müssen, damit
  // sie übereinander stehen dürfen und eine Linie dazwischen Platz hat.
  const BAND = NODE_HEIGHT + LINE_ROOM;
  // Eine Ehe ohne Datum wird als Bogen unter den Karten gezeichnet: Überdeckten
  // sich die Partner, liefe er durch die untere Karte.
  const undatedCouples = new Set(data.relationships.filter((r) => r.type === "PARTNER_OF" && yearOf(r.startDate) === null).map((r) => partnerEdgeId(r.fromPersonId, r.toPersonId)));
  const base = layoutGenerations(data, {
    mergeCouples: false,
    order: "quick",
    lineage,
    staggered: (a, b) => {
      if (undatedCouples.has(partnerEdgeId(a.id, b.id))) return false;
      const [ya, yb] = [yearFor(a), yearFor(b)];
      return ya !== null && yb !== null && Math.abs(toY(ya) - toY(yb)) >= BAND;
    },
  });

  const bandY = cursor + NODE_HEIGHT + 140;

  const nodes: LayoutNode[] = [];
  const undated: LayoutNode[] = [];
  for (const node of base.nodes) {
    const year = yearFor(node.person);
    if (year === null) undated.push(node);
    else nodes.push({ ...node, y: toY(year), ...(estimates.has(node.person.id) ? { estimated: true } : {}) });
  }
  // Im Band stehen Verwandte wie in der Generationenansicht untereinander, die
  // Reihen beginnen für jede Familie oben.
  const bandRow = rowsWithinFamilies(undated, idx);
  undated.forEach((node, i) => (undated[i] = { ...node, y: bandY + bandRow(node) * (NODE_HEIGHT + V_GAP) }));

  nodes.push(...undated);

  /**
   * Waagerecht bleibt die Generationenansicht: Dort steht jeder bei seinen
   * Verwandten, in der Reihenfolge mit den wenigsten Kreuzungen, und in
   * übersprungenen Ebenen sind Korridore frei. Karten verschiedener
   * Generationen, deren Jahre nah beieinanderliegen, rücken auseinander — von
   * links nach rechts, jede nur so weit wie nötig.
   */
  const bands = new Map<number, LayoutNode[]>();
  for (const node of [...nodes].sort((a, b) => a.x - b.x || a.y - b.y)) {
    const band = Math.floor(node.y / BAND);
    for (let b = band - 1; b <= band + 1; b++) {
      for (const other of bands.get(b) ?? []) {
        if (Math.abs(other.y - node.y) < BAND) node.x = Math.max(node.x, other.x + NODE_WIDTH + H_GAP);
      }
    }
    const list = bands.get(band);
    if (list) list.push(node);
    else bands.set(band, [node]);
  }

  // Hochzeiten als eigene Ereignisse einsortieren.
  const nodeOf = new Map(nodes.map((n) => [n.person.id, n]));

  const events: MarriageEvent[] = [];
  for (const r of data.relationships) {
    if (r.type !== "PARTNER_OF" || !r.startDate) continue;
    const year = yearOf(r.startDate);
    if (year === null) continue;

    if (!nodeOf.has(r.fromPersonId) || !nodeOf.has(r.toPersonId)) continue;

    const a = idx.byId.get(r.fromPersonId);
    const b = idx.byId.get(r.toPersonId);

    events.push({
      id: `event:${r.id}`,
      relationshipId: r.id,
      date: r.startDate,
      datePrecision: r.startDatePrecision,
      dateQualifier: r.startDateQualifier,
      dateTo: r.startDateTo ?? null,
      dateToPrecision: r.startDateToPrecision,
      subtype: r.subtype,
      primaryMediaId: r.primaryMediaId,
      partnerAId: r.fromPersonId,
      partnerBId: r.toPersonId,
      anchorAId: r.fromPersonId,
      anchorBId: r.toPersonId,
      partnerNames: [a, b]
        .filter((p): p is TreePerson => Boolean(p))
        .map((p) => p.givenName)
        .join(" ♥ "),
    });
  }

  const { edges, junctions, eventPositions, eventRoutes } = routeTimeline(base, nodeOf, events, toY);

  const axis = {
    minYear,
    maxYear,
    toY,
    ticks: [] as { year: number; y: number }[],
    /** Band „ohne Datum“: Oberkante seiner Fläche und Anzahl der Personen darin; sonst null. */
    undated: undated.length > 0 ? { y: bandY - 70, count: undated.length } : null,
  };

  // Beschriftung alle 10 Jahre, auf glatte Jahrzehnte gerundet — nur so weit,
  // wie es Einträge gibt.
  for (let y = Math.ceil(minYear / 10) * 10; y <= maxYear; y += 10) axis.ticks.push({ year: y, y: toY(y) });
  if (axis.ticks.length === 0 && allYears.length > 0) axis.ticks.push({ year: minYear, y: toY(minYear) });

  return { nodes, edges, events, eventPositions, eventRoutes, axis, junctions };
}

/** Reihe jeder Karte innerhalb ihrer verbundenen Familie, gezählt ab deren oberster. */
function rowsWithinFamilies(nodes: LayoutNode[], idx: ReturnType<typeof indexTree>): (node: LayoutNode) => number {
  const byId = new Map(nodes.map((n) => [n.person.id, n]));
  const rows = new Map<LayoutNode, number>();
  for (const first of nodes) {
    if (rows.has(first)) continue;
    const family = [first];
    rows.set(first, 0);
    for (let i = 0; i < family.length; i++) {
      const { id } = family[i].person;
      for (const other of [idx.parentsOf, idx.childrenOf, idx.partnersOf].flatMap((m) => m.get(id) ?? [])) {
        const node = byId.get(other);
        if (!node || rows.has(node)) continue;
        rows.set(node, 0);
        family.push(node);
      }
    }
    const heights = [...new Set(family.map((n) => n.y))].sort((a, b) => a - b);
    for (const n of family) rows.set(n, heights.indexOf(n.y));
  }
  return (node) => rows.get(node) ?? 0;
}

/**
 * Linien und Hochzeiten des Zeitstrahls. Erst die Abstammung, dann suchen sich
 * die Hochzeiten einen Platz, an dem sie weder Karten noch Linien verdecken,
 * zuletzt laufen alle Linien noch einmal um die Hochzeiten herum.
 */
function routeTimeline(
  base: { edges: LayoutEdge[]; junctions: ParentJunction[] },
  nodeOf: Map<string, LayoutNode>,
  events: MarriageEvent[],
  toY: (year: number) => number,
) {
  const below = (id: string, x?: number) => {
    const n = nodeOf.get(id)!;
    return { id: `${id}:unten`, x: x ?? n.x + NODE_WIDTH / 2, y: n.y + NODE_HEIGHT + HANDLE_OFFSET };
  };
  const above = (id: string) => {
    const n = nodeOf.get(id)!;
    return { id: `${id}:oben`, x: n.x + NODE_WIDTH / 2, y: n.y - HANDLE_TOP };
  };
  const router = new TimelineRouter([...nodeOf.values()].map((n) => ({ x: n.x, y: n.y, w: NODE_WIDTH, h: NODE_HEIGHT + HANDLE_OFFSET - HANDLE_TOP })));

  // Netze: Kinder eines einzelnen Elternteils, Treffpunkte, Ehe-Linien ohne Datum.
  const nets: TimelineNet[] = [];
  const childrenOf = new Map<string, LayoutEdge[]>();
  const dated = new Set(events.map((ev) => partnerEdgeId(ev.anchorAId, ev.anchorBId)));
  for (const e of base.edges) {
    if (e.kind === "partner") {
      if (dated.has(e.id)) continue;
      const end = (id: string, at: "source" | "target") => below(id, marriageAnchorX(nodeOf.get(id)!.x, NODE_WIDTH, at));
      nets.push({ key: e.id, up: [end(e.sourceId, "source"), end(e.targetId, "target")], down: [], rigid: true });
      continue;
    }
    const list = childrenOf.get(e.sourceId);
    if (list) list.push(e);
    else childrenOf.set(e.sourceId, [e]);
  }
  for (const [id, list] of childrenOf) nets.push({ key: id, up: [below(id)], down: list.map((e) => above(e.targetId)) });
  for (const j of base.junctions) nets.push({ key: j.id, up: j.parentUnitIds.map((id) => below(id)), down: j.childUnitIds.map(above) });
  router.route(nets, 1);

  /**
   * Die Hochzeit steht auf ihrem Jahr zwischen den Partnern. Liegt dort schon
   * eine Karte, eine andere Hochzeit oder eine Linie, weicht sie seitlich aus;
   * nur wenn dort alles voll ist, auch senkrecht — das verfälscht die Zeitachse.
   */
  const eventPositions = new Map<string, { x: number; y: number }>();
  const eventNets: TimelineNet[] = [];
  for (const ev of events) {
    const wantedX = (nodeOf.get(ev.anchorAId)!.x + nodeOf.get(ev.anchorBId)!.x + NODE_WIDTH - EVENT_BOX.width) / 2;
    const wantedY = toY(yearOf(ev.date)!);
    let best = { x: wantedX, y: wantedY };
    let bestCost = Infinity;
    for (const dy of [0, 20, -20, 40, -40, 80, -80, 160, -160]) {
      // Senkrecht viermal so teuer wie seitlich; Gleichstand: der erste.
      if (4 * Math.abs(dy) >= bestCost) continue;
      for (let step = 0; step <= 60; step++) {
        const dx = (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 20;
        let cost = Math.abs(dx) + 4 * Math.abs(dy);
        if (cost >= bestCost) continue;
        const box = { x: wantedX + dx, y: wantedY + dy, w: EVENT_BOX.width, h: EVENT_BOX.height };
        if (router.blocked({ ...box, y: box.y - LINE_ROOM, h: box.h + 2 * LINE_ROOM }, EVENT_GAP)) continue;
        cost += 150 * router.linesThrough(box);
        if (cost < bestCost) [best, bestCost] = [{ x: box.x, y: box.y }, cost];
      }
    }
    eventPositions.set(ev.id, best);
    router.addBox({ ...best, w: EVENT_BOX.width, h: EVENT_BOX.height });
    eventNets.push({
      key: ev.id,
      up: [...new Set([ev.anchorAId, ev.anchorBId])].map((id) => below(id)),
      down: [{ id: ev.id, x: best.x + EVENT_BOX.width / 2, y: best.y }],
    });
  }
  router.route([...nets, ...eventNets]);

  // Wege in Kanten und Treffpunkte eintragen.
  const reversed = (points: Point[]) => [...points].reverse();
  const position = new Map<string, { net: TimelineNet; index: number }>();
  for (const net of nets) net.down.forEach((p, index) => position.set(`${net.key}>${p.id}`, { net, index }));
  const edges = base.edges.map(({ drop: _drop, waypoints: _way, ...e }): LayoutEdge => {
    if (e.kind === "partner") {
      const route = router.routes.get(e.id);
      const lowest = Math.max(below(e.sourceId).y, below(e.targetId).y);
      return route ? { ...e, drop: route.y - lowest } : e;
    }
    const route = router.routes.get(e.sourceId)!;
    const { index } = position.get(`${e.sourceId}>${e.targetId}:oben`)!;
    return { ...e, points: [...route.up[0], ...reversed(route.down[index])] };
  });
  const junctions = base.junctions.map(({ parentRoutes: _in, childRoutes: _out, ...j }): ParentJunction => {
    const route = router.routes.get(j.id)!;
    const wanted = route.down.reduce((sum, points) => sum + points.at(-1)![0], 0) / route.down.length;
    const x = router.junctionX(j.id, wanted);
    const turn: Point = [x, route.y];
    return {
      ...j,
      x,
      y: route.y - JUNCTION_SIZE / 2,
      parentRoutes: Object.fromEntries(j.parentUnitIds.map((id, i) => [id, { points: [...route.up[i], turn] }])),
      childRoutes: Object.fromEntries(j.childUnitIds.map((id, i) => [id, { points: [turn, ...reversed(route.down[i])] }])),
    };
  });
  const eventRoutes = new Map<string, LineRoute>();
  for (const net of eventNets) {
    const route = router.routes.get(net.key)!;
    net.up.forEach((p, i) => eventRoutes.set(`${net.key}:${p.id.slice(0, -":unten".length)}`, { points: [...route.up[i], ...reversed(route.down[0])] }));
  }
  return { edges, junctions, eventPositions, eventRoutes };
}
