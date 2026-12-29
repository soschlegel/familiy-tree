import { NODE_HEIGHT, NODE_WIDTH, type CardSide, type LayoutEdge, type LayoutNode, type LineRoute, type MarriageEvent, type ParentJunction } from "./tree-layout";

/**
 * Linienführung im Stammbaum: wo die waagerechten Stücke zwischen zwei
 * Kartenreihen liegen (`layLanes`), welche Ecken eine Abstammungslinie hat
 * (`parentLinePoints`, gezeichnet von components/ParentEdge.tsx) und alle
 * Linien eines Layouts als Streckenzüge (`layoutLines`) — daran wird gemessen
 * (lib/line-check.ts), im Layout selbst wie in den Tests.
 */

export type Point = [number, number];

/** Oberstes waagerechtes Stück unter der Karte (darüber steht der Verwandtschaftsbegriff). */
export const BUS_DROP = 34;
/** Ehe-Linien tragen in der Mitte einen Marker und bleiben deshalb etwas tiefer. */
export const MARRIAGE_DROP = 54;
/** Freier Rand über der nächsten Kartenreihe („▲ Vorfahren“, „Im Fokus“). */
const BUS_BOTTOM = 16;
/** Höhenversatz zwischen zwei waagerechten Stücken, wenn Platz ist … */
const LANE_STEP = 20;
/** … und mindestens; darunter kann das Auge einer einzelnen Linie nicht mehr folgen. */
const MIN_LANE_STEP = 12;
/** Waagerechter Mindestabstand zweier Linien, die sich eine Höhe teilen. */
const SHARE_GAP = 24;

/**
 * Alles, was in EINEM Zwischenraum zusammengehört: von oben kommende
 * Senkrechte (`up`), nach unten abgehende (`down`) und das waagerechte Stück,
 * das sie verbindet. Geschwister teilen sich das Netz ihrer Eltern.
 */
export type LineNet = {
  key: string;
  up: number[];
  down: number[];
  /** Treffpunkt auf dem waagerechten Stück, ohne eigene Senkrechte. */
  mid?: number;
  marriage?: boolean;
};

/**
 * Höhe der waagerechten Stücke in einem Zwischenraum (Abstand unter der
 * oberen Kartenreihe, je Netz).
 *
 * Ob sich zwei Linien kreuzen, hängt oft nur davon ab, welche der beiden
 * waagerecht ÜBER der anderen läuft. Früher bekam jeder Elternteil reihum eine
 * von vier Spuren — unabhängig davon, wohin seine Linie führt. Jetzt wird die
 * Reihenfolge mit den wenigsten Kreuzungen gesucht; waagerechte Stücke, die
 * sich überlappen, liegen nie auf gleicher Höhe.
 *
 * `gap` ist der Mindestabstand der Reihen. Reicht er für die nötigen Höhen
 * nicht, nennt das Ergebnis einen größeren.
 */
export function layLanes(nets: LineNet[], gap: number): { drops: Map<string, number>; gap: number } {
  const items = nets.map((n) => {
    const xs = [...n.up, ...n.down, ...(n.mid === undefined ? [] : [n.mid])];
    return { ...n, up: [...new Set(n.up)], down: [...new Set(n.down)], lo: Math.min(...xs), hi: Math.max(...xs) };
  });
  type Item = (typeof items)[number];
  const inside = (xs: number[], o: Item) => {
    let count = 0;
    for (const x of xs) if (x > o.lo + 0.5 && x < o.hi - 0.5) count++;
    return count;
  };
  /** Senkrechte, die aufeinanderlägen und wie EINE Linie aussähen — etwas schlimmer als eine Kreuzung. */
  const merged = (a: Item, b: Item) => a.down.some((x) => b.up.some((y) => Math.abs(x - y) < 4));
  /** Kreuzungen, wenn a oben und b darunter läuft. */
  const cost = (a: Item, b: Item) => inside(b.up, a) + inside(a.down, b) + (merged(a, b) ? 3 : 0);
  const touches = (a: Item, b: Item) => a.lo < b.hi + SHARE_GAP && b.lo < a.hi + SHARE_GAP;

  // Gerade durchlaufende Linien haben kein waagerechtes Stück; ihre
  // Kreuzungen hängen nicht von der Reihenfolge ab.
  const bent = items
    .filter((i) => i.hi - i.lo > 0.5)
    .sort((a, b) => a.lo - b.lo || a.hi - b.hi || (a.key < b.key ? -1 : 1));

  // Unabhängige Gruppen getrennt behandeln: Netze, die sich waagerecht berühren.
  const groups: Item[][] = [];
  let reach = -Infinity;
  for (const item of bent) {
    if (groups.length === 0 || item.lo >= reach + SHARE_GAP) groups.push([]);
    groups[groups.length - 1].push(item);
    reach = Math.max(reach, item.hi);
  }

  const drops = new Map<string, number>();
  const laid: { group: Item[]; level: number[]; levels: number; first: number }[] = [];
  let needed = gap;
  for (const group of groups) {
    const n = group.length;
    // Gewinn, wenn i vor j (darüber) steht statt danach; nur berührende Paare zählen.
    const gain = group.map((a) => group.map((b) => (a !== b && touches(a, b) ? cost(b, a) - cost(a, b) : 0)));
    const order = group.map((_, i) => i);
    // Einzeln an die beste Stelle schieben, bis sich nichts mehr verbessert.
    for (let round = 0; round < 10; round++) {
      let moved = false;
      for (let k = 0; k < n; k++) {
        const from = order.indexOf(k);
        let best = from;
        let bestGain = 0;
        for (let to = from - 1, sum = 0; to >= 0; to--) {
          sum += gain[k][order[to]];
          if (sum > bestGain) [best, bestGain] = [to, sum];
        }
        for (let to = from + 1, sum = 0; to < n; to++) {
          sum += gain[order[to]][k];
          if (sum > bestGain) [best, bestGain] = [to, sum];
        }
        if (best === from) continue;
        order.splice(from, 1);
        order.splice(best, 0, k);
        moved = true;
      }
      if (!moved) break;
    }

    // So wenige Höhen wie möglich: jedes Netz direkt unter das unterste, das es berührt.
    const level = new Array<number>(n).fill(0);
    order.forEach((k, pos) => {
      for (let p = 0; p < pos; p++) {
        if (touches(group[order[p]], group[k])) level[k] = Math.max(level[k], level[order[p]] + 1);
      }
    });
    const levels = Math.max(...level) + 1;
    const first = group.some((g, k) => g.marriage && level[k] === 0) ? MARRIAGE_DROP - (levels > 1 ? 8 : 0) : BUS_DROP;
    laid.push({ group, level, levels, first });
    needed = Math.max(needed, first + (levels - 1) * MIN_LANE_STEP + BUS_BOTTOM);
  }
  for (const { group, level, levels, first } of laid) {
    const step = levels > 1 ? Math.min(LANE_STEP, (needed - BUS_BOTTOM - first) / (levels - 1)) : 0;
    group.forEach((g, k) => drops.set(g.key, first + level[k] * step));
  }
  for (const item of items) if (!drops.has(item.key)) drops.set(item.key, item.marriage ? MARRIAGE_DROP : BUS_DROP);
  return { drops, gap: needed };
}

