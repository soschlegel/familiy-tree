/**
 * Suche über die Freitexte gegen die Mock-Datenbank (lib/search/,
 * lib/services/search.ts) — mit Ersatz-Embeddings statt des echten Modells:
 *
 * - Abgleich: neue, geänderte, geleerte und gelöschte Texte; nichts doppelt.
 * - Rechte in der Abfrage: Betrachter der Familie A sieht nur A; Person ohne
 *   Familie nur der Admin; Beziehung nur, wenn BEIDE Seiten sichtbar sind;
 *   Quelle nur über sichtbare Belege; ohne Familie nichts — auch nicht über
 *   die sinngemäße Suche.
 * - Volltext mit Umlauten/Präfix; sinngemäßer Treffer ohne gemeinsames Wort;
 *   Ähnlichkeitsschwelle; Suche ohne Vektoren (nur Volltext).
 *
 * Legt eigene Datensätze („test-suche-…“) an und räumt sie wieder ab.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { prisma } from "@/lib/prisma";
import type { Scope } from "@/lib/scope";
import { scopeForEmail, searchNotes, searchIndexInfo } from "@/lib/services";
import { setEmbedderForTests, EMBEDDING_DIMENSIONS, type EmbedFn } from "@/lib/search/embedder";
import { syncSearchIndex } from "@/lib/search/sync";
import { importLockHeld, markImportInTx, searchHeld, withSearchHold } from "@/lib/search/hold";
import { indexerStatus, runSearchSyncNow } from "@/lib/search/schedule";
import { applyGenealogyImport } from "@/lib/services/import-apply";
import { clearVectorCache } from "@/lib/search/vector-cache";
import { fold } from "@/lib/search/text";
import { createMcpServer } from "@/mcp/register";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Such-Tests übersprungen: ${skipReason}\n`);

const P = "test-suche-";
const FAM_A = "mock-family-a";
const FAM_B = "mock-family-b";

/**
 * Ersatz-Embedding: Wortsack mit Hash je Wort in 384 Dimensionen, normalisiert.
 * Synonyme landen im selben Fach — so gibt es „sinngemäße“ Treffer ohne
 * gemeinsames Wort. Präfixe "query: "/"passage: " und die Einordnung zählen mit.
 */
const SYNONYMS: Record<string, string> = { schuster: "schuhmacher", flickschuster: "schuhmacher" };
function hashWord(w: string): number {
  let h = 2166136261;
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w.charCodeAt(i), 16777619);
  return Math.abs(h) % EMBEDDING_DIMENSIONS;
}
const fakeEmbed: EmbedFn = async (texts) =>
  texts.map((t) => {
    const v = new Float32Array(EMBEDDING_DIMENSIONS);
    const words = fold(t.replace(/^(query|passage): /, "")).match(/[a-z0-9]+/g) ?? [];
    for (const w of words) v[hashWord(SYNONYMS[w] ?? w)] += 1;
    const n = Math.hypot(...v) || 1;
    return v.map((x) => x / n);
  });

let admin: Scope;
let viewerA: Scope; // Familie A, Betrachter
let editorAB: Scope; // A Bearbeiter, B Betrachter
let nobody: Scope; // ohne Familie

async function cleanup() {
  await prisma.citation.deleteMany({ where: { id: { startsWith: P } } });
  await prisma.source.deleteMany({ where: { id: { startsWith: P } } });
  await prisma.event.deleteMany({ where: { id: { startsWith: P } } });
  await prisma.relationship.deleteMany({ where: { id: { startsWith: P } } });
  await prisma.person.deleteMany({ where: { id: { startsWith: P } } });
}

async function person(id: string, families: string[], notes: string | null, extra: Record<string, unknown> = {}) {
  await prisma.person.create({
    data: {
      id: P + id,
      givenName: "Testa",
      familyName: `Suche${id}`,
      notes,
      ...extra,
      families: { create: families.map((familyId) => ({ familyId })) },
    },
  });
}

