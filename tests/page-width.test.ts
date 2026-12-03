import { describe, expect, it } from "vitest";

import { PAGE_WIDTH_CLASS, pageWidthFor } from "@/components/pageWidth";

describe("Breitenstufen der Seiten", () => {
  it("Baum und Karte nutzen die volle Breite", () => {
    for (const p of ["/tree", "/tree/print", "/map"]) expect(pageWidthFor(p)).toBe("voll");
  });

  it("Übersichten und Detailseiten werden ab 2xl breiter", () => {
    for (const p of ["/", "/people", "/people/abc", "/sources", "/sources/xyz", "/statistics", "/records", "/progress", "/research", "/admin/users"]) {
      expect(pageWidthFor(p)).toBe("breit");
    }
  });

  it("Formulare, Hilfe und Textseiten bleiben bei der bisherigen Breite", () => {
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
      "/research/duplicates",
      "/kinship",
      "/mapping",
      "/trees",
    ]) {
      expect(pageWidthFor(p)).toBe("standard");
    }
  });

  it("bis 2xl ist „breit“ genau so breit wie „standard“", () => {
    expect(PAGE_WIDTH_CLASS.breit.split(" ")[0]).toBe(PAGE_WIDTH_CLASS.standard);
    expect(PAGE_WIDTH_CLASS.breit).toMatch(/^max-w-6xl 2xl:/);
  });
});
