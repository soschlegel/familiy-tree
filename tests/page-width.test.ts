import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { NAV_WIDTH_CLASS, PAGE_WIDTH_CLASS, pageWidthFor } from "@/components/pageWidth";

describe("Breitenstufen der Seiten", () => {
  it("Baum und Karte nutzen die volle Breite", () => {
    for (const p of ["/tree", "/tree/print", "/map"]) expect(pageWidthFor(p)).toBe("voll");
  });

  it("Übersichten und Detailseiten nutzen die Fensterbreite", () => {
    for (const p of [
      "/",
      "/people",
      "/people/abc",
      "/sources",
      "/sources/xyz",
      "/statistics",
      "/records",
      "/progress",
      "/research",
      "/research/duplicates",
      "/admin/users",
      "/admin/families",
    ]) {
      expect(pageWidthFor(p)).toBe("breit");
    }
  });

  it("Formulare, Hilfe und Textseiten bleiben bei 72rem", () => {
    for (const p of [
      "/people/new",
      "/people/merge",
      "/people/abc/edit",
      "/sources/new",
      "/sources/xyz/edit",
      "/hilfe",
      "/hilfe/personen",
      "/neuigkeiten",
      "/suche",
      "/admin/data",
      "/admin/settings",
      "/admin/changes",
      "/admin/places",
      "/research/connect",
      "/kinship",
      "/mapping",
      "/trees",
    ]) {
      expect(pageWidthFor(p)).toBe("standard");
    }
  });

  it("die Kopfzeile hat auf jeder Seite dieselbe Kante", () => {
    expect(NAV_WIDTH_CLASS).toBe(PAGE_WIDTH_CLASS.breit);
  });

  it("„breit“ hat keine feste Obergrenze, nur einen mitwachsenden Rand", () => {
    expect(PAGE_WIDTH_CLASS.standard).toContain("max-w-6xl");
    expect(PAGE_WIDTH_CLASS.breit).toContain("max-w-none");
    expect(PAGE_WIDTH_CLASS.breit).toMatch(/px-\[clamp\(/);
    expect(PAGE_WIDTH_CLASS.breit).not.toMatch(/\b(sm|md|lg|xl|2xl):max-w/);
  });

  it("die fließenden Raster sind zentral in globals.css benannt", () => {
    const css = readFileSync(path.join(__dirname, "..", "app", "globals.css"), "utf8").replace(/\r\n/g, "\n");
    for (const name of ["cols-person", "cols-source", "cols-metric", "cols-hint", "cols-card", "cols-panel", "cols-entry", "cols-section", "cols-user", "cols-field"]) {
      expect(css).toMatch(new RegExp(`\\.${name} \\{[^}]*repeat\\(auto-(fill|fit), minmax\\(min\\(100%, [0-9.]+rem\\), 1fr\\)\\)`));
    }
    expect(css).toMatch(/\.flow-panels \{[^}]*columns: 25rem/);
    expect(css).toMatch(/\.split \{[^}]*flex-wrap: wrap/);
  });
});
