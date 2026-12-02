/**
 * Installierbare App (docs/komponenten/pwa.md): Web-Manifest, Symbole,
 * Offline-Seite und der Service Worker — ausgeführt in einer kleinen
 * Nachbildung der Worker-Umgebung. Kernregel: Der Worker speichert nie etwas
 * Persönliches (keine Seiten, keine API-Antworten, keine Bilder).
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import manifest from "@/app/manifest";
import { HELP_LINKS } from "@/lib/help/links";
import {
  CACHE_PREFIX,
  OFFLINE_URL,
  PRECACHE_URLS,
  serviceWorkerSource,
  swVersion,
  SW_REVISION,
} from "@/lib/pwa/service-worker";

const ROOT = path.resolve(__dirname, "..");
const ORIGIN = "https://stammbaum.example.test";

describe("Web-App-Manifest", () => {
  const m = manifest();

  it("ist installierbar: Name, Start, Anzeige, Farben", () => {
    expect(m.name).toBe("Stammbaum");
    expect(m.short_name).toBe("Stammbaum");
    expect(m.id).toBe("/");
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.lang).toBe("de");
    // Papierfarbe aus app/globals.css (--paper: 246 242 234) und Layout.
    expect(m.background_color).toBe("#f6f2ea");
    expect(m.theme_color).toBe("#f6f2ea");
  });

  it("Symbole 192/512 normal und maskierbar — die Dateien gibt es in der angegebenen Größe", async () => {
    const icons = m.icons ?? [];
    const sizes = (purpose: string) => icons.filter((i) => i.purpose === purpose).map((i) => i.sizes);
    expect(sizes("any")).toEqual(["192x192", "512x512"]);
    expect(sizes("maskable")).toEqual(["192x192", "512x512"]);
    for (const icon of icons) {
      const file = path.join(ROOT, "public", icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      const meta = await sharp(file).metadata();
      expect(`${meta.width}x${meta.height}`, icon.src).toBe(icon.sizes);
      expect(meta.format).toBe("png");
    }
  });

  it("Apple-Touch-Icon: 180 px, ohne Durchsichtigkeit (iOS füllt sie schwarz)", async () => {
    const meta = await sharp(path.join(ROOT, "app", "apple-icon.png")).metadata();
    expect([meta.width, meta.height]).toEqual([180, 180]);
    expect(meta.hasAlpha).toBe(false);
  });

  it("Verknüpfungen nur zu vorhandenen Seiten der App", () => {
    const urls = (m.shortcuts ?? []).map((s) => s.url);
    expect(urls).toEqual(["/tree", "/people", "/map"]);
    for (const u of urls) expect(existsSync(path.join(ROOT, "app", u.slice(1), "page.tsx")), u).toBe(true);
  });

  it("kein Teilen-Ziel, keine Mitteilungen", () => {
    const raw = JSON.stringify(m);
    expect(raw).not.toMatch(/share_target|protocol_handlers|gcm_sender_id/);
  });
});

describe("Offline-Seite", () => {
  const html = readFileSync(path.join(ROOT, "public", "offline.html"), "utf8");

  it("liegt unter public/, ohne Skript und ohne nachzuladende Dateien", () => {
    expect(PRECACHE_URLS).toEqual([OFFLINE_URL]);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    // Ohne Netz kann sie nichts nachladen: kein src=/href= auf Dateien.
    expect(html).not.toMatch(/\ssrc=/i);
    expect(html).not.toMatch(/<link\s/i);
    expect(html).toContain("Keine Verbindung");
  });
});

describe("Version des Service Workers", () => {
  it("aus der Build-Angabe, sonst aus der Build-Kennung, sonst „dev“", () => {
    expect(swVersion({ date: "2026.12.01", sha: "abc1234" }, "uuid")).toBe("2026.12.01-abc1234");
    expect(swVersion({ date: null, sha: null }, "1b4e28ba-2fa1-11d2-883f-0016d3cca427")).toBe("1b4e28ba-2fa1-11d2-883f-0016d3cca427");
    expect(swVersion({ date: null, sha: null }, undefined)).toBe("dev");
  });

  it("nur sichere Zeichen im Quelltext", () => {
    const src = serviceWorkerSource('x";alert(1)//');
    expect(src).toContain(JSON.stringify(`${CACHE_PREFIX}xalert1`));
    expect(src).not.toContain("alert(1)");
    expect(swVersion({ date: null, sha: null }, '";</script>')).toBe("script");
  });

  it("ist gültiges JavaScript und nennt Version und Fassung", () => {
    const src = serviceWorkerSource("v1");
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain(`Version v1, Fassung ${SW_REVISION}`);
  });

  it("Ereignisse: Lebenszyklus, fetch und Push — keine Hintergrund-Synchronisation", () => {
    const src = serviceWorkerSource("v1");
    expect(src).not.toMatch(/addEventListener\("(sync|periodicsync|message|backgroundfetch[a-z]*)"/);
    expect(src).not.toMatch(/navigationPreload|cache\.put/);
    // Push-Handler: tests/pwa-push.test.ts.
    expect([...src.matchAll(/addEventListener\("([a-z]+)"/g)].map((m) => m[1])).toEqual([
      "install",
      "activate",
      "fetch",
      "push",
      "notificationclick",
      "pushsubscriptionchange",
    ]);
  });
});

type FakeRequest = { url: string; mode?: string; method?: string; headers?: Record<string, string> };

/**
 * Lädt den Worker in eine Nachbildung der Worker-Umgebung (self, caches,
 * fetch) und gibt Werkzeuge zum Auslösen von install/activate/fetch zurück.
 */
