/**
 * Linienführung im Zeitstrahl. Anders als in der Generationenansicht gibt es
 * keine gleichmäßigen Kartenreihen, zwischen denen die waagerechten Stücke
 * Platz hätten: Karten und Hochzeiten stehen auf der Höhe ihres Jahres. Jede
 * Linie sucht sich deshalb ihren Weg einzeln zwischen den Kästen hindurch.
 *
 * Ein *Netz* ist ein Kamm: Senkrechte von oben (Eltern bzw. Partner), ein
 * gemeinsames waagerechtes Stück und Senkrechte nach unten (Kinder bzw. die
 * Hochzeit). Gesucht wird die Höhe des waagerechten Stücks mit den geringsten
 * Kosten: Kästen im Weg, aufeinanderliegende Stücke, Kreuzungen, Abstand zu
 * den Eltern — in dieser Reihenfolge der Wichtigkeit. Steht in einer
 * Senkrechten ein Kasten, weicht nur diese seitlich in eine Lücke aus.
 */
import type { Point } from "./tree-lines";

export type Rect = { x: number; y: number; w: number; h: number };
/** Ansatz an einem Kasten. `id`: Senkrechte am selben Kasten dürfen aufeinanderliegen. */
export type Port = { id: string; x: number; y: number };
export type TimelineNet = {
  key: string;
  /** Unterkanten, von denen die Linien kommen. */
  up: Port[];
  /** Oberkanten, zu denen sie führen. */
  down: Port[];
  /** Nur Unterkanten verbinden (Ehe-Linie ohne Datum); sie kann nicht ausweichen. */
  rigid?: boolean;
};
/** Gefundener Weg: Höhe des waagerechten Stücks und je Ansatz die Ecken bis dorthin, vom Kasten aus. */
export type NetRoute = { y: number; up: Point[][]; down: Point[][] };

type Segment = { net: string; owner: string; at: number; lo: number; hi: number; seen?: number };

const CELL_X = 120;
const CELL_Y = 160;
/** Kleinster Abstand einer Linie zu einem fremden Kasten. */
const CLEAR = 7;
/** Abstand zweier Linien, ab dem sie getrennt zu erkennen sind. */
const APART = 6;
const COST = { box: 200, stacked: 60, detour: 1.5, perPixel: 0.001 } as const;
/** Umkreis der Suche nach einer Ausweichspalte, schrittweise größer; zuletzt die ganze Breite. */
const COLUMN_REACH = [240, 720, 2160, 1e7];
/** So weit hinter dem Kasten biegt eine Linie in ihre Ausweichspalte ab; die weiteren nur, wenn dicht dahinter etwas im Weg steht. */
const TURNS = [
  [14, 22, 30],
  [42, 56, 70],
];
/** So viele Höhen bzw. Ausweichspalten werden höchstens verglichen. */
const MAX_HEIGHTS = 28;
const MAX_COLUMNS = 18;
const ROUNDS = 2;

/** Einträge nach Feldern eines Rasters, damit nur Nachbarn verglichen werden. */
class Grid<T> {
  private cells: (T[] | undefined)[];
  private columns: number;
  private rows: number;

  /** Was außerhalb der Fläche liegt, zählt zum nächsten Randfeld. */
  constructor(private area: Rect) {
    this.columns = Math.ceil(area.w / CELL_X) + 1;
    this.rows = Math.ceil(area.h / CELL_Y) + 1;
    this.cells = new Array(this.columns * this.rows);
  }
  private column = (x: number) => Math.max(0, Math.min(this.columns - 1, Math.floor((x - this.area.x) / CELL_X)));
  private row = (y: number) => Math.max(0, Math.min(this.rows - 1, Math.floor((y - this.area.y) / CELL_Y)));