describe.skipIf(skipReason)("Suche über die Freitexte (Mock-DB)", () => {
  beforeAll(async () => {
    admin = (await scopeForEmail("admin@example.test"))!;
    viewerA = (await scopeForEmail("viewer@example.test"))!;
    editorAB = (await scopeForEmail("editor@example.test"))!;
    nobody = (await scopeForEmail("nofamily@example.test"))!;
    await cleanup();

    // Familie A: sichtbar für Betrachter A.
    await person("a1", [FAM_A], "Er übernahm die Ölmühle am Bach und baute eine Zuckerbäckerei an.");
    await person("a2", [FAM_A], "Lernte als Flickschuster in der Werkstatt des Onkels.");
    // Nur Familie B: für Betrachter A unsichtbar.
    await person("b1", [FAM_B], "Geheimnotiz Zuckerbäckerei der Familie B.");
    // Ohne Familie: nur Admin.
    await person("x1", [], "Zuckerbäckerei ohne Familie, auch Schuster.", { deathCause: "Zuckerbäckerlunge" });
    // Beziehung A ↔ B mit Notiz und Ereignis: nur wer beide sieht.
    await prisma.relationship.create({
      data: { id: `${P}r1`, type: "PARTNER_OF", subtype: "MARRIED", fromPersonId: `${P}a1`, toPersonId: `${P}b1`, notes: "Hochzeitsnotiz Zuckerbäckerei" },
    });
    await prisma.event.create({
      data: { id: `${P}e-rel`, relationshipId: `${P}r1`, type: "ENGAGEMENT", notes: "Verlobung in der Zuckerbäckerei" },
    });
    // Ereignis an a1 (sichtbar) und an b1 (unsichtbar für A).
    await prisma.event.create({ data: { id: `${P}e1`, personId: `${P}a1`, type: "OCCUPATION", value: "Zuckerbäckermeister" } });
    await prisma.event.create({ data: { id: `${P}e2`, personId: `${P}b1`, type: "OCCUPATION", value: "Zuckerbäckergeselle" } });
    // Quelle mit Abschrift, belegt nur bei b1 → für A unsichtbar; Quelle 2 belegt bei a1.
    await prisma.source.create({ data: { id: `${P}s1`, title: "Testquelle Suche B", notes: "Abschrift Zuckerbäckerei Seite 3" } });
    await prisma.citation.create({ data: { id: `${P}c1`, sourceId: `${P}s1`, personId: `${P}b1`, fact: "OTHER", text: "Beleg Zuckerbäckerei B" } });
    await prisma.source.create({ data: { id: `${P}s2`, title: "Testquelle Suche A", notes: "Abschrift Zuckerbäckerei A" } });
    await prisma.citation.create({ data: { id: `${P}c2`, sourceId: `${P}s2`, personId: `${P}a1`, fact: "OTHER", detail: "Blatt 7", text: "Beleg Zuckerbäckerei A" } });

    // Wortfolgen (erfundene Namen): nur w1, w2, w5 (und b-w) enthalten „Balduin Quastenberg“ direkt hintereinander.
    await person("w1", [FAM_A], "Balduin Quastenberg war Hufschmied am Mühlbach.");
    await person("w2", [FAM_A], "Balduin Quastenberg war Bäcker.");
    await person("w3", [FAM_A], "Quastenberg und Balduin trafen sich am Mühlbach, beide Hufschmied.");
    await person("w4", [FAM_A], "Balduin aus Quastenberg, die Quastenbergs zogen fort.");
    await person("w5", [FAM_A], `Balduin ${"Ein langer Text über das Dorf und seine Felder. ".repeat(12)}Später heiratete Balduin Quastenberg die Witwe.`);
    await person("bw", [FAM_B], "Balduin Quastenberg Geheimsache der Familie B.");

    setEmbedderForTests(fakeEmbed);
    clearVectorCache();
    await syncSearchIndex();
  }, 120_000);

  afterAll(async () => {
    setEmbedderForTests(null);
    delete process.env.SEARCH_MIN_SIMILARITY;
    await cleanup();
    // Abschnitte der Test-Einträge sind per Cascade weg; den Rest gleicht der nächste Lauf ab.
  });

  it("Admin findet alles mit dem Wort — je Eintrag ein Treffer", async () => {
    const r = await searchNotes(admin, { q: "Zuckerbäckerei" });
    const kinds = r.hits.filter((h) => h.title.includes("Suche") || h.title.startsWith("Testquelle")).map((h) => h.kind);
    expect(kinds).toEqual(expect.arrayContaining(["PERSON", "RELATIONSHIP", "EVENT", "SOURCE", "CITATION"]));
    // Keine Doppelten je Eintrag.
    const keys = r.hits.map((h) => `${h.kind}:${h.href}:${h.kindLabel}:${h.title}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("Betrachter A sieht nur Familie A — nicht B, nicht ohne Familie, keine halb sichtbare Beziehung", async () => {
    const r = await searchNotes(viewerA, { q: "Zuckerbäckerei" });
    const text = JSON.stringify(r.hits);
    expect(text).toContain(`${P}a1`);
    expect(text).toContain("Testquelle Suche A");
    expect(text).not.toContain(`${P}b1`);
    expect(text).not.toContain(`${P}x1`);
    expect(text).not.toContain("Geheimnotiz");
    expect(text).not.toContain("Hochzeitsnotiz");
    expect(text).not.toContain("Verlobung");
    expect(text).not.toContain("Testquelle Suche B");
    expect(text).not.toContain("Beleg Zuckerbäckerei B");
    // Auch das Ereignis der unsichtbaren Person nicht (Präfixsuche).
    expect(JSON.stringify((await searchNotes(viewerA, { q: "Zuckerbäckergeselle" })).hits)).toBe("[]");
  });

  it("Bearbeiter A + Betrachter B sieht die Beziehung beider Familien, nicht aber die Person ohne Familie", async () => {
    const text = JSON.stringify((await searchNotes(editorAB, { q: "Zuckerbäckerei" })).hits);
    expect(text).toContain("Hochzeitsnotiz");
    expect(text).toContain("Verlobung");
    expect(text).toContain("Testquelle Suche B");
    expect(text).not.toContain(`${P}x1`);
  });

  it("ohne Familie: keine Treffer, auch nicht sinngemäß", async () => {
    process.env.SEARCH_MIN_SIMILARITY = "0.1";
    try {
      const r = await searchNotes(nobody, { q: "Zuckerbäckerei Schuster" });
      expect(r.hits).toEqual([]);
    } finally {
      delete process.env.SEARCH_MIN_SIMILARITY;
    }
  });

  it("Volltext: Umlaute gefaltet, Präfix, Hervorhebung im Ausschnitt", async () => {
    for (const q of ["Oelmuehle", "ölmühle", "OELMÜHLE"]) {
      const hit = (await searchNotes(viewerA, { q })).hits.find((h) => h.personId === `${P}a1`);
      expect(hit, q).toBeTruthy();
      expect(hit!.match === "text" || hit!.match === "beides").toBe(true);
      expect(hit!.snippet.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Ölmühle"]);
    }
    // Präfix: „Zuckerbäck“ trifft „Zuckerbäckermeister“ (Ereignis).
    const ev = (await searchNotes(viewerA, { q: "Zuckerbäck", filter: "ereignisse" })).hits;
    expect(ev.map((h) => h.kindLabel)).toEqual(["Beruf"]);
    expect(ev[0].snippet.parts.find((p) => p.mark)?.text).toBe("Zuckerbäckermeister");
  });

  it("GEDCOM-Kürzel als Ereignisname erscheint im Treffer deutsch — Ereignis und Beleg daran", async () => {
    // Wie nach dem Import von `1 EVEN` / `2 TYPE MARR`: CUSTOM mit dem Kürzel als Bezeichnung.
    await prisma.event.create({ data: { id: `${P}e-marr`, personId: `${P}a1`, type: "CUSTOM", label: "MARR", notes: "Trauung in der Kupferschmiede" } });
    await prisma.citation.create({ data: { id: `${P}c-marr`, sourceId: `${P}s2`, personId: `${P}a1`, eventId: `${P}e-marr`, fact: "EVENT", text: "Eintrag Kupferschmiede" } });
    try {
      await syncSearchIndex();
      const hits = (await searchNotes(viewerA, { q: "Kupferschmiede" })).hits.filter((h) => h.personId === `${P}a1`);
      expect(hits.map((h) => h.kindLabel).sort()).toEqual(["Beleg zu „Heirat“", "Heirat"]);
      const [chunk] = await prisma.searchChunk.findMany({ where: { eventId: `${P}e-marr` }, select: { context: true } });
      expect(chunk.context).toBe("Sonstiges Ereignis: Heirat");
      // Gespeichert bleibt, was in der Datei stand.
      expect((await prisma.event.findUniqueOrThrow({ where: { id: `${P}e-marr` } })).label).toBe("MARR");
    } finally {
      await prisma.citation.deleteMany({ where: { id: `${P}c-marr` } });
      await prisma.event.deleteMany({ where: { id: `${P}e-marr` } });
    }
  });

  it("Filter nach Art", async () => {
    const q = await searchNotes(editorAB, { q: "Zuckerbäckerei", filter: "quellen" });
    expect(q.hits.every((h) => h.kind === "SOURCE")).toBe(true);
    const b = await searchNotes(editorAB, { q: "Zuckerbäckerei", filter: "belege" });
    expect(b.hits.map((h) => h.source?.title).sort()).toEqual(["Testquelle Suche A", "Testquelle Suche B"]);
  });

  it("sinngemäß: Treffer ohne gemeinsames Wort — nur über der Schwelle und nur sichtbar", async () => {
    process.env.SEARCH_MIN_SIMILARITY = "0.3";
    try {
      const r = await searchNotes(viewerA, { q: "Schuhmacher" });
      expect(r.semantic).toBe("aktiv");
      const hit = r.hits.find((h) => h.personId === `${P}a2`);
      expect(hit?.match).toBe("sinn");
      expect(hit?.similarity).toBeGreaterThan(0.3);
      // Die Person ohne Familie („auch Schuster“) bleibt für A verborgen, der Admin sieht sie.
      expect(r.hits.some((h) => h.personId === `${P}x1`)).toBe(false);
      expect((await searchNotes(admin, { q: "Schuhmacher" })).hits.some((h) => h.personId === `${P}x1`)).toBe(true);
      process.env.SEARCH_MIN_SIMILARITY = "0.95";
      expect((await searchNotes(viewerA, { q: "Schuhmacher" })).hits.some((h) => h.personId === `${P}a2`)).toBe(false);
    } finally {
      delete process.env.SEARCH_MIN_SIMILARITY;
    }
  });

  it("ohne Modell: nur Volltext", async () => {
    setEmbedderForTests(null); // SEARCH_EMBEDDINGS=off in vitest.config.ts
    try {
      const r = await searchNotes(viewerA, { q: "Ölmühle" });
      expect(r.semantic).toBe("aus");
      expect(r.hits.some((h) => h.personId === `${P}a1`)).toBe(true);
    } finally {
      setEmbedderForTests(fakeEmbed);
    }
  });

  describe("Wortfolge in Anführungszeichen", () => {
    const ids = (r: { hits: { personId: string | null }[] }) => r.hits.map((h) => h.personId).filter((id) => id?.startsWith(P));
    const W = (...xs: string[]) => xs.map((x) => P + x);

    it("ohne Anführungszeichen: Wörter mit ODER — auch Texte mit nur einem der Wörter", async () => {
      const r = await searchNotes(viewerA, { q: "Balduin Quastenberg" });
      expect(ids(r)).toEqual(expect.arrayContaining(W("w1", "w2", "w3", "w4", "w5")));
    });

    it("nur Texte mit den Wörtern direkt hintereinander, gleich mit welchen Anführungszeichen", async () => {
      for (const q of [`"Balduin Quastenberg"`, "„balduin QUASTENBERG“", "»Balduin Quastenberg«", `"Balduin Quastenberg`]) {
        expect(ids(await searchNotes(viewerA, { q })).sort(), q).toEqual(W("w1", "w2", "w5"));
      }
      // Umgekehrte Reihenfolge ist eine andere Wortfolge.
      expect(ids(await searchNotes(viewerA, { q: `"Quastenberg Balduin"` }))).toEqual([]);
    });

    it("keine sinngemäßen Treffer ohne die Wortfolge — auch bei niedriger Schwelle", async () => {
      process.env.SEARCH_MIN_SIMILARITY = "0.05";
      try {
        // Ohne Anführungszeichen kommt a2 („Flickschuster“) sinngemäß dazu …
        const loose = await searchNotes(viewerA, { q: "Balduin Quastenberg Schuhmacher" });
        expect(loose.semantic).toBe("aktiv");
        expect(ids(loose)).toContain(`${P}a2`);
        // … mit Wortfolge nicht, und w3/w4 (beide Wörter, aber nicht hintereinander) auch nicht.
        const r = await searchNotes(viewerA, { q: `"Balduin Quastenberg" Schuhmacher` });
        expect(r.semantic).toBe("aktiv");
        expect(ids(r).sort()).toEqual(W("w1", "w2", "w5"));
        expect(r.hits.every((h) => h.match !== "sinn")).toBe(true);
      } finally {
        delete process.env.SEARCH_MIN_SIMILARITY;
      }
    });

    it("gemischt: übrige Wörter ordnen nur den Rang; mehrere Wortfolgen sind alle Pflicht", async () => {
      const r = await searchNotes(viewerA, { q: `"Balduin Quastenberg" Hufschmied` });
      expect(ids(r)[0]).toBe(`${P}w1`);
      expect(ids(r).sort()).toEqual(W("w1", "w2", "w5"));
      expect(r.hits[0].snippet.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Balduin Quastenberg", "Hufschmied"]);
      expect(ids(await searchNotes(viewerA, { q: `"Balduin Quastenberg" "am Mühlbach"` }))).toEqual(W("w1"));
      expect(ids(await searchNotes(viewerA, { q: `"Balduin Quastenberg" "Zuckerbäckerei"` }))).toEqual([]);
    });

    it("ein Wort in Anführungszeichen: genau dieses Wort, kein Wortanfang", async () => {
      // „Quastenberg“ ohne Anführungszeichen trifft auch „Quastenbergs“ (Präfix); w4 enthält beides.
      await prisma.person.update({ where: { id: `${P}w4` }, data: { notes: "Die Quastenbergs zogen fort." } });
      try {
        await syncSearchIndex();
        expect(ids(await searchNotes(viewerA, { q: "Quastenberg" }))).toContain(`${P}w4`);
        const exact = ids(await searchNotes(viewerA, { q: `"Quastenberg"` }));
        expect(exact).not.toContain(`${P}w4`);
        expect(exact).toEqual(expect.arrayContaining(W("w1", "w2", "w3", "w5")));
      } finally {
        await prisma.person.update({ where: { id: `${P}w4` }, data: { notes: "Balduin aus Quastenberg, die Quastenbergs zogen fort." } });
        await syncSearchIndex();
      }
    });

    it("Ausschnitt um die Wortfolge, nicht um das erste einzelne Wort", async () => {
      const hit = (await searchNotes(viewerA, { q: `"Balduin Quastenberg"` })).hits.find((h) => h.personId === `${P}w5`)!;
      expect(hit.snippet.text.startsWith("…")).toBe(true);
      expect(hit.snippet.parts.filter((p) => p.mark).map((p) => p.text)).toEqual(["Balduin Quastenberg"]);
    });

    it("Rechte unverändert: Familie B bleibt für Betrachter A verborgen, der Admin sieht sie", async () => {
      expect(ids(await searchNotes(viewerA, { q: `"Balduin Quastenberg"` }))).not.toContain(`${P}bw`);
      expect(ids(await searchNotes(admin, { q: `"Balduin Quastenberg"` }))).toContain(`${P}bw`);
      expect(await searchNotes(nobody, { q: `"Balduin Quastenberg"` })).toMatchObject({ hits: [] });
    });

    it("Operatoren in der Wortfolge sind nur Text; leere Anführungszeichen wie ohne", async () => {
      expect((await searchNotes(viewerA, { q: `"Balduin & !Quastenberg <-> :*"` })).hits.map((h) => h.personId).sort()).toEqual(
        W("w1", "w2", "w5"),
      );
      expect(ids(await searchNotes(viewerA, { q: `"" Hufschmied` })).sort()).toEqual(W("w1", "w3"));
    });
  });

  it("Abgleich: Änderung, geleerter Text, gelöschter Eintrag — nichts veraltet, nichts doppelt", async () => {
    await prisma.person.update({ where: { id: `${P}a1` }, data: { notes: "Jetzt steht hier Windmühlenflügel." } });
    await prisma.person.update({ where: { id: `${P}a2` }, data: { notes: "   " } });
    await prisma.event.delete({ where: { id: `${P}e1` } });
    const res = await syncSearchIndex();
    expect(res.changed).toBeGreaterThanOrEqual(1);
    expect(res.removed).toBeGreaterThanOrEqual(1);
    expect((await searchNotes(viewerA, { q: "Ölmühle" })).hits.some((h) => h.personId === `${P}a1`)).toBe(false);
    expect((await searchNotes(viewerA, { q: "Windmühlenflügel" })).hits.map((h) => h.personId)).toContain(`${P}a1`);
    expect((await searchNotes(viewerA, { q: "Zuckerbäckermeister" })).hits).toEqual([]);
    const rows = await prisma.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM "SearchChunk" WHERE "personId" IN (${`${P}a1`}, ${`${P}a2`})`;
    expect(rows[0].n).toBe(1);
    // Zweiter Lauf ohne Änderung: nichts zu tun.
    const again = await syncSearchIndex();
    expect(again.changed + again.removed).toBe(0);
  });

  it("Rechte folgen dem heutigen Stand: Familie entzogen → sofort unsichtbar, ohne neuen Abgleich", async () => {
    await prisma.personFamily.delete({ where: { personId_familyId: { personId: `${P}a1`, familyId: FAM_A } } });
    try {
      expect((await searchNotes(viewerA, { q: "Windmühlenflügel" })).hits).toEqual([]);
    } finally {
      await prisma.personFamily.create({ data: { personId: `${P}a1`, familyId: FAM_A } });
    }
  });

  it("Träger gewechselt (wie beim Zusammenführen), Index noch alt: Treffer bleibt verborgen", async () => {
    await prisma.event.create({ data: { id: `${P}e3`, personId: `${P}a1`, type: "CUSTOM", label: "Notiz", notes: "Kesselflickerwagen" } });
    await syncSearchIndex();
    expect((await searchNotes(viewerA, { q: "Kesselflickerwagen" })).hits.map((h) => h.personId)).toEqual([`${P}a1`]);
    // Ereignis wandert zu einer für A unsichtbaren Person — ohne Abgleich.
    await prisma.event.update({ where: { id: `${P}e3` }, data: { personId: `${P}b1` } });
    expect((await searchNotes(viewerA, { q: "Kesselflickerwagen" })).hits).toEqual([]);
    const res = await syncSearchIndex();
    expect(res.changed).toBe(1);
    expect((await searchNotes(viewerA, { q: "Kesselflickerwagen" })).hits).toEqual([]);
    expect((await searchNotes(editorAB, { q: "Kesselflickerwagen" })).hits.map((h) => h.personId)).toEqual([`${P}b1`]);
  });

  it("MCP search_notes: gleiche Rechte, Ausgabe gegen das Schema geprüft", async () => {
    const connect = async (sc: Scope) => {
      const via = { channel: "MCP" as const, tokenId: null, level: "READ" as const };
      const server = createMcpServer({
        label: "test",
        allowWrite: false,
        authorize: async (need) => ({ ok: true, user: {} as never, scope: { ...sc, via }, level: need, keyId: null }),
      });
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "vitest", version: "1.0.0" });
      await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
      await client.listTools(); // danach prüft der Client jedes Ergebnis gegen das Ausgabeschema
      return client;
    };
    const call = async (sc: Scope, args: Record<string, unknown>) => {
      const res = (await (await connect(sc)).callTool({ name: "search_notes", arguments: args })) as {
        isError?: boolean;
        structuredContent?: { semantic: string; hits: { personId?: string; sourceId?: string; snippet: string; match: string }[] };
      };
      expect(res.isError ?? false).toBe(false);
      return res.structuredContent!;
    };
    const viewer = await call(viewerA, { query: "Zuckerbäckerei" });
    expect(viewer.hits.map((h) => h.personId)).toContain(`${P}a1`);
    expect(JSON.stringify(viewer)).not.toContain(`${P}b1`);
    expect(JSON.stringify(viewer)).not.toContain("Hochzeitsnotiz");
    const sources = await call(editorAB, { query: "Zuckerbäckerei", kind: "quellen" });
    expect(sources.hits.map((h) => h.sourceId).sort()).toEqual([`${P}s1`, `${P}s2`]);
    expect((await call(nobody, { query: "Zuckerbäckerei" })).hits).toEqual([]);
  });

  it("Stand des Index nur für Administratoren", async () => {
    const info = await searchIndexInfo(admin);
    expect(info.chunks).toBeGreaterThan(0);
    expect(info.embedded).toBeGreaterThan(0);
    await expect(searchIndexInfo(viewerA)).rejects.toThrow(/Berechtigung/);
  });
  it("Import hält den Index zurück: Sperre sichtbar für andere Verbindungen, frei nach Rollback", async () => {
    expect(await importLockHeld()).toBe(false);
    const ROLLBACK = new Error("rollback");
    let seenInside = false;
    await expect(
      prisma.$transaction(async (tx) => {
        await markImportInTx(tx);
        // importLockHeld fragt über eine andere Verbindung — wie ein anderer Prozess.
        seenInside = await importLockHeld();
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
    expect(seenInside).toBe(true);
    expect(await importLockHeld()).toBe(false);
  });

  it("Import-Dienst (auch Vorschau mit dryRun) setzt beide Zeichen und gibt sie wieder frei", async () => {
    let insideDb = false;
    const ROLLBACK = new Error("rollback");
    await expect(
      prisma.$transaction(async (tx) => {
        await applyGenealogyImport(admin, {}, { tx, onInvalid: "skip", dryRun: true });
        insideDb = await importLockHeld();
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
    expect(insideDb).toBe(true);
    // Ohne äußere Transaktion: im Prozess gehalten, solange er läuft; danach frei.
    const running = applyGenealogyImport(admin, {}, { onInvalid: "skip" });
    expect(await searchHeld()).toBe(true);
    await running;
    expect(await searchHeld()).toBe(false);
  });

  it("Abgleich während eines Imports: hört auf (deferred), schreibt nichts, holt danach nach", async () => {
    await prisma.event.create({ data: { id: `${P}e4`, personId: `${P}a1`, type: "CUSTOM", label: "Notiz", notes: "Ofensetzerzunft" } });
    const held = await syncSearchIndex({ shouldYield: async () => true });
    expect(held).toMatchObject({ deferred: true, changed: 0, chunksWritten: 0, embedded: 0 });
    expect((await searchNotes(admin, { q: "Ofensetzerzunft" })).hits).toEqual([]);
    const free = await syncSearchIndex({ shouldYield: async () => false, pause: async () => undefined });
    expect(free.deferred).toBe(false);
    expect(free.changed).toBeGreaterThanOrEqual(1);
    expect(free.reconcileMs + free.embedMs).toBeLessThanOrEqual(free.ms);
    expect((await searchNotes(admin, { q: "Ofensetzerzunft" })).hits.map((h) => h.personId)).toEqual([`${P}a1`]);
  });

  it("Zeitplan: wartet während eines Imports sichtbar, läuft danach wieder", async () => {
    await prisma.event.create({ data: { id: `${P}e5`, personId: `${P}a1`, type: "CUSTOM", label: "Notiz", notes: "Glockengießerei" } });
    await withSearchHold(async () => {
      expect(indexerStatus().waiting).toBe(true);
      await runSearchSyncNow();
      const st = indexerStatus();
      expect(st.waiting).toBe(true);
      expect(st.waitingSince).not.toBeNull();
      expect((await searchNotes(admin, { q: "Glockengießerei" })).hits).toEqual([]);
    });
    await runSearchSyncNow();
    expect(indexerStatus().waiting).toBe(false);
    expect((await searchNotes(admin, { q: "Glockengießerei" })).hits.map((h) => h.personId)).toEqual([`${P}a1`]);
  }, 60_000);
});
