/**
 * Messung „Arbeitsspeicher und Blockaden beim GEDCOM-Import“ — nur gegen die
 * Mock-Datenbank, ohne Suchindex-Zeitplan und ohne Modell.
 *
 * Ablauf (über dieselben Dienste wie die App):
 *   1. Vorschau + Übernehmen einer synthetischen Datei A (`--persons`)
 *   2. dieselbe Datei erneut: Vorschau + Übernehmen (alles wiedererkannt)
 *   3. eine zweite Datei B (`--second`, andere Kennung, ähnliche Namen):
 *      Vorschau mit Vorschlägen gegen den Bestand + Übernehmen
 *   4. Volltext-Abgleich des Suchindex (ohne Einbetten)
 * Je Schritt (lib/gedcom-import/probe.ts): Dauer, Heap/RSS am Ende und als
 * Höchstwert, längste Blockade der Ereignisschleife. Zwischen den Phasen
 * räumt eine Speicherbereinigung auf; „danach“ ist der Heap, der bleibt.
 *
 * `--dump <datei>` schreibt am Ende eine kanonische Form aller Ergebnisse
 * (Pläne, Datensätze, Herkunft, Rohdaten, Protokoll — IDs durch stabile
 * Namen ersetzt), um zwei Stände auf Gleichheit zu vergleichen:
 *   npx tsx scripts/bench-import-memory.ts --compare a.json b.json
 *
 * Aufruf (vorher `npm run mock:setup`, danach wieder):
 *   npx tsx scripts/bench-import-memory.ts --persons 3000 --second 1500
 * Mit knapper Heap-Grenze:
 *   NODE_OPTIONS=--max-old-space-size=512 npx tsx scripts/bench-import-memory.ts …
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

import { syntheticGedcom } from "./synthetic-gedcom";

const argv = process.argv;
const flag = (name: string) => argv.includes(`--${name}`);
const opt = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i > 0 ? argv[i + 1] : undefined;
};

if (flag("compare")) {
  const i = argv.indexOf("--compare");
  compare(argv[i + 1], argv[i + 2]);
  process.exit(0);
}

if (existsSync(".env")) process.loadEnvFile(".env");
const url = process.env.MOCK_DATABASE_URL ?? "";
if (!/_(mock|test)(\?|$)/.test(url)) {
  console.error("Nur gegen eine Mock-/Test-Datenbank (MOCK_DATABASE_URL …_mock).");
  process.exit(1);
}
process.env.DATABASE_URL = url;
(process.env as Record<string, string>).NODE_ENV ??= "production";
process.env.PLACE_AUTO_ASSIGN ??= "off";
process.env.SEARCH_EMBEDDINGS = "off";
process.env.SEARCH_AUTO_INDEX = "off";

const PERSONS = Number(opt("persons") ?? 3000);
const SECOND = Number(opt("second") ?? Math.round(PERSONS / 2));
const DUMP = opt("dump");
const SKIP = new Set((opt("skip") ?? "").split(",").filter(Boolean));

// Gleiche Reihenfolge der IDs in jedem Lauf: newId (lib/services/imports.ts)
// = Zeitstempel + Zufall. Mit fortlaufendem „Zufall“ folgt die Reihenfolge der
// IDs der Reihenfolge des Anlegens — Gleichstände, die nach ID entschieden
// werden (Vorschläge, Partner-Reihenfolge), fallen in jedem Lauf gleich aus.
{
  const nodeCrypto = createRequire(`${process.cwd()}/`)("node:crypto") as { randomBytes: (n: number) => Buffer };
  let counter = 0n;
  nodeCrypto.randomBytes = (n: number) => {
    const b = Buffer.alloc(n);
    let c = ++counter;
    // Zähler vorn (newId kürzt hinten), big-endian: Textreihenfolge = Zählreihenfolge.
    for (let i = Math.min(n, 8) - 1; i >= 0 && c > 0n; i--, c >>= 8n) b[i] = Number(c & 255n);
    return b;
  };
}
setFlagsFromString("--expose-gc");
const gc = runInNewContext("gc") as () => void;
const mb = (b: number) => Math.round(b / 1048576);

type Step = { name: string; ms: number; heapMb: number; rssMb: number; heapPeakMb: number; rssPeakMb: number; blockMs: number };
const runs: { label: string; steps: Step[]; longest: number }[] = [];

function table(label: string, steps: Step[], longest: number) {
  const total = steps.reduce((a, s) => a + s.ms, 0);
  const heap = Math.max(...steps.map((s) => s.heapPeakMb));
  const rss = Math.max(...steps.map((s) => s.rssPeakMb));
  console.log(`\n### ${label} (${(total / 1000).toFixed(1)} s, Heap max ${heap} MB, RSS max ${rss} MB, längste Blockade ${longest} ms)\n`);
  console.log("| Schritt | Zeit | Heap max | RSS max | Heap danach | längste Blockade |");
  console.log("|---|---|---|---|---|---|");
  for (const s of steps) console.log(`| ${s.name} | ${s.ms} ms | ${s.heapPeakMb} MB | ${s.rssPeakMb} MB | ${s.heapMb} MB | ${s.blockMs} ms |`);
}

function settle(label: string) {
  gc();
  const m = process.memoryUsage();
  console.log(`[bench] nach ${label}: Heap ${mb(m.heapUsed)} MB, RSS ${mb(m.rss)} MB (nach Speicherbereinigung)`);
}

async function main() {
  const { prisma } = await import("../lib/prisma");
  const { scopeForEmail } = await import("../lib/services/context");
  const { startGedcomImport, applyGedcomImport } = await import("../lib/services/gedcom-import");
  const { setImportProbeSink, withImportSteps } = await import("../lib/gedcom-import/probe");
  const { syncSearchIndex } = await import("../lib/search/sync");
  setImportProbeSink((label, steps, longest) => {
    runs.push({ label, steps, longest });
    table(label, steps, longest);
  });

  const admin = await scopeForEmail("admin@example.test");
  if (!admin) throw new Error("Mock-Admin fehlt — npm run mock:setup");
  const { heap_size_limit } = (await import("node:v8")).getHeapStatistics();
  console.log(`[bench] Node ${process.version}, Heap-Grenze ${mb(heap_size_limit)} MB`);
  settle("Start");

  const guidA = "0B5E7A11-0000-4000-8000-00000000000A";
  const guidB = "0B5E7A11-0000-4000-8000-00000000000B";
  const fileA = Buffer.from(syntheticGedcom(PERSONS, guidA, 42), "utf8");
  console.log(`[bench] Datei A: ${PERSONS} Personen, ${mb(fileA.length)} MB`);

  const phase = async (name: string, bytes: Buffer) => {
    const t = performance.now();
    const plan = await startGedcomImport(admin, { fileName: `${name}.ged`, bytes });
    console.log(`[bench] ${name}: Vorschau ${Math.round(performance.now() - t)} ms, ${plan.suggestions} mit Vorschlag`);
    settle(`Vorschau ${name}`);
    const t2 = performance.now();
    const r = await applyGedcomImport(admin, plan.batchId, {});
    console.log(`[bench] ${name}: Übernehmen ${Math.round(performance.now() - t2)} ms`);
    settle(`Übernehmen ${name}`);
    return { plan, r };
  };

  await phase("A", fileA);
  if (!SKIP.has("reimport")) await phase("A-erneut", fileA);
  if (!SKIP.has("second") && SECOND > 0) {
    const fileB = Buffer.from(syntheticGedcom(SECOND, guidB, 4242), "utf8");
    console.log(`[bench] Datei B: ${SECOND} Personen, ${mb(fileB.length)} MB`);
    await phase("B", fileB);
  }
  if (!SKIP.has("fulltext")) {
    await withImportSteps("Volltext-Abgleich", async () => {
      const r = await syncSearchIndex({ skipEmbeddings: true });
      console.log(`[bench] Volltext: ${r.changed} Einträge, ${r.chunksWritten} Abschnitte, ${r.reconcileMs} ms`);
    });
    settle("Volltext");
  }

  if (DUMP) {
    const out = await dump(prisma);
    writeFileSync(DUMP, JSON.stringify(out));
    console.log(`[bench] Ergebnis-Abbild: ${DUMP} (${Object.entries(out.tables).map(([k, v]) => `${k} ${v.length}`).join(", ")})`);
    for (const [k, v] of Object.entries(out.tables)) console.log(`[bench]   ${k}: ${sha(JSON.stringify(v))}`);
  }
  await prisma.$disconnect();
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Kanonisches Abbild der Ergebnisse
// ---------------------------------------------------------------------------

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Zeit- und Laufzeitfelder sowie eigene Kennungen fallen weg; IDs werden zu stabilen Namen. */
const DROP = new Set(["id", "createdAt", "updatedAt", "importedAt", "finishedAt", "durationMs", "changeSetId", "embeddedAt", "storageKey", "fileSha256", "fileSizeBytes", "lastImportAt"]);