  private each(x0: number, x1: number, y0: number, y1: number, run: (cell: number) => void) {
    for (let cx = this.column(x0); cx <= this.column(x1); cx++) {
      for (let cy = this.row(y0); cy <= this.row(y1); cy++) run(cx * this.rows + cy);
    }
  }
  add(item: T, x0: number, x1: number, y0: number, y1: number) {
    this.each(x0, x1, y0, y1, (k) => (this.cells[k] ??= []).push(item));
  }
  remove(item: T, x0: number, x1: number, y0: number, y1: number) {
    this.each(x0, x1, y0, y1, (k) => {
      const i = this.cells[k]?.indexOf(item) ?? -1;
      if (i >= 0) this.cells[k]!.splice(i, 1);
    });
  }
  /** Ruft `visit` je Eintrag der berührten Felder auf (bei langen Einträgen mehrfach); `true` bricht ab. */
  visit(x0: number, x1: number, y0: number, y1: number, visit: (item: T) => boolean | void) {
    const [cx1, cy0, cy1] = [this.column(x1), this.row(y0), this.row(y1)];
    for (let cx = this.column(x0); cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const cell = this.cells[cx * this.rows + cy];
        if (cell) for (let i = 0; i < cell.length; i++) if (visit(cell[i])) return;
      }
    }
  }
}

export class TimelineRouter {
  private boxes: Grid<Rect>;
  private vertical: Grid<Segment>;
  private horizontal: Grid<Segment>;
  private placed = new Map<string, { vertical: Segment[]; horizontal: Segment[] }>();
  /** Zähler, damit ein langes Stück je Anfrage nur einmal zählt. */
  private query = 0;
  /** Gefundene Ausweichspalten; gilt, bis ein Kasten hinzukommt. */
  private columns = new Map<string, number[]>();
  private costs = new Map<string, number>();
  readonly routes = new Map<string, NetRoute>();

  constructor(boxes: Rect[]) {
    const [x, y] = [boxes.reduce((m, b) => Math.min(m, b.x), 0), boxes.reduce((m, b) => Math.min(m, b.y), 0)];
    const area = { x, y, w: boxes.reduce((m, b) => Math.max(m, b.x + b.w), 0) - x, h: boxes.reduce((m, b) => Math.max(m, b.y + b.h), 0) - y };
    this.boxes = new Grid(area);
    this.vertical = new Grid(area);
    this.horizontal = new Grid(area);
    for (const b of boxes) this.addBox(b);
  }

  addBox(b: Rect) {
    this.columns.clear();
    this.boxes.add(b, b.x, b.x + b.w, b.y, b.y + b.h);
  }

  /** Steht hier ein Kasten (samt Rand)? */
  blocked(r: Rect, margin: number): boolean {
    let hit = false;
    this.boxes.visit(r.x - margin, r.x + r.w + margin, r.y - margin, r.y + r.h + margin, (b) => {
      hit = r.x < b.x + b.w + margin && b.x < r.x + r.w + margin && r.y < b.y + b.h + margin && b.y < r.y + r.h + margin;
      return hit;
    });
    return hit;
  }

  /** Wie viele schon geführte Linien durch dieses Rechteck laufen. */
  linesThrough(r: Rect): number {
    const seen = new Set<Segment>();
    this.vertical.visit(r.x, r.x + r.w, r.y, r.y + r.h, (s) => {
      if (s.at > r.x && s.at < r.x + r.w && s.lo < r.y + r.h && s.hi > r.y) seen.add(s);
    });
    this.horizontal.visit(r.x, r.x + r.w, r.y, r.y + r.h, (s) => {
      if (s.at > r.y && s.at < r.y + r.h && s.lo < r.x + r.w && s.hi > r.x) seen.add(s);
    });
    return seen.size;
  }

  /**
   * Stelle auf dem waagerechten Stück eines Netzes für dessen Treffpunkt: nah
   * an x, aber nicht auf der Senkrechten eines anderen Netzes — der Punkt sähe
   * sonst aus, als gehörte auch diese Linie dazu.
   */
  junctionX(key: string, x: number): number {
    const y = this.routes.get(key)!.y;
    const bus = this.placed.get(key)!.horizontal.at(-1)!;
    const clamp = (v: number) => Math.min(bus.hi, Math.max(bus.lo, v));
    for (let step = 0; step <= 12; step++) {
      const at = clamp(x + (step % 2 ? 1 : -1) * Math.ceil(step / 2) * 14);
      let free = true;
      this.vertical.visit(at - 10, at + 10, y - 10, y + 10, (s) => {
        if (s.net !== key && Math.abs(s.at - at) < 10 && s.lo < y + 10 && s.hi > y - 10) free = false;
        return !free;
      });
      if (free) return at;
    }
    return clamp(x);
  }

