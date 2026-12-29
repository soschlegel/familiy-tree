/**
 * Downloads in Stücken (lib/download.ts, lib/zip-stream.ts,
 * lib/services/export-archive.ts): Inhalt vollständig, Fehler mitten im Strom
 * brechen ab, Abbruch durch den Browser beendet die Arbeit, fehlende Bilder
 * kippen das Archiv nicht. Ohne Datenbank.
 */
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import JSZip from "jszip";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { downloadResponse, textBytes } from "@/lib/download";
import { activeRequests } from "@/lib/search/throttle";
import { exportArchive } from "@/lib/services/export-archive";
import { zipStream, type ZipEntry } from "@/lib/zip-stream";
import { collect } from "./collect";

const bytes = (s: string) => new TextEncoder().encode(s);
const request = (init: RequestInit = {}) => new Request("http://localhost/api/export", init);
const file = (chunks: AsyncGenerator<Uint8Array>) => ({ name: "stammbaum_2026-01-01.json", type: "application/json; charset=utf-8", chunks });
const tick = () => new Promise((r) => setTimeout(r, 5));

/** Quelle, die mitzählt, wie weit gelesen und ob aufgeräumt wurde. */
function source(total: number, failAt = Infinity) {
  const state = { made: 0, closed: false };
  async function* chunks() {
    try {
      for (let i = 0; i < total; i++) {
        if (i === failAt) throw new Error("Datenbank weg");
        state.made++;
        yield bytes(`Stück ${i};`);
      }
    } finally {
      state.closed = true;
    }
  }
  return { state, chunks: chunks() };
}

afterEach(() => vi.restoreAllMocks());

describe("Antwort in Stücken", () => {
  it("Text kommt unverändert an, in wenigen größeren Stücken", async () => {
    const parts = Array.from({ length: 5000 }, (_, i) => `Zeile ${i} – Größe äöü 🌳\n`);
    const sizes: number[] = [];
    async function* counted() {
      for await (const c of textBytes((async function* () { yield* parts; })())) {
        sizes.push(c.length);
        yield c;
      }
    }
    const res = await downloadResponse(request(), file(counted()));
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="stammbaum_2026-01-01.json"');
    expect(await res.text()).toBe(parts.join(""));
    expect(sizes.length).toBeGreaterThan(1);
    expect(sizes.length).toBeLessThan(10);
    expect(activeRequests()).toBe(0);
  });

  it("rechnet nur, was der Browser abnimmt", async () => {
    const { state, chunks } = source(100);
    const reader = (await downloadResponse(request(), file(chunks))).body!.getReader();
    await tick();
    expect(state.made).toBe(1);
    await reader.read();
    await reader.read();
    await tick();
    expect(state.made).toBe(2);
    await reader.cancel();
  });

  it("Fehler vor dem ersten Stück: gewöhnliche Ausnahme (die Route antwortet mit Statuscode)", async () => {
    await expect(downloadResponse(request(), file(source(3, 0).chunks))).rejects.toThrow("Datenbank weg");
    expect(activeRequests()).toBe(0);
  });

  it("Fehler mitten im Strom: Lesen scheitert statt still zu enden, der Server protokolliert", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { state, chunks } = source(10, 3);
    const res = await downloadResponse(request(), file(chunks));
    expect(res.status).toBe(200);
    await expect(res.text()).rejects.toThrow("Datenbank weg");
    expect(log).toHaveBeenCalledOnce();
    expect(state).toEqual({ made: 3, closed: true });
    expect(activeRequests()).toBe(0);
  });

  it("Abbruch durch den Browser (Strom oder Verbindung): keine weitere Arbeit, aufgeräumt", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const a = source(1000);
    const reader = (await downloadResponse(request(), file(a.chunks))).body!.getReader();
    await reader.read();
    await reader.read();
    expect(activeRequests()).toBe(1);
    await reader.cancel();
    await tick();
    expect(a.state).toEqual({ made: 2, closed: true });

    // Verbindung weg, bevor jemand den Strom liest.
    const b = source(1000);
    const gone = new AbortController();
    await downloadResponse(request({ signal: gone.signal }), file(b.chunks));
    gone.abort();
    await tick();
    expect(b.state).toEqual({ made: 1, closed: true });
    expect(activeRequests()).toBe(0);
    expect(log).not.toHaveBeenCalled();
  });

  it("HEAD-Anfrage: nur Kopfzeilen, nichts bleibt offen", async () => {
    const { state, chunks } = source(1000);
    const res = await downloadResponse(request({ method: "HEAD" }), file(chunks));
    expect(res.body).toBeNull();
    await tick();
    expect(state.closed).toBe(true);
    expect(activeRequests()).toBe(0);
  });
});