/**
 * Ecken einer Abstammungslinie: senkrecht ein Stück nach unten, waagerecht
 * über das Kind, senkrecht hinein.
 *
 * `drop` nennt die Höhe des waagerechten Stücks unter dem Ausgangspunkt.
 * Korridore durch übersprungene Ebenen (`waypoints`) führen senkrecht durch
 * die Kartenreihe; gewechselt wird nur in den Zwischenräumen, nie auf Höhe
 * der Karten. Im Zeitstrahl sind die Ecken fertig vorgegeben (`points`,
 * lib/timeline-lines.ts).
 */
export function parentLinePoints(from: Point, to: Point, route: LineRoute = {}): Point[] {
  const [sourceX, sourceY] = from;
  const [targetX, targetY] = to;
  if (route.points?.length) {
    // Erste und letzte Ecke genau unter bzw. über dem Ansatz am Kasten.
    const last = route.points.length - 1;
    return [from, ...route.points.map(([x, y], i): Point => [i === 0 ? sourceX : i === last ? targetX : x, y]), to];
  }
  const waypoints = route.waypoints ?? [];
  const gap = targetY - sourceY;
  const busY = sourceY + (route.drop ?? Math.min(BUS_DROP, Math.max(gap - 20, 12)));

  const points: Point[] = [from, [sourceX, busY]];
  let y = busY;
  for (const w of waypoints) {
    points.push([w.x, y]);
    y = w.y + NODE_HEIGHT / 2 + HANDLE_OFFSET + (w.drop ?? BUS_DROP);
    points.push([w.x, y]);
  }
  points.push([targetX, y], to);
  return points;
}

/** Eine gezeichnete Linie als Streckenzug. `net`: Linien, die sich ein Stück teilen dürfen. */
export type TreeLine = { id: string; net: string; from: string; to: string; points: Point[] };

/** Breite des Ehe-Verbindungsstücks einer Doppelkarte (components/PersonNode.tsx, w-14). */
export const COUPLE_CONNECTOR = 56;

/**
 * Wo Linien ansetzen: React Flow legt die Anschlusspunkte 4 px außerhalb der
 * gezeichneten Karte. Die ist 70 px hoch, der Platz im Layout 76 (NODE_HEIGHT)
 * — unten beginnt die Linie also 2 px über dessen Kante. Alle Höhen (`drop`)
 * gelten ab dort.
 */
export const HANDLE_OFFSET = -2;
/** Oben endet die Linie 4 px über der Karte. */
export const HANDLE_TOP = 4;

/** Größe des Punkts am Treffpunkt zweier Elternteile (components/MarriageNode.tsx). */
export const JUNCTION_SIZE = 8;

/** Ecken der Ehe-Linie zwischen zwei getrennt stehenden Karten (components/MarriageEdge.tsx). */
export function marriageLinePoints(from: Point, to: Point, drop: number = MARRIAGE_DROP): Point[] {
  const bottom = Math.max(from[1], to[1]) + drop;
  return [from, [from[0], bottom], [to[0], bottom], to];
}