function loadWorker(version: string, opts: { online: boolean; existingCaches?: string[] } = { online: true }) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const stores = new Map<string, Map<string, Response>>();
  for (const name of opts.existingCaches ?? []) stores.set(name, new Map([["/alt", new Response("alt")]]));
  const fetched: string[] = [];
  const calls = { skipWaiting: 0, claim: 0 };
  const self = {
    location: new URL(`${ORIGIN}/`),
    addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] = fn),
    skipWaiting: async () => void calls.skipWaiting++,
    clients: { claim: async () => void calls.claim++ },
  };
  const storeOf = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name)!;
  };
  const key = (r: Request | string) => (typeof r === "string" ? r : new URL(r.url).pathname + new URL(r.url).search);
  const caches = {
    open: async (name: string) => {
      const s = storeOf(name);
      return {
        match: async (r: Request | string) => s.get(key(r))?.clone(),
        put: async (r: Request, res: Response) => void s.set(key(r), res),
        addAll: async (reqs: Request[]) => {
          for (const r of reqs) {
            // Vorab laden ohne Cookies und am HTTP-Cache vorbei.
            expect(r.credentials).toBe("omit");
            expect(r.cache).toBe("reload");
            s.set(key(r), new Response("offline-seite"));
          }
        },
      };
    },
    match: async (u: string, o?: { cacheName?: string }) => (o?.cacheName ? stores.get(o.cacheName)?.get(u)?.clone() : undefined),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const fakeFetch = async (r: Request) => {
    fetched.push(key(r));
    if (!opts.online) throw new TypeError("Failed to fetch");
    return new Response("netz", { status: 200, headers: { "Content-Type": "text/html" } });
  };
  // Im Worker lösen sich relative Adressen gegen dessen Herkunft auf.
  class WorkerRequest extends Request {
    constructor(input: string | Request, init?: RequestInit) {
      super(typeof input === "string" ? new URL(input, self.location).href : input, init);
    }
  }
  new Function("self", "caches", "fetch", "Response", "Request", "URL", serviceWorkerSource(version))(
    self,
    caches,
    fakeFetch,
    Response,
    WorkerRequest,
    URL,
  );

  const lifecycle = async (type: "install" | "activate") => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  const request = async (r: FakeRequest) => {
    const req = new Request(new URL(r.url, ORIGIN).href, { method: r.method ?? "GET", headers: r.headers });
    Object.defineProperty(req, "mode", { value: r.mode ?? "cors" });
    let responded = null as Promise<Response> | null;
    listeners.fetch({ request: req, respondWith: (p: Promise<Response>) => (responded = p), waitUntil: () => undefined });
    return responded ? await responded : null;
  };
  /** Alles, was in irgendeinem Cache liegt. */
  const cached = () => [...stores.entries()].flatMap(([name, s]) => [...s.keys()].map((k) => `${name} ${k}`));
  return { lifecycle, request, stores, cached, fetched, calls };
}