describe("ZIP in Stücken", () => {
  it("lässt sich wieder lesen: Ordner, Umlaute im Namen, komprimierter Strom, leere Datei", async () => {
    const text = Array.from({ length: 20_000 }, (_, i) => `Zeile ${i} äöü\n`).join("");
    const image = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256));
    const zipped = await collect(
      zipStream([
        { name: "groß.txt", chunks: textBytes((async function* () { yield* text.match(/[\s\S]{1,777}/g)!; })()) },
        { name: "media/" },
        { name: "media/Müller 1.webp", content: image },
        { name: "leer.txt", content: Buffer.alloc(0) },
        { name: "leer-strom.txt", chunks: (async function* () {})() },
      ]),
    );
    expect(zipped.length).toBeLessThan(text.length / 2);
    const zip = await JSZip.loadAsync(zipped, { checkCRC32: true });
    expect(Object.keys(zip.files)).toEqual(["groß.txt", "media/", "media/Müller 1.webp", "leer.txt", "leer-strom.txt"]);
    expect(zip.files["media/"].dir).toBe(true);
    expect(await zip.file("groß.txt")!.async("string")).toBe(text);
    expect(await zip.file("media/Müller 1.webp")!.async("nodebuffer")).toEqual(image);
    expect(await zip.file("leer.txt")!.async("string")).toBe("");
    expect(await zip.file("leer-strom.txt")!.async("string")).toBe("");
  });

  it("mehr als 65 535 Dateien (ZIP64)", async () => {
    const count = 65_540;
    function* entries(): Generator<ZipEntry> {
      for (let i = 0; i < count; i++) yield { name: `${i}`, content: bytes(String(i % 10)) };
    }
    const zip = await JSZip.loadAsync(await collect(zipStream(entries())));
    expect(Object.keys(zip.files)).toHaveLength(count);
    expect(await zip.file(String(count - 1))!.async("string")).toBe("9");
  }, 60_000);

  it("Fehler in der Quelle bricht das Archiv ab; vorzeitiges Ende räumt die Quelle auf", async () => {
    await expect(collect(zipStream([{ name: "a", chunks: source(10, 4).chunks }]))).rejects.toThrow("Datenbank weg");

    const { state, chunks } = source(1_000_000);
    const zip = zipStream([{ name: "a", chunks }]);
    await zip.next();
    await zip.next();
    await zip.return(undefined);
    await tick();
    expect(state.closed).toBe(true);
    expect(state.made).toBeLessThan(1_000_000);
  });
});

describe("Archiv eines Exports", () => {
  let dir: string;
  const before = process.env.MEDIA_DIR;
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "export-test-"));
    process.env.MEDIA_DIR = dir;
    await mkdir(path.join(dir, "originals"));
    await writeFile(path.join(dir, "originals", "a.webp"), "Bild A");
  });
  afterAll(async () => {
    process.env.MEDIA_DIR = before;
    await rm(dir, { recursive: true, force: true });
  });
  const main = () => textBytes((async function* () { yield "Inhalt"; })());
  const open = async (files: [string, string][], note?: string) => JSZip.loadAsync(await collect(exportArchive("stammbaum.json", main(), new Map(files), note)), { checkCRC32: true });

  it("alle Bilder da: kein Hinweis", async () => {
    const zip = await open([["A.webp", "originals/a.webp"]]);
    expect(Object.keys(zip.files)).toEqual(["stammbaum.json", "media/", "media/A.webp"]);
    expect(await zip.file("media/A.webp")!.async("string")).toBe("Bild A");
  });

  it("fehlende und unlesbare Bilder: übersprungen, HINWEIS.txt nennt die Anzahl", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const zip = await open([["B.webp", "originals/fehlt.webp"], ["A.webp", "originals/a.webp"], ["C.webp", "../verboten"]], "Zusatz.\n");
    expect(Object.keys(zip.files)).toEqual(["stammbaum.json", "media/", "media/A.webp", "HINWEIS.txt"]);
    expect(await zip.file("HINWEIS.txt")!.async("string")).toBe("2 Bilddateien konnten nicht gelesen werden und fehlen in diesem Archiv.\nZusatz.\n");
    expect(log).toHaveBeenCalledOnce();
    const one = await open([["B.webp", "originals/fehlt.webp"]]);
    expect(await one.file("HINWEIS.txt")!.async("string")).toBe("1 Bilddatei konnte nicht gelesen werden und fehlt in diesem Archiv.\n");
  });
});
