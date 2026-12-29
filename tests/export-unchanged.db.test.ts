/**
 * Umbauten an Export und Zeitleiste zugunsten großer Bestände dürfen am
 * Ergebnis nichts ändern: Prüfwerte der Ausgabe, aufgenommen mit der Fassung
 * vor dem Umbau (29.12.2026), an einem erzeugten Bestand und an den
 * Mock-Daten. Dazu: keine lange Rechnung am Stück. Überspringt sich ohne
 * Datenbank.
 *
 * Schlägt ein Prüfwert nach einer GEWOLLTEN Änderung an (Format, Mock-Daten,
 * tests/large-stock.ts), den neuen Wert aus der Fehlermeldung übernehmen —
 * aber nur, wenn die Änderung ihn erklärt.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Scope } from "@/lib/scope";
import { getFamilyTimeline, scopeForEmail } from "@/lib/services";
import { exchangeJson, planExport } from "@/lib/services/exchange-export";
import { buildGedcomExport } from "@/lib/services/gedcom-export";
import { mockDbSkipReason } from "./db-ready";
import { createLargeStock, type LargeStock } from "./large-stock";
import { expectTiming } from "./timing";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Tests „Export unverändert“ übersprungen: ${skipReason}\n`);

const hash = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

/**
 * Vergleichsform ohne das, was die Datenbank offenlässt: Beziehungen kommen in
 * keiner festgelegten Reihenfolge, davon hängen Nummern (F1, F2 …) und Folge
 * der Familien ab. Zeiger werden deshalb durch Namen bzw. Titel ersetzt,
 * Datensätze und ihre Abschnitte sortiert. Der Exportzeitpunkt entfällt.
 */
function canonical(text: string): string {
  const records = text.trimEnd().split(/\r\n(?=0 )/).map((r) => r.split(/\r\n(?=1 )/));
  const labels = new Map<string, string>();
  const value = (blocks: string[], tag: string) => blocks.find((b) => b.startsWith(`1 ${tag} `))?.split("\r\n")[0] ?? "";
  for (const blocks of records) {
    const m = /^0 (@[^@]+@) (INDI|SOUR)/.exec(blocks[0]);
    if (m) labels.set(m[1], `<${value(blocks, m[2] === "INDI" ? "NAME" : "TITL")}>`);
  }
  for (const blocks of records) {
    const m = /^0 (@[^@]+@) FAM$/.exec(blocks[0]);
    if (m) labels.set(m[1], `<${["HUSB", "WIFE"].map((t) => labels.get(value(blocks, t).slice(7)) ?? "").join("+")}>`);
  }
  return records
    .filter((blocks) => blocks[0] !== "0 HEAD")
    .map((blocks) => [blocks[0], ...blocks.slice(1).sort()].join("\n"))
    .map((r) => r.replace(/^(\d+ (?:\S+ )?)(@[^@\s]+@)/gm, (_, head: string, x: string) => head + (labels.get(x) ?? x)))
    .map((r) => r.split(/\n(?=1 )/).sort().join("\n"))
    .sort()
    .join("\n");
}

/** Austauschformat ebenso: Einträge je Abschnitt sortiert, ohne Exportzeitpunkt. */
async function canonicalJson(scope: Scope, selection?: Parameters<typeof planExport>[1]): Promise<string> {
  let text = "";
  for await (const part of exchangeJson(await planExport(scope, selection))) text += part;
  const { exportedAt: _, ...data } = JSON.parse(text) as Record<string, unknown>;
  // Der gestreamte Text ist genau der, den JSON.stringify aus dem Ganzen macht.
  expect(JSON.stringify(JSON.parse(text), null, 2)).toBe(text);
  return JSON.stringify(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => JSON.stringify(x)).sort() : v]));
}

/** Längste Zeit ohne Runde der Ereignisschleife (so lange antwortet der Server niemandem). */
async function longestBlock<T>(run: () => Promise<T>): Promise<{ result: T; block: number }> {
  let last = performance.now();
  let block = 0;
  let on = true;
  const beat = () => {
    const now = performance.now();
    block = Math.max(block, now - last);
    last = now;
    if (on) setImmediate(beat);
  };
  setImmediate(beat);
  const result = await run();
  on = false;
  return { result, block: Math.max(block, performance.now() - last) };
}

describe.skipIf(Boolean(skipReason))("Export und Zeitleiste unverändert (Testdatenbank)", () => {
  let stock: LargeStock;
  let admin: Scope;

  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
    stock = await createLargeStock("gleich-", 3000, { every: 1, couples: true });
  }, 180_000);
  afterAll(async () => stock?.remove(), 180_000);

  it("GEDCOM eines erzeugten Bestands mit Paaren: gleicher Inhalt, keine lange Rechnung am Stück", async () => {
    const { result, block } = await longestBlock(() => buildGedcomExport(stock.viewer));
    expect(result.stats).toMatchObject({ persons: 3000, sources: stock.counts.sources, droppedPointers: 0 });
    expect(hash(canonical(result.text))).toBe("1f76f5fd4d79c44b");
    // Vor dem Umbau mehrere Sekunden, quadratisch wachsend.
    expectTiming("GEDCOM-Export: längste Zeit am Stück", block, 1000);
  }, 120_000);

  it("GEDCOM der Mock-Daten: gleicher Inhalt", async () => {
    const { text } = await buildGedcomExport(admin, { selection: { familyIds: ["mock-family-a", "mock-family-b", "mock-family-c"], withoutFamily: false } });
    expect(hash(canonical(text))).toBe("47645acd301781ed");
  }, 60_000);

  it("Sicherung (JSON): gleicher Inhalt, keine lange Rechnung am Stück", async () => {
    const { result, block } = await longestBlock(async () => {
      let length = 0;
      for await (const part of exchangeJson(await planExport(stock.viewer))) length += part.length;
      return length;
    });
    expect(result).toBeGreaterThan(1_000_000);
    expectTiming("JSON-Export: längste Zeit am Stück", block, 1000);
    expect(hash(await canonicalJson(stock.viewer))).toBe("be50bf3ffcc05dbf");
    expect(hash(await canonicalJson(admin, { familyIds: ["mock-family-a", "mock-family-b", "mock-family-c"], withoutFamily: false }))).toBe("1ef2e992a4935e45");
  }, 120_000);

  it("Familienzeitleiste: gleicher Inhalt, keine lange Rechnung am Stück", async () => {
    const { result, block } = await longestBlock(() => getFamilyTimeline(stock.viewer, stock.familyId, { limit: 1000, offset: 1000 }));
    expect(result!.total).toBe(5998);
    expect(hash(JSON.stringify(result!.events))).toBe("b1e427ad0756b90d");
    expectTiming("Familienzeitleiste: längste Zeit am Stück", block, 1000);

    const mock = await getFamilyTimeline(admin, "mock-family-a", { limit: 1000 });
    expect(mock!.events.some((e) => e.kind === "event")).toBe(true);
    expect(hash(JSON.stringify(mock!.events))).toBe("823c01025fe3cbb4");
  }, 120_000);
});