describe("Service Worker: Lebenszyklus und Versionswechsel", () => {
  it("Installation lädt nur die Offline-Seite vorab und übernimmt sofort", async () => {
    const w = loadWorker("v2");
    await w.lifecycle("install");
    expect(w.cached()).toEqual([`${CACHE_PREFIX}v2 ${OFFLINE_URL}`]);
    expect(w.calls.skipWaiting).toBe(1);
  });

  it("Aktivieren löscht alte Caches dieses Workers (fremde bleiben) und übernimmt offene Fenster", async () => {
    const w = loadWorker("v2", { online: true, existingCaches: [`${CACHE_PREFIX}v1`, `${CACHE_PREFIX}dev`, "fremd"] });
    await w.lifecycle("install");
    await w.lifecycle("activate");
    expect([...w.stores.keys()].sort()).toEqual(["fremd", `${CACHE_PREFIX}v2`]);
    expect(w.calls.claim).toBe(1);
  });
});

describe("Service Worker: speichert nichts Persönliches", () => {
  it("Seitenaufruf: immer Netz, Antwort wird nie gespeichert", async () => {
    const w = loadWorker("v1");
    await w.lifecycle("install");
    for (const url of ["/", "/people/p1", "/tree?person=p1", "/hilfe", "/login", "/admin/users"]) {
      const res = await w.request({ url, mode: "navigate" });
      expect(await res!.text(), url).toBe("netz");
    }
    // Nach allen Aufrufen liegt weiterhin nur die Offline-Seite im Cache.
    expect(w.cached()).toEqual([`${CACHE_PREFIX}v1 ${OFFLINE_URL}`]);
  });

  it("ohne Netz: Offline-Seite statt Fehler", async () => {
    const w = loadWorker("v1", { online: false });
    // Installation selbst lädt ohne Netz aus der Nachbildung (addAll).
    await w.lifecycle("install");
    const res = await w.request({ url: "/people/p1", mode: "navigate" });
    expect(await res!.text()).toBe("offline-seite");
  });

  it("ohne Netz und ohne Offline-Seite: Netzfehler (nie eine alte Seite)", async () => {
    const w = loadWorker("v1", { online: false });
    const res = await w.request({ url: "/people/p1", mode: "navigate" });
    expect(res!.type).toBe("error");
  });

  it("API, Anmeldung, MCP, Bilder, Uploads, Build-Dateien, Range, Nicht-GET, fremde Herkunft: nicht angefasst", async () => {
    const w = loadWorker("v1");
    await w.lifecycle("install");
    const untouched: FakeRequest[] = [
      { url: "/api/persons/p1" },
      { url: "/api/media/m1" },
      { url: "/api/media/m1", mode: "navigate" },
      { url: "/api/auth/callback/github?code=x", mode: "navigate" },
      { url: "/api/auth/signout", method: "POST", mode: "navigate" },
      { url: "/api/mcp", method: "POST" },
      { url: "/api/import/gedcom", method: "POST" },
      { url: "/api/export/gedcom", mode: "navigate" },
      { url: "/_next/static/chunks/app-123.js" },
      { url: "/_next/image?url=x" },
      { url: "/people/p1?_rsc=abc" },
      { url: "/people/p1", method: "POST", mode: "navigate" },
      { url: "/tree", mode: "navigate", headers: { range: "bytes=0-1" } },
      { url: "/sw.js" },
      { url: "/icons/icon-192.png" },
      { url: "https://anders.example.test/seite", mode: "navigate" },
    ];
    for (const r of untouched) expect(await w.request(r), `${r.method ?? "GET"} ${r.url}`).toBeNull();
    expect(w.fetched).toEqual([]);
    expect(w.cached()).toEqual([`${CACHE_PREFIX}v1 ${OFFLINE_URL}`]);
  });

  it("nirgends ein cache.put — der einzige Speicherweg ist das Vorabladen", () => {
    const src = serviceWorkerSource("v1");
    expect(src).not.toMatch(/\.put\(/);
    expect(src.match(/addAll\(/g)).toHaveLength(1);
  });
});

describe("Kontexthilfe", () => {
  it("der Hinweis verlinkt die Hilfe „Als App installieren“", () => {
    expect(HELP_LINKS.alsApp).toBe("/hilfe/als-app");
  });
});
