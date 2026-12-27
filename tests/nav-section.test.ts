import { describe, expect, it } from "vitest";

import { navSectionFor } from "@/lib/nav-section";

const ALL = [
  "/tree", "/map", "/people", "/suche", "/research", "/statistics", "/sources", "/admin/data",
  "/ai-access", "/admin/families", "/admin/users", "/admin/changes", "/admin/settings", "/admin/history",
  "/als-app", "/benachrichtigungen", "/hilfe",
];

describe("navSectionFor: Menüpunkt zu einer Seite", () => {
  it("jede Seite mit eigenem Menüpunkt gehört zu diesem", () => {
    for (const href of ALL) expect(navSectionFor(href, ALL)).toBe(href);
  });

  it.each([
    ["/people/abc", "/people"],
    ["/people/abc/edit", "/people"],
    ["/people/new", "/people"],
    ["/people/merge", "/people"],
    ["/sources/xyz/edit", "/sources"],
    ["/research/duplicates", "/research"],
    ["/research/connect", "/research"],
    ["/hilfe/personen", "/hilfe"],
    // Adresse liegt unter keinem Menüpunkt:
    ["/kinship", "/research"],
    ["/progress", "/research"],
    ["/records", "/statistics"],
    ["/places/abc", "/map"],
    ["/admin/places", "/admin/data"],
  ])("%s → %s", (pathname, href) => {
    expect(navSectionFor(pathname, ALL)).toBe(href);
  });

  it("Startseite, Neuigkeiten und nur ähnlich beginnende Adressen: nichts markiert", () => {
    for (const p of ["/", "/neuigkeiten", "/peopleless", "/admin"]) expect(navSectionFor(p, ALL)).toBeNull();
  });

  it("nur Menüpunkte, die der Benutzer hat", () => {
    expect(navSectionFor("/kinship", ["/people"])).toBeNull();
    expect(navSectionFor("/admin/users", ["/people", "/admin/data"])).toBeNull();
  });
});
