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

  it("reine Formular- und kurze Textseiten stehen mittig auf 48rem", () => {
    for (const p of [
      "/people/new",
      "/people/abc/edit",
      "/sources/new",
      "/sources/xyz/edit",
      "/admin/settings",
      "/benachrichtigungen",
      "/als-app",
      "/neuigkeiten",
    ]) {
      expect(pageWidthFor(p)).toBe("schmal");
    }
    expect(PAGE_WIDTH_CLASS.schmal).toContain("max-w-[50rem]");
    // Die Formulare selbst begrenzen ihre Breite nicht noch einmal — sonst kleben sie wieder links.
    for (const f of ["PersonForm", "SourceForm"]) {
      const src = readFileSync(path.join(__dirname, "..", "components", `${f}.tsx`), "utf8");
      expect(src).not.toMatch(/className="card[^"]*max-w-/);
    }
  });

  it("Hilfe, Suche, Listen zum Bearbeiten und Vergleiche bleiben bei 72rem", () => {
    for (const p of [
      "/people/merge",
      "/hilfe",
      "/hilfe/personen",
      "/suche",
      "/admin/data",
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
    for (const name of ["cols-person", "cols-source", "cols-metric", "cols-hint", "cols-card", "cols-panel", "cols-entry", "cols-user", "cols-field"]) {
      expect(css).toMatch(new RegExp(`\\.${name} \\{[^}]*repeat\\(auto-(fill|fit), minmax\\(min\\(100%, [0-9.]+rem\\), 1fr\\)\\)`));
    }
    expect(css).toMatch(/\.flow-panels \{[^}]*columns: 25rem/);
    expect(css).toMatch(/\.flow-list \{[^}]*columns: 24rem/);
    expect(css).toMatch(/\.split \{[^}]*flex-wrap: wrap/);
  });
});
