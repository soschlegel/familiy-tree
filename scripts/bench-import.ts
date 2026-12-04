/**
 * Messung „großer GEDCOM-Import und Suchindex“ — nur gegen die Mock-Datenbank.
 *
 * Erzeugt eine synthetische GEDCOM-Datei (erfundene Namen, Orte und Texte),
 * führt Vorschau und Import über dieselben Dienste wie die App aus, lässt den
 * Suchindex-Zeitplan wie im Server laufen und misst im selben Prozess:
 *  - Dauer Vorschau, Übernehmen, Abgleich (Volltext), Einbetten,
 *  - RSS-Spitze je Abschnitt,
 *  - „Reaktionszeit“: alle 500 ms eine typische Seitenabfrage (Personenliste
 *    mit Namen + Zählung) plus Verzögerung der Ereignisschleife.
 * Ein zweiter, kleinerer Import startet, während noch eingebettet wird
 * (wie beim erneuten Einlesen kurz nach einem Import).
 *
 * Aufruf (Modell aus einem vorhandenen Cache, sonst aus dem Netz):
 *   npx tsx scripts/bench-import.ts --persons 3000 --minutes 8
 * Umgebung: MOCK_DATABASE_URL (aus .env), TRANSFORMERS_CACHE_DIR.
 * Die angelegten Daten bleiben liegen — danach `npm run mock:setup`.
 */
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { monitorEventLoopDelay } from "node:perf_hooks";

import { syntheticGedcom } from "./synthetic-gedcom";

if (existsSync(".env")) process.loadEnvFile(".env");
const url = process.env.MOCK_DATABASE_URL ?? "";
if (!/_(mock|test)(\?|$)/.test(url)) {
  console.error("Nur gegen eine Mock-/Test-Datenbank (MOCK_DATABASE_URL …_mock).");
  process.exit(1);
}
process.env.DATABASE_URL = url;
(process.env as Record<string, string>).NODE_ENV ??= "production";
process.env.PLACE_AUTO_ASSIGN ??= "off";

const arg = (name: string, def: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const PERSONS = arg("persons", 3000);
const SECOND = arg("second", Math.round(PERSONS / 5));
const MAX_MIN = arg("minutes", 8);

// ---------------------------------------------------------------------------
// Messen
// ---------------------------------------------------------------------------

type Stat = { name: string; t0: number; t1?: number; rssMax: number; probes: number[]; lagMax: number };
const stats: Stat[] = [];
let cur: Stat | null = null;
const T0 = Date.now();
const mb = (b: number) => Math.round(b / 1048576);
const sec = (ms: number) => (ms / 1000).toFixed(1);

function phase(name: string) {
  if (cur) cur.t1 = Date.now();
  cur = { name, t0: Date.now(), rssMax: process.memoryUsage().rss, probes: [], lagMax: 0 };
  stats.push(cur);
  console.log(`[bench] +${sec(Date.now() - T0)} s  ${name}`);
}

const pct = (a: number[], p: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

async function main() {
  const { prisma } = await import("../lib/prisma");
  const { scopeForEmail } = await import("../lib/services/context");
  const { startGedcomImport, applyGedcomImport } = await import("../lib/services/gedcom-import");
  const sched = await import("../lib/search/schedule");
  const { searchIndexCounts } = await import("../lib/search/sync");

  const admin = await scopeForEmail("admin@example.test");
  if (!admin) throw new Error("Mock-Admin fehlt — npm run mock:setup");

  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  const rssTimer = setInterval(() => {
    if (cur) cur.rssMax = Math.max(cur.rssMax, process.memoryUsage().rss);
  }, 200);
  let probing = false;
  const probeTimer = setInterval(async () => {
    if (probing || !cur) return;
    probing = true;
    const s = cur;
    const t = performance.now();
    try {
      await prisma.person.findMany({ take: 50, orderBy: { updatedAt: "desc" }, include: { names: true } });
      await prisma.person.count();
    } catch {
      /* während Messung egal */
    }
    s.probes.push(performance.now() - t);
    s.lagMax = Math.max(s.lagMax, lag.max / 1e6);
    lag.reset();
    probing = false;
  }, 500);

  // Phasen des Index aus dem Zeitplan mitschreiben
  let lastIdx = "";
  const idxTimer = setInterval(() => {
    const st = sched.indexerStatus() as { progress: { phase: string } | null; running: boolean; waiting?: boolean };
    const p = st.running ? (st.progress?.phase ?? "start") : st.waiting ? "wartet" : "ruht";
    if (p !== lastIdx) {
      console.log(`[bench] +${sec(Date.now() - T0)} s    Index: ${p}`);
      lastIdx = p;
    }
  }, 250);

  phase("Leerlauf (Bestand abgleichen)");
  sched.startSearchIndexer();
  await new Promise((r) => setTimeout(r, 8000));
  await sched.runSearchSyncNow();

  const guid = randomUUID();
  const file = Buffer.from(syntheticGedcom(PERSONS, guid), "utf8");
  console.log(`[bench] Datei: ${PERSONS} Personen, ${mb(file.length)} MB`);

  phase("Vorschau");
  const plan = await startGedcomImport(admin, { fileName: "bench.ged", bytes: file });
  phase("Übernehmen");
  await applyGedcomImport(admin, plan.batchId, {});
  phase("Index nach Import");
  const deadline = Date.now() + MAX_MIN * 60_000;
  const secondAt = Date.now() + 20_000;
  let secondDone = false;
  let secondEnd = Infinity;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    if (!secondDone && Date.now() > secondAt) {
      secondDone = true;
      const f2 = Buffer.from(syntheticGedcom(SECOND, randomUUID(), 43), "utf8");
      phase("Zweite Vorschau (während Index)");
      const p2 = await startGedcomImport(admin, { fileName: "bench2.ged", bytes: f2 });
      phase("Zweites Übernehmen");
      await applyGedcomImport(admin, p2.batchId, {});
      phase("Index nach zweitem Import");
      secondEnd = Date.now();
    }
    const c = await searchIndexCounts();
    const st = sched.indexerStatus();
    if (Date.now() > secondEnd + 5000 && !st.running && c.embedded === c.chunks) break;
  }
  phase("Ende");
  const counts = await searchIndexCounts();
  clearInterval(rssTimer);
  clearInterval(probeTimer);
  clearInterval(idxTimer);

  console.log("\n| Abschnitt | Dauer | RSS-Spitze | Abfrage p50 / p95 / max | Ereignisschleife max |");
  console.log("|---|---|---|---|---|");
  for (const s of stats.slice(0, -1)) {
    console.log(
      `| ${s.name} | ${sec((s.t1 ?? Date.now()) - s.t0)} s | ${mb(s.rssMax)} MB | ` +
        `${Math.round(pct(s.probes, 0.5))} / ${Math.round(pct(s.probes, 0.95))} / ${Math.round(Math.max(0, ...s.probes))} ms | ${Math.round(s.lagMax)} ms |`,
    );
  }
  console.log(`\nIndex: ${counts.chunks} Abschnitte, ${counts.embedded} mit Vektor, ${counts.entries} Einträge`);
  await prisma.$disconnect();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