async function dump(prisma: typeof import("../lib/prisma").prisma) {
  const batches = await prisma.importBatch.findMany({ orderBy: { createdAt: "asc" } });
  const names = new Map<string, string>();
  batches.forEach((b, i) => names.set(b.id, `B${i + 1}`));
  const trees = [...new Set(batches.map((b) => b.sourceTreeId).filter((t): t is string => Boolean(t)))];
  const treeName = new Map(trees.map((t, i) => [t, `T${i + 1}`]));
  const links = await prisma.importLink.findMany({ where: { sourceTreeId: { in: trees } } });
  // Stabile Namen: Baum + Art + Schlüssel der Quelle (erster Link gewinnt, sortiert).
  const sorted = [...links].sort((a, b) => `${treeName.get(a.sourceTreeId!)}|${a.entityType}|${a.externalKey}`.localeCompare(`${treeName.get(b.sourceTreeId!)}|${b.entityType}|${b.externalKey}`));
  for (const l of sorted) {
    const entity = l.personId ?? l.relationshipId ?? l.eventId ?? l.personNameId ?? l.citationId ?? l.sourceId ?? l.mediaId;
    const label = `${treeName.get(l.sourceTreeId!)}:${l.entityType}:${l.externalKey}`;
    if (entity && !names.has(entity)) names.set(entity, label);
    names.set(l.id, `L:${label}`);
  }
  const mapStr = (s: string): string => {
    const n = names.get(s);
    if (n) return n;
    let out = s;
    for (const [t, tn] of treeName) if (out.includes(t)) out = out.split(t).join(tn);
    for (const b of batches) if (out.includes(b.id)) out = out.split(b.id).join(names.get(b.id)!);
    return /^c[a-z0-9]{24}$/.test(out) ? "?id" : out;
  };
  const canon = (v: unknown, key?: string): unknown => {
    if (v instanceof Date) return key === "supersededAt" || key === "mergedAt" ? true : v.toISOString();
    if (typeof v === "string") return mapStr(v);
    if (Array.isArray(v)) {
      const arr = v.map((x) => canon(x));
      // Listen von IDs (personIds, familyIds) sind Mengen.
      return arr.every((x) => typeof x === "string") && /Ids$/.test(key ?? "") ? [...arr].sort() : arr;
    }
    if (v && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) if (!DROP.has(k)) o[k] = canon(x, k);
      return o;
    }
    return v;
  };
  const rows = (list: unknown[], fix?: (o: Record<string, unknown>) => void) =>
    list
      .map((r) => {
        const o = canon(r) as Record<string, unknown>;
        fix?.(o);
        return stable(o);
      })
      .sort();
  // Partnerschaft: Reihenfolge der beiden Personen folgt den (zufälligen) IDs.
  const pair = (o: Record<string, unknown>) => {
    if (o.type === "PARTNER_OF") [o.fromPersonId, o.toPersonId] = [o.fromPersonId, o.toPersonId].sort();
  };
  // Fingerabdrücke enthalten IDs (z.B. die Beziehung eines Belegs) und
  // unterscheiden sich deshalb zwischen Läufen; verglichen wird, ob der Link
  // zum heutigen Stand seines Datensatzes passt (wie updateIfUnchanged).
  const { loadRowsForFingerprint } = await import("../lib/services/imports");
  const { importFingerprint } = await import("../lib/import-fingerprint");
  const hashOk = new Map<string, boolean>();
  for (const entity of [...new Set(links.map((l) => l.entityType))]) {
    const of = links.filter((l) => l.entityType === entity);
    const entityIds = of.map((l) => (l.personId ?? l.relationshipId ?? l.eventId ?? l.personNameId ?? l.citationId ?? l.sourceId ?? l.mediaId)!);
    const rowsBy = await loadRowsForFingerprint(prisma, entity as never, entityIds);
    of.forEach((l, i) => {
      const row = rowsBy.get(entityIds[i]);
      hashOk.set(l.id, Boolean(row) && importFingerprint(entity as never, row!) === l.importHash);
    });
  }
  const linkRows = links.map((l) => ({ ...l, importHash: hashOk.get(l.id) ? "passt" : "abweichend" }));
  const ids = (kind: string) => links.map((l) => (l as Record<string, unknown>)[kind] as string | null).filter((x): x is string => Boolean(x));
  const batchIds = batches.map((b) => b.id);
  const personIds = ids("personId");
  const plans: unknown[] = [];
  const { getObjectBuffer } = await import("../lib/storage");
  for (const b of batches) {
    const buf = await getObjectBuffer(`imports/${b.id}.plan.json`).catch(() => null);
    if (buf) plans.push(JSON.parse(buf.toString("utf8")));
  }
  return {
    tables: {
      plans: plans.map((p) => {
        const o = canon(p) as Record<string, unknown>;
        if (o.links && typeof o.links === "object") delete (o.links as Record<string, unknown>).durationMs;
        // Einträge in fester Reihenfolge (Fehlende tragen Link-Namen)
        o.items = (o.items as unknown[]).map(stable).sort();
        return stable(o);
      }),
      batches: rows(batches),
      persons: rows(await prisma.person.findMany({ where: { id: { in: personIds } } })),
      personFamilies: rows(await prisma.personFamily.findMany({ where: { personId: { in: personIds } } })),
      names: rows(await prisma.personName.findMany({ where: { id: { in: ids("personNameId") } } })),
      relationships: rows(await prisma.relationship.findMany({ where: { id: { in: ids("relationshipId") } } }), pair),
      events: rows(await prisma.event.findMany({ where: { id: { in: ids("eventId") } } })),
      sources: rows(await prisma.source.findMany({ where: { id: { in: ids("sourceId") } } })),
      citations: rows(await prisma.citation.findMany({ where: { id: { in: ids("citationId") } } })),
      importLinks: rows(linkRows),
      externalIds: rows(await prisma.externalId.findMany({ where: { batchId: { in: batchIds } } })),
      rawRecords: rows(await prisma.importRawRecord.findMany({ where: { batchId: { in: batchIds } } })),
      audit: rows(
        await prisma.auditLog.findMany({
          where: { OR: [{ entityType: "Person", entityId: { in: personIds } }, { entityType: "ImportBatch", entityId: { in: batchIds } }] },
        }),
      ),
    },
  };
}

function compare(a: string, b: string) {
  const A = JSON.parse(readFileSync(a, "utf8")) as { tables: Record<string, string[]> };
  const B = JSON.parse(readFileSync(b, "utf8")) as { tables: Record<string, string[]> };
  let same = true;
  for (const k of new Set([...Object.keys(A.tables), ...Object.keys(B.tables)])) {
    const x = A.tables[k] ?? [];
    const y = B.tables[k] ?? [];
    const eq = x.length === y.length && x.every((r, i) => r === y[i]);
    console.log(`${eq ? "gleich " : "ANDERS "} ${k}: ${x.length} / ${y.length} Zeilen`);
    if (!eq) {
      same = false;
      const sx = new Set(x);
      const sy = new Set(y);
      const onlyA = x.filter((r) => !sy.has(r)).slice(0, 3);
      const onlyB = y.filter((r) => !sx.has(r)).slice(0, 3);
      for (const r of onlyA) console.log(`   nur in A: ${r.slice(0, 600)}`);
      for (const r of onlyB) console.log(`   nur in B: ${r.slice(0, 600)}`);
    }
  }
  console.log(same ? "\nErgebnis: identisch" : "\nErgebnis: Unterschiede");
  if (!same) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