/** Ansatz der Ehe-Linie an der Unterkante: versetzt gegen die Mitte, wo die Abstammungslinien beginnen. */
export const MARRIAGE_ANCHOR = { source: 0.7, target: 0.3 } as const;

export function marriageAnchorX(x: number, width: number, end: "source" | "target", side: CardSide = "center"): number {
  // Auf einer Doppelkarte zählt nur die Hälfte der beteiligten Person.
  const card = side === "right" ? x + width - NODE_WIDTH : x;
  return card + NODE_WIDTH * MARRIAGE_ANCHOR[end];
}

/**
 * Alle Linien der Ansichten Fokus und Generationen als Streckenzüge, genau wie
 * gezeichnet — zum Vergleich mehrerer Anordnungen und für die Tests.
 * `net`: Linien desselben Ausgangspunkts dürfen sich ein Stück teilen.
 */
export function layoutLines(layout: { nodes: LayoutNode[]; edges: LayoutEdge[]; junctions: ParentJunction[] }): TreeLine[] {
  const byId = new Map(layout.nodes.map((n) => [n.person.id, n]));
  const width = (n: LayoutNode) => (n.partner ? NODE_WIDTH * 2 + COUPLE_CONNECTOR : NODE_WIDTH);
  const x = (n: LayoutNode, side: CardSide = "center") =>
    side === "left" ? n.x + NODE_WIDTH / 2 : side === "right" ? n.x + width(n) - NODE_WIDTH / 2 : n.x + width(n) / 2;

  const lines: TreeLine[] = [];
  for (const e of layout.edges) {
    const a = byId.get(e.sourceId)!;
    const b = byId.get(e.targetId)!;
    if (e.kind === "partner") {
      const from: Point = [marriageAnchorX(a.x, width(a), "source", e.sourceSide), a.y + NODE_HEIGHT + HANDLE_OFFSET];
      const to: Point = [marriageAnchorX(b.x, width(b), "target", e.targetSide), b.y + NODE_HEIGHT + HANDLE_OFFSET];
      lines.push({ id: e.id, net: e.id, from: e.sourceId, to: e.targetId, points: marriageLinePoints(from, to, e.drop) });
    } else {
      const from: Point = [x(a, e.sourceSide), a.y + NODE_HEIGHT + HANDLE_OFFSET];
      const to: Point = [x(b, e.targetSide), b.y - HANDLE_TOP];
      const net = `${e.sourceId}:${e.sourceSide ?? "center"}`;
      lines.push({ id: e.id, net, from: e.sourceId, to: e.targetId, points: parentLinePoints(from, to, e) });
    }
  }
  for (const j of layout.junctions) {
    for (const id of j.parentUnitIds) {
      const p = byId.get(id)!;
      const from: Point = [x(p, j.parentSides?.[id]), p.y + NODE_HEIGHT + HANDLE_OFFSET];
      lines.push({ id: `${j.id}:in:${id}`, net: j.id, from: id, to: j.id, points: parentLinePoints(from, [j.x, j.y], j.parentRoutes?.[id]) });
    }
    for (const id of j.childUnitIds) {
      const c = byId.get(id)!;
      const to: Point = [x(c, j.childSides?.[id]), c.y - HANDLE_TOP];
      lines.push({ id: `${j.id}:out:${id}`, net: j.id, from: j.id, to: id, points: parentLinePoints([j.x, j.y + JUNCTION_SIZE], to, j.childRoutes?.[id]) });
    }
  }
  return lines;
}

/**
 * Alle Linien des Zeitstrahls, wie components/FamilyTree.tsx sie zeichnet:
 * Eine datierte Ehe hat statt der Ehe-Linie einen eigenen Knoten, zu dem von
 * beiden Partnern je eine Linie führt.
 */
export function timelineLines(layout: {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  junctions: ParentJunction[];
  events: MarriageEvent[];
  eventPositions: Map<string, { x: number; y: number }>;
  eventRoutes: Map<string, LineRoute>;
}): TreeLine[] {
  const married = new Set(layout.events.map(({ anchorAId: a, anchorBId: b }) => `partner:${a < b ? `${a}-${b}` : `${b}-${a}`}`));
  const lines = layoutLines({ ...layout, edges: layout.edges.filter((e) => !married.has(e.id)) });
  const byId = new Map(layout.nodes.map((n) => [n.person.id, n]));
  for (const ev of layout.events) {
    const top = layout.eventPositions.get(ev.id)!.y;
    for (const id of new Set([ev.anchorAId, ev.anchorBId])) {
      const n = byId.get(id)!;
      const from: Point = [n.x + NODE_WIDTH / 2, n.y + NODE_HEIGHT + HANDLE_OFFSET];
      const route = layout.eventRoutes.get(`${ev.id}:${id}`)!;
      lines.push({ id: `${ev.id}:${id}`, net: ev.id, from: id, to: ev.id, points: parentLinePoints(from, [route.points!.at(-1)![0], top], route) });
    }
  }
  return lines;
}
