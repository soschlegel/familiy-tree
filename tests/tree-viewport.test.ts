import { describe, expect, it } from "vitest";

import { layoutTimeline } from "@/lib/layout-generations";
import { NODE_HEIGHT, NODE_WIDTH } from "@/lib/tree-layout";
import { densestView, type CardBox } from "@/lib/tree-viewport";
import { mockTreeData } from "./helpers";

const card = (x: number, y: number): CardBox => ({ x, y, w: 100, h: 50 });

describe("densestView (Startausschnitt des Zeitstrahls)", () => {
  it("ohne Karten kein Ausschnitt, bei einer Karte deren Mitte", () => {
    expect(densestView([], { w: 400, h: 400 })).toBeNull();
    expect(densestView([card(10, 20)], { w: 400, h: 400 })).toEqual({ x: 60, y: 45, count: 1 });
    // auch wenn die Karte größer als das Fenster ist
    expect(densestView([card(10, 20)], { w: 40, h: 20 })).toEqual({ x: 60, y: 45, count: 1 });
  });

  it("nimmt die dichteste Stelle statt der obersten Karte und mittelt sie aus", () => {
    const cards = [card(0, 0), card(2000, 1000), card(2150, 1000), card(2000, 1100), card(5000, 3000)];
    expect(densestView(cards, { w: 500, h: 400 })).toEqual({ x: 2125, y: 1075, count: 3 });
  });

  it("findet auch Fenster, in deren Mitte keine Karte steht", () => {
    // Vier Karten in den Ecken: Um keine von ihnen herum mittig passt mehr als eine Nachbarin.
    const corners = [card(0, 0), card(290, 0), card(0, 340), card(290, 340)];
    expect(densestView(corners, { w: 390, h: 390 })).toEqual({ x: 195, y: 195, count: 4 });
  });

  it("bei Gleichstand die frühere (obere) Stelle", () => {
    expect(densestView([card(3000, 900), card(0, 100)], { w: 300, h: 300 })!.y).toBe(125);
  });

  it("Mock-Daten: auf Telefon und Computer stehen mehrere Personen im Bild", () => {
    const cards = layoutTimeline(mockTreeData()).nodes.map((n) => ({ x: n.x, y: n.y, w: NODE_WIDTH, h: NODE_HEIGHT }));
    expect(densestView(cards, { w: 390, h: 550 })!.count).toBeGreaterThanOrEqual(4);
    expect(densestView(cards, { w: 1650, h: 780 })!.count).toBeGreaterThanOrEqual(12);
  });
});
