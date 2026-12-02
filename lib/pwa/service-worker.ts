/**
 * Quelltext des Service Workers (/sw.js, ausgeliefert von app/sw.js/route.ts).
 * Beschreibung: docs/komponenten/pwa.md.
 *
 * Bewusst klein und von Hand (kein Workbox). Die App zeigt private
 * Familiendaten hinter einer Anmeldung — deshalb gilt:
 *  - Gespeichert wird NUR die Offline-Seite (/offline.html, ohne Daten, ohne
 *    Skript). Keine Seiten, keine API-Antworten, keine Bilder, keine
 *    Build-Dateien (die hält der HTTP-Cache des Browsers ohnehin).
 *  - Seitenaufrufe (Navigation) gehen immer ans Netz und werden nie
 *    gespeichert; nur wenn das Netz fehlt, kommt die Offline-Seite.
 *  - /api/ (Anmeldung, MCP, Bilder, Uploads, Downloads), Anfragen mit
 *    Range-Kopfzeile, alles außer GET und fremde Adressen fasst der Worker
 *    gar nicht an — sie laufen wie ohne ihn.
 *  - Push-Mitteilungen (Geburtstags-Erinnerungen): `push` zeigt die
 *    Mitteilung, `notificationclick` öffnet ihr Ziel — nur Pfade dieser App —
 *    in einem vorhandenen Fenster oder einem neuen; `pushsubscriptionchange`
 *    meldet ein vom Browser erneuertes Abo beim Server an. Keine
 *    Hintergrund-Synchronisation, keine Daten im Cache.
 *  - Jede Version (Build) ist ein neuer Worker mit eigenem Cache; er
 *    übernimmt sofort (skipWaiting/clients.claim) und löscht alte Caches.
 *
 * Rein (nur Text, kein next/*), damit die Regeln testbar sind
 * (tests/pwa.test.ts führt den Text in einer nachgebildeten Worker-Umgebung aus).
 */

import type { BuildInfo } from "@/lib/build-info";

export const OFFLINE_URL = "/offline.html";

/** Dateien, die der Worker bei der Installation vorab lädt. Nur Unpersönliches. */
export const PRECACHE_URLS = [OFFLINE_URL] as const;

/** Präfix aller Caches dieses Workers — beim Aktivieren wird alles andere damit gelöscht. */
export const CACHE_PREFIX = "stammbaum-offline-";

/**
 * Fassung des Worker-Quelltexts. Erhöhen, wenn sich das Verhalten ändert:
 * Der Browser vergleicht /sw.js Byte für Byte und installiert nur bei einem
 * Unterschied neu (im Entwicklungsbetrieb ändert sich die Build-Kennung nicht).
 */
export const SW_REVISION = 2;

/** Symbole der Push-Mitteilungen (public/icons). */
export const NOTIFICATION_ICON = "/icons/icon-192.png";
export const NOTIFICATION_BADGE = "/icons/icon-192.png";

/** API zum An- und Abmelden eines Geräts (app/api/push/subscriptions/route.ts). */
export const PUSH_SUBSCRIPTIONS_API = "/api/push/subscriptions";

/** Nur Zeichen, die gefahrlos in JS-Text und Cache-Namen passen. */
function clean(v: string | null | undefined): string {
  return (v ?? "").replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 64);
}

/**
 * Version des Workers: die Build-Kennung aus lib/build-info.ts (Datum und
 * Commit, im Image gesetzt). Ohne sie (eigener Build, Mock-Umgebung) die
 * beim Bauen erzeugte Kennung APP_BUILD_ID aus next.config.mjs — auch dann
 * ist jeder Build ein neuer Worker. Im Entwicklungsserver „dev“.
 */
export function swVersion(info: BuildInfo, fallback: string | undefined): string {
  if (info.sha) return clean(`${info.date ?? "build"}-${info.sha}`);
  return clean(fallback) || "dev";
}

