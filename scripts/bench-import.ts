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
// Synthetische Datei
// ---------------------------------------------------------------------------

const GIVEN_M = ["Anton", "Bruno", "Carl", "Dieter", "Emil", "Fritz", "Gustav", "Hugo", "Ingo", "Jost", "Kuno", "Lorenz"];
const GIVEN_F = ["Adele", "Berta", "Clara", "Dora", "Erna", "Frieda", "Greta", "Hilde", "Ida", "Jutta", "Kläre", "Lotte"];
const FAMILY = ["Ackerbrink", "Bergfeld", "Dornhage", "Eschwald", "Feldkamp", "Grünholt", "Haselmoor", "Kleebusch", "Lindhorst", "Moorbeck", "Nesselroth", "Ostwiese", "Quellbach", "Rabenhorst", "Sandeck", "Tannried"];
const PLACES = ["Neudorf", "Altheim", "Bachstedt", "Waldhofen", "Kirchberg am See", "Steinach", "Lindenau", "Mühlhausen-Ost", "Fichtenrode", "Wiesengrund"];
const WORDS = (
  "Hof Acker Ernte Kirche Pfarrer Taufe Pate Schule Lehrer Handwerk Schmied Müller Bäcker Weber Zimmermann Knecht Magd Witwe Erbe Vertrag " +
  "Brand Scheune Vieh Pferd Wagen Reise Auswanderung Hafen Schiff Brief Nachricht Krankheit Fieber Arzt Krieg Lazarett Rückkehr Hochzeit " +
  "Mitgift Haus Garten Wald Fluss Brücke Mühle Markt Steuer Amt Gericht Urkunde Abschrift Register Seite Eintrag Zeuge Vormund Kind"
).split(" ");

let rnd = 42;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
const sentence = (n: number) => {
  const w = Array.from({ length: n }, () => pick(WORDS).toLowerCase());
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  return w.join(" ") + ".";
};
const text = (sentences: number) => Array.from({ length: sentences }, () => sentence(6 + Math.floor(rand() * 10))).join(" ");

/** GEDCOM mit `n` Personen in Paaren, Kindern, vielen Ereignissen, Belegen und Notizen. */
export function syntheticGedcom(n: number, guid: string): string {
  const L: string[] = ["0 HEAD", "1 GEDC", "2 VERS 5.5.1", "1 CHAR UTF-8", "1 SOUR BENCH", "2 NAME Synthetischer Messbaum", `1 _PROJECT_GUID ${guid}`];
  const sources = Math.max(10, Math.round(n / 15));
  for (let s = 1; s <= sources; s++) {
    L.push(`0 @S${s}@ SOUR`, `1 TITL Kirchenbuch ${pick(PLACES)} Band ${s}`, `1 NOTE ${text(3)}`);
  }
  const cite = (lvl: number) => {
    L.push(`${lvl} SOUR @S${1 + Math.floor(rand() * sources)}@`, `${lvl + 1} PAGE Seite ${1 + Math.floor(rand() * 400)}`);
    if (rand() < 0.6) L.push(`${lvl + 1} DATA`, `${lvl + 2} TEXT ${text(2)}`);
  };
  const ev = (tag: string, year: number, withNote: boolean) => {
    L.push(`1 ${tag}`, `2 DATE ${1 + Math.floor(rand() * 28)} MAR ${year}`, `2 PLAC ${pick(PLACES)}`);
    if (withNote) L.push(`2 NOTE ${text(1 + Math.floor(rand() * 3))}`);
    cite(2);
  };
  const fams: string[] = [];
  for (let i = 1; i <= n; i++) {
    const male = i % 2 === 1;
    const born = 1700 + Math.floor(rand() * 220);
    L.push(`0 @I${i}@ INDI`, `1 _UID ${guid.replace(/-/g, "").slice(0, 20)}${String(i).padStart(8, "0")}`);
    L.push(`1 NAME ${pick(male ? GIVEN_M : GIVEN_F)} /${pick(FAMILY)}/`, `1 SEX ${male ? "M" : "F"}`);
    ev("BIRT", born, rand() < 0.4);
    ev("BAPM", born, rand() < 0.3);
    if (born < 1900) ev("DEAT", born + 30 + Math.floor(rand() * 50), rand() < 0.4);
    L.push(`1 OCCU ${pick(["Schmied", "Bauer", "Weber", "Lehrer", "Müller", "Knecht", "Magd", "Händler"])}`, "2 DATE 1890");
    for (let r = 0; r < 2; r++) ev("RESI", born + 20 + r * 10, rand() < 0.5);
    if (rand() < 0.3) ev("CONF", born + 14, true);
    if (rand() < 0.15) ev("EMIG", born + 25, true);
    L.push(`1 NOTE ${text(2 + Math.floor(rand() * 6))}`);
    if (male && i + 1 <= n) {
      const f = `@F${(i + 1) / 2}@`;
      L.push(`1 FAMS ${f}`);
      fams.push(f);
    } else if (!male) L.push(`1 FAMS @F${i / 2}@`);
  }
  // Familien: Ehepaar (2k-1, 2k), Kinder sind zwei Personen eines späteren Paares
  for (let k = 1; k <= Math.floor(n / 2); k++) {
    L.push(`0 @F${k}@ FAM`, `1 HUSB @I${2 * k - 1}@`, `1 WIFE @I${2 * k}@`, "1 MARR", `2 DATE ${1720 + (k % 200)}`, `2 PLAC ${pick(PLACES)}`);
    cite(2);
    const child = 2 * k + 40;
    if (child <= n && k % 3 !== 0) L.push(`1 CHIL @I${child}@`);
  }
  L.push("0 TRLR");
  return L.join("\n") + "\n";
}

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
      const f2 = Buffer.from(syntheticGedcom(SECOND, randomUUID()), "utf8");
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