  /**
   * Alle Netze führen: kurze zuerst, danach jedes noch einmal in Kenntnis der
   * übrigen — außer denen, die schon nichts mehr stören (Kosten unter einer
   * Kreuzung); was sie neu berührt, weicht selbst aus.
   */
  route(nets: TimelineNet[], rounds = ROUNDS) {
    const reach = (n: TimelineNet) => {
      const xs = [...n.up, ...n.down].map((p) => p.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    const ordered = nets.map((net) => ({ net, reach: reach(net) })).sort((a, b) => a.reach - b.reach || (a.net.key < b.net.key ? -1 : 1));
    for (let round = 0; round < rounds; round++) {
      for (const { net } of ordered) if (round === 0 || this.costs.get(net.key)! >= 1) this.place(net);
    }
  }

  private verticalCost(net: string, owner: string, x: number, from: number, to: number, limit: number): number {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    let cost = 0;
    this.boxes.visit(x - CLEAR, x + CLEAR, lo, hi, (b) => {
      if (x > b.x - CLEAR && x < b.x + b.w + CLEAR && lo < b.y + b.h && hi > b.y) cost += COST.box;
      return cost >= limit;
    });
    if (cost >= limit) return cost;
    this.horizontal.visit(x, x, lo, hi, (s) => {
      if (s.net !== net && s.at > lo && s.at < hi && x > s.lo && x < s.hi) cost += 1;
    });
    const query = ++this.query;
    this.vertical.visit(x - APART, x + APART, lo, hi, (s) => {
      if (s.seen === query) return false;
      s.seen = query;
      if (s.net !== net && s.owner !== owner && Math.abs(s.at - x) < APART && Math.min(s.hi, hi) - Math.max(s.lo, lo) > 1) cost += COST.stacked;
      return cost >= limit;
    });
    return cost;
  }

  private horizontalCost(net: string, y: number, from: number, to: number, limit: number): number {
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    if (hi - lo < 0.5) return 0;
    let cost = 0;
    this.boxes.visit(lo, hi, y - CLEAR, y + CLEAR, (b) => {
      if (y > b.y - CLEAR && y < b.y + b.h + CLEAR && lo < b.x + b.w && hi > b.x) cost += COST.box;
      return cost >= limit;
    });
    if (cost >= limit) return cost;
    this.vertical.visit(lo, hi, y, y, (s) => {
      if (s.net !== net && s.at > lo && s.at < hi && y > s.lo && y < s.hi) cost += 1;
      return cost >= limit;
    });
    if (cost >= limit) return cost;
    const query = ++this.query;
    this.horizontal.visit(lo, hi, y - APART, y + APART, (s) => {
      if (s.seen === query) return false;
      s.seen = query;
      if (s.net !== net && Math.abs(s.at - y) < APART && Math.min(s.hi, hi) - Math.max(s.lo, lo) > 1) cost += COST.stacked;
      return cost >= limit;
    });
    return cost;
  }

  /**
   * Senkrechte vom Kasten zum waagerechten Stück auf Höhe y. `side`: 1 = der
   * Kasten liegt oben (Eltern), -1 = unten (Kinder). Gerade, wenn frei, sonst
   * über eine Ausweichspalte. `[x0, x1]`: Reichweite des waagerechten Stücks.
   */
  private leg(net: string, port: Port, y: number, side: 1 | -1, [x0, x1]: [number, number], rigid: boolean, limit: number): { cost: number; points: Point[] } {
    const direct = (y - port.y) * side > 0;
    let best = {
      cost: (direct ? 0 : COST.box) + this.verticalCost(net, port.id, port.x, port.y + side, y, limit),
      points: [[port.x, y]] as Point[],
    };
    if (rigid || Math.min(best.cost, limit) <= COST.detour || (direct && best.cost < COST.stacked)) return best;

    // Kurz hinter dem Kasten zur Seite, in der Ausweichspalte bis zur Höhe y.
    // Weiter weg erst suchen, wenn in der Nähe alles belegt ist.
    for (const [reach, turns] of COLUMN_REACH.flatMap((r) => TURNS.map((t) => [r, t] as const))) {
      const near = this.freeColumns(port, y, reach);
      for (const turn of turns) {
        if ((y - port.y) * side > 0 && Math.abs(y - port.y) < turn) continue;
        const ty = port.y + side * turn;
        for (const x of near) {
          const top = Math.min(best.cost, limit);
          let cost = COST.detour + Math.abs(x - port.x) * COST.perPixel + turn * COST.perPixel;
          if (cost >= top) continue;
          cost += this.verticalCost(net, port.id, port.x, port.y + side, ty, top - cost);
          if (cost < top) cost += this.horizontalCost(net, ty, port.x, x, top - cost);
          if (cost < top) cost += this.verticalCost(net, port.id, x, ty, y, top - cost);
          // Liegt die Spalte außerhalb, wird das waagerechte Stück bis dorthin länger.
          if (cost < top && (x < x0 || x > x1)) cost += this.horizontalCost(net, y, x, x < x0 ? x0 : x1, top - cost);
          if (cost < best.cost) best = { cost, points: [[port.x, ty], [x, ty], [x, y]] };
        }
      }
      if (Math.min(best.cost, limit) < COST.stacked) break;
    }
    return best;
  }

  /** Spalten neben x, in denen zwischen den beiden Höhen kein Kasten steht, die nächsten zuerst. */
  private freeColumns({ x, y: from }: Port, to: number, reach: number): number[] {
    // Lange Strecken auf 80 px aufrunden: benachbarte Höhen teilen sich dann das Ergebnis.
    const length = Math.abs(to - from) > 600 ? Math.ceil(Math.abs(to - from) / 80) * 80 : Math.abs(to - from);
    const end = to < from ? from - length : from + length;
    const key = `${x}|${from}|${end}|${reach}`;
    let columns = this.columns.get(key);
    if (!columns) this.columns.set(key, (columns = this.searchColumns(x, Math.min(from, end) - CLEAR, Math.max(from, end) + CLEAR, reach)));
    return columns;
  }

  private searchColumns(x: number, lo: number, hi: number, reach: number): number[] {
    const taken: [number, number][] = [];
    this.boxes.visit(x - reach, x + reach, lo, hi, (b) => {
      if (b.y < hi && b.y + b.h > lo) taken.push([b.x - CLEAR, b.x + b.w + CLEAR]);
    });
    taken.sort((a, b) => a[0] - b[0]);
    const columns: number[] = [];
    let end = x - reach;
    for (const [from, to] of [...taken, [x + reach, x + reach]]) {
      const room = from - end;
      // Je Lücke mehrere Spalten, damit Linien darin nebeneinander passen.
      for (let d = 1; d < room && d <= 8 * APART; d += APART + 1) {
        columns.push(end + d);
        if (from - d > end + 8 * APART) columns.push(from - d);
      }
      end = Math.max(end, to);
    }
    return columns.sort((a, b) => Math.abs(a - x) - Math.abs(b - x) || a - b).slice(0, MAX_COLUMNS);
  }

  private place(net: TimelineNet) {
    this.lift(net.key);
    const bottom = net.down.length ? Math.min(...net.down.map((p) => p.y)) : Infinity;
    // Wer tiefer steht als das oberste Ziel (ohne Geburtsjahr, widersprüchliche
    // Daten), bestimmt die Höhe nicht mit: Seine Linie läuft außen herum hinauf.
    const higher = net.up.filter((p) => p.y < bottom - 24).map((p) => p.y);
    const top = higher.length ? Math.max(...higher) : bottom - 80;
    const xs = [...net.up, ...net.down].map((p) => p.x);
    const [x0, x1] = [Math.min(...xs), Math.max(...xs)];

    const first = top + 34;
    const last = net.down.length ? bottom - 14 : top + 120;
    const heights = new Set<number>();
    for (let y = first; y <= last && heights.size < 8; y += 12) heights.add(y);
    if (net.down.length) {
      // Wenig Platz (etwa Heirat kurz vor dem ersten Kind): auch dazwischen.
      for (const y of [last, last - 12, top + 10, top + 22]) if (y > top + 8 && y <= last) heights.add(y);
    }
    const around: number[] = [];
    this.boxes.visit(x0, x1, top, Math.min(last, top + 900), (b) => {
      for (const y of [b.y - 10, b.y - 20, b.y + b.h + 10, b.y + b.h + 20]) if (y > top + 12 && y <= last) around.push(y);
    });
    around.sort((a, b) => a - b);
    const every = Math.max(1, Math.ceil(around.length / (MAX_HEIGHTS - heights.size)));
    for (let i = 0; i < around.length; i += every) heights.add(around[i]);

    let best: { cost: number; route: NetRoute } | null = null;
    const attempt = (y: number) => {
      const limit = best?.cost ?? Infinity;
      let cost = Math.max(0, y - first) * COST.perPixel + (y < first ? 0.5 : 0);
      if (cost >= limit) return;
      cost += this.horizontalCost(net.key, y, x0, x1, limit - cost);
      const route: NetRoute = { y, up: [], down: [] };
      for (const side of [1, -1] as const) {
        for (const port of side === 1 ? net.up : net.down) {
          if (cost >= limit) return;
          const leg = this.leg(net.key, port, y, side, [x0, x1], Boolean(net.rigid), limit - cost);
          cost += leg.cost;
          (side === 1 ? route.up : route.down).push(leg.points);
        }
      }
      if (cost < limit) best = { cost, route };
    };
    for (const y of heights) attempt(y);
    // Liegt dort schon eine Linie oder ein Kasten knapp im Weg: dicht daneben.
    if (best!.cost >= COST.stacked) {
      const { y } = best!.route;
      for (const d of [8, -8, 16, -16, 24, -24, 40, -40]) if (y + d > top + 8 && y + d <= last) attempt(y + d);
    }
    this.costs.set(net.key, best!.cost);
    this.routes.set(net.key, best!.route);
    this.lay(net, best!.route);
  }

  private lay(net: TimelineNet, route: NetRoute) {
    const vertical: Segment[] = [];
    const horizontal: Segment[] = [];
    const ends: number[] = [];
    const add = (port: Port, points: Point[]) => {
      let [x, y] = [port.x, port.y];
      for (const [px, py] of points) {
        if (px === x) vertical.push({ net: net.key, owner: port.id, at: x, lo: Math.min(y, py), hi: Math.max(y, py) });
        else horizontal.push({ net: net.key, owner: port.id, at: y, lo: Math.min(x, px), hi: Math.max(x, px) });
        [x, y] = [px, py];
      }
      ends.push(x);
    };
    net.up.forEach((p, i) => add(p, route.up[i]));
    net.down.forEach((p, i) => add(p, route.down[i]));
    horizontal.push({ net: net.key, owner: net.key, at: route.y, lo: Math.min(...ends), hi: Math.max(...ends) });
    for (const s of vertical) this.vertical.add(s, s.at, s.at, s.lo, s.hi);
    for (const s of horizontal) this.horizontal.add(s, s.lo, s.hi, s.at, s.at);
    this.placed.set(net.key, { vertical, horizontal });
  }

  private lift(key: string) {
    const old = this.placed.get(key);
    if (!old) return;
    for (const s of old.vertical) this.vertical.remove(s, s.at, s.at, s.lo, s.hi);
    for (const s of old.horizontal) this.horizontal.remove(s, s.lo, s.hi, s.at, s.at);
    this.placed.delete(key);
  }
}
