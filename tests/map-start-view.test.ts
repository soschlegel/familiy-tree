import { describe, expect, it } from "vitest";

import { project } from "@/lib/map/projection";
import { boxAround, mainRegion, startBox, type MapPoint } from "@/lib/map/start-view";

const at = (lon: number, lat: number, n = 1) => ({ lon, lat, n });
const KIEL = at(10.1, 54.3, 3);
const MUENCHEN = at(11.6, 48.1, 2);
const KOELN = at(7, 50.9, 4);
const NEW_YORK = at(-74, 40.7, 2);

const inside = (box: { x: number; y: number; w: number; h: number }, p: MapPoint) => {
  const [x, y] = project(p.lon, p.lat);
  return x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
};

describe("Startausschnitt der Karte", () => {
  it("lässt weit entfernte Orte weg, wenn dort höchstens ein Fünftel lebt", () => {
    const box = startBox([KIEL, MUENCHEN, KOELN, NEW_YORK], [KIEL, MUENCHEN, KOELN, NEW_YORK])!;
    for (const p of [KIEL, MUENCHEN, KOELN]) expect(inside(box, p)).toBe(true);
    expect(inside(box, NEW_YORK)).toBe(false);
  });

  it("behält sie, wenn dort mehr leben — nichts Wesentliches fehlt beim Öffnen", () => {
    const many = { ...NEW_YORK, n: 6 };
    expect(mainRegion([many, KIEL, MUENCHEN, KOELN], [many, KIEL, MUENCHEN, KOELN])).toHaveLength(4);
    expect(startBox([KIEL, MUENCHEN, KOELN, NEW_YORK], [many, KIEL, MUENCHEN, KOELN])).toBeNull();
  });

  it("schneidet keine nahen Orte ab, auch wenn 80 % schon enger beieinander leben", () => {
    const big = { ...KOELN, n: 100 };
    expect(mainRegion([big, KIEL, MUENCHEN], [big, KIEL, MUENCHEN])).toHaveLength(3);
  });

  it("nimmt nahe Orte anderer Jahre mit, damit sie beim Abspielen im Bild sind", () => {
    const box = startBox([KIEL, MUENCHEN, NEW_YORK], [KIEL])!;
    expect(inside(box, MUENCHEN)).toBe(true);
    expect(inside(box, NEW_YORK)).toBe(false);
  });

  it("zählt das Startjahr: weit entfernte Orte anderer Jahre bestimmen den Start nicht", () => {
    const box = startBox([KIEL, NEW_YORK], [NEW_YORK])!;
    expect(inside(box, NEW_YORK)).toBe(true);
    expect(inside(box, KIEL)).toBe(false);
  });

  it("ohne Ort im Startjahr oder wenn alles zu sehen ist: kein eigener Startausschnitt", () => {
    expect(startBox([KIEL, NEW_YORK], [])).toBeNull();
    expect(startBox([], [])).toBeNull();
    expect(startBox([KIEL, MUENCHEN], [KIEL])).toBeNull();
  });

  it("boxAround hält mindestens etwas Umgebung frei", () => {
    expect(boxAround([])).toBeNull();
    const box = boxAround([KIEL])!;
    expect(box.w).toBeCloseTo(45.5);
    expect(inside(box, KIEL)).toBe(true);
  });
});