/** Pfade, die der Worker nie anfasst (Präfixe bzw. genaue Pfade). */
export const BYPASS_PREFIXES = ["/api/", "/_next/"] as const;

export function serviceWorkerSource(version: string): string {
  const v = clean(version) || "dev";
  const cache = CACHE_PREFIX + v;
  return `// Stammbaum — Service Worker (lib/pwa/service-worker.ts). Version ${v}, Fassung ${SW_REVISION}
"use strict";
const CACHE = ${JSON.stringify(cache)};
const PREFIX = ${JSON.stringify(CACHE_PREFIX)};
const PRECACHE = ${JSON.stringify(PRECACHE_URLS)};
const OFFLINE_URL = ${JSON.stringify(OFFLINE_URL)};
const BYPASS = ${JSON.stringify(BYPASS_PREFIXES)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      // Frisch vom Server (nicht aus dem HTTP-Cache), ohne Cookies.
      await cache.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload", credentials: "omit" })));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // Alte Fassungen dieses Workers aufräumen.
      for (const key of await caches.keys()) {
        if (key !== CACHE && key.startsWith(PREFIX)) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

/** Anfragen, die der Worker nie anfasst. */
function untouchable(url, request) {
  if (url.origin !== self.location.origin) return true;
  if (request.method !== "GET") return true;
  if (request.headers.has("range")) return true;
  const p = url.pathname;
  if (p === "/sw.js") return true;
  return BYPASS.some((b) => p.startsWith(b));
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (untouchable(url, request)) return;
  // Nur Seitenaufrufe. Alles andere (Daten der clientseitigen Navigation,
  // Symbole, Schriften) läuft ohne Worker.
  if (request.mode !== "navigate") return;
  // Netz zuerst, Antwort NIE speichern; nur ohne Netz die Offline-Seite.
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(OFFLINE_URL, { cacheName: CACHE })) || Response.error()),
  );
});

// --- Push-Mitteilungen (docs/komponenten/benachrichtigungen.md) ---------------

/** Ziel einer Mitteilung: nur Pfade dieser App, sonst die Startseite. */
function safeTarget(raw) {
  try {
    const url = new URL(typeof raw === "string" && raw ? raw : "/", self.location.origin);
    return url.origin === self.location.origin ? url.href : new URL("/", self.location.origin).href;
  } catch (e) {
    return new URL("/", self.location.origin).href;
  }
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 120) : "Stammbaum";
  const options = {
    body: typeof data.body === "string" ? data.body.slice(0, 400) : "",
    icon: ${JSON.stringify(NOTIFICATION_ICON)},
    badge: ${JSON.stringify(NOTIFICATION_BADGE)},
    lang: "de",
    data: { url: safeTarget(data.url) },
  };
  if (typeof data.tag === "string" && data.tag) options.tag = data.tag.slice(0, 64);
  // Jede Push-Nachricht zeigt eine Mitteilung (Pflicht der Browser).
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeTarget(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const own = windows.filter((c) => new URL(c.url).origin === self.location.origin);
      const exact = own.find((c) => c.url === target);
      if (exact) return exact.focus();
      for (const c of own) {
        try {
          const focused = await c.focus();
          if (focused && focused.navigate) return await focused.navigate(target);
          if (focused) return focused;
        } catch (e) {
          // nächstes Fenster oder neues öffnen
        }
      }
      return self.clients.openWindow(target);
    })(),
  );
});

// Der Browser hat das Abo erneuert: neues Abo beim Server anmelden, altes abmelden.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription;
      let sub = event.newSubscription;
      const key = old && old.options && old.options.applicationServerKey;
      if (!sub && key) sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const send = (method, body) =>
        fetch(${JSON.stringify(PUSH_SUBSCRIPTIONS_API)}, {
          method,
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      if (sub) await send("POST", sub.toJSON());
      if (old && (!sub || old.endpoint !== sub.endpoint)) await send("DELETE", { endpoint: old.endpoint });
    })().catch(() => undefined),
  );
});
`;
}
