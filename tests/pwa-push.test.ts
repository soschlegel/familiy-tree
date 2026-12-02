/**
 * Service Worker (lib/pwa/service-worker.ts): Push-Mitteilungen in einer
 * nachgebildeten Worker-Umgebung — `push` zeigt die Mitteilung,
 * `notificationclick` öffnet nur Ziele dieser App (vorhandenes Fenster
 * fokussieren bzw. neues öffnen), `pushsubscriptionchange` meldet das neue
 * Abo an. Lebenszyklus und fetch: tests/pwa.test.ts.
 */
import { describe, expect, it } from "vitest";

import { NOTIFICATION_ICON, PUSH_SUBSCRIPTIONS_API, serviceWorkerSource } from "@/lib/pwa/service-worker";

const ORIGIN = "https://stammbaum.example.test";

type FakeClient = { url: string; focused: boolean; navigatedTo: string | null; focus: () => Promise<FakeClient>; navigate: (u: string) => Promise<FakeClient> };

function client(url: string): FakeClient {
  const c: FakeClient = {
    url,
    focused: false,
    navigatedTo: null,
    focus: async () => {
      c.focused = true;
      return c;
    },
    navigate: async (u: string) => {
      c.navigatedTo = u;
      return c;
    },
  };
  return c;
}

function loadWorker(windows: FakeClient[] = []) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const fetched: { url: string; init: RequestInit }[] = [];
  const subscribed: unknown[] = [];
  const self = {
    location: new URL(`${ORIGIN}/`),
    addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] = fn),
    skipWaiting: async () => undefined,
    clients: {
      claim: async () => undefined,
      matchAll: async () => windows,
      openWindow: async (u: string) => void opened.push(u),
    },
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => void shown.push({ title, options }),
      pushManager: {
        subscribe: async (opts: unknown) => {
          subscribed.push(opts);
          return { endpoint: "https://push.example.test/neu", toJSON: () => ({ endpoint: "https://push.example.test/neu", keys: {} }) };
        },
      },
    },
  };
  const fakeFetch = async (url: string, init: RequestInit) => {
    fetched.push({ url, init });
    return new Response(null, { status: 201 });
  };
  new Function("self", "caches", "fetch", "Response", "Request", "URL", serviceWorkerSource("v1"))(
    self,
    {},
    fakeFetch,
    Response,
    Request,
    URL,
  );

  const fire = async (type: string, event: Record<string, unknown>) => {
    let done: Promise<unknown> = Promise.resolve();
    listeners[type]({ ...event, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
  };
  const push = (data: unknown) =>
    fire("push", {
      data:
        data === null
          ? null
          : {
              json: () => (typeof data === "string" ? JSON.parse(data) : data),
            },
    });
  const click = (url: unknown) => {
    const n = { data: { url }, closed: false, close: () => void (n.closed = true) };
    return fire("notificationclick", { notification: n }).then(() => n);
  };
  return { fire, push, click, shown, opened, fetched, subscribed };
}

describe("Service Worker: push", () => {
  it("zeigt Titel, Text, Symbol und Kennung; Ziel als Adresse dieser App", async () => {
    const w = loadWorker();
    await w.push({ title: "Heute Geburtstag", body: "Anna Beispiel wird heute 34", url: "/people/p1", tag: "birthday-today-2026-06-01" });
    expect(w.shown).toEqual([
      {
        title: "Heute Geburtstag",
        options: expect.objectContaining({
          body: "Anna Beispiel wird heute 34",
          icon: NOTIFICATION_ICON,
          tag: "birthday-today-2026-06-01",
          lang: "de",
          data: { url: `${ORIGIN}/people/p1` },
        }),
      },
    ]);
  });

  it("fremde oder kaputte Ziele werden zur Startseite", async () => {
    const w = loadWorker();
    await w.push({ title: "X", url: "https://fremd.example.test/phish" });
    await w.push({ title: "X", url: "//fremd.example.test/x" });
    await w.push({ title: "X", url: 42 });
    expect(w.shown.map((s) => (s.options.data as { url: string }).url)).toEqual([`${ORIGIN}/`, `${ORIGIN}/`, `${ORIGIN}/`]);
  });

  it("ohne oder mit unlesbaren Daten trotzdem eine Mitteilung (Pflicht der Browser)", async () => {
    const w = loadWorker();
    await w.push(null);
    await w.push("{kein json");
    expect(w.shown.map((s) => s.title)).toEqual(["Stammbaum", "Stammbaum"]);
    expect(w.shown[0].options.tag).toBeUndefined();
  });
});

describe("Service Worker: notificationclick", () => {
  it("schließt die Mitteilung und fokussiert ein Fenster, das schon das Ziel zeigt", async () => {
    const same = client(`${ORIGIN}/people/p1`);
    const other = client(`${ORIGIN}/tree`);
    const w = loadWorker([other, same]);
    const n = await w.click(`${ORIGIN}/people/p1`);
    expect(n.closed).toBe(true);
    expect(same.focused).toBe(true);
    expect(other.focused).toBe(false);
    expect(w.opened).toEqual([]);
  });

  it("sonst ein vorhandenes Fenster dieser App fokussieren und dorthin navigieren", async () => {
    const fremd = client("https://fremd.example.test/");
    const own = client(`${ORIGIN}/tree`);
    const w = loadWorker([fremd, own]);
    await w.click(`${ORIGIN}/people/p2`);
    expect(fremd.focused).toBe(false);
    expect(own.focused).toBe(true);
    expect(own.navigatedTo).toBe(`${ORIGIN}/people/p2`);
    expect(w.opened).toEqual([]);
  });

  it("ohne Fenster ein neues öffnen — nur mit Ziel dieser App", async () => {
    const w = loadWorker([]);
    await w.click(`${ORIGIN}/people/p3`);
    await w.click("https://fremd.example.test/x");
    expect(w.opened).toEqual([`${ORIGIN}/people/p3`, `${ORIGIN}/`]);
  });
});

describe("Service Worker: pushsubscriptionchange", () => {
  it("erneuert das Abo mit dem alten Schlüssel, meldet es an und das alte ab", async () => {
    const w = loadWorker();
    const key = new Uint8Array([1, 2, 3]);
    await w.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://push.example.test/alt", options: { applicationServerKey: key } } });
    expect(w.subscribed).toEqual([{ userVisibleOnly: true, applicationServerKey: key }]);
    expect(w.fetched.map((f) => [f.url, f.init.method, f.init.credentials, JSON.parse(String(f.init.body))])).toEqual([
      [PUSH_SUBSCRIPTIONS_API, "POST", "same-origin", { endpoint: "https://push.example.test/neu", keys: {} }],
      [PUSH_SUBSCRIPTIONS_API, "DELETE", "same-origin", { endpoint: "https://push.example.test/alt" }],
    ]);
  });

  it("liefert der Browser das neue Abo mit, wird es direkt angemeldet", async () => {
    const w = loadWorker();
    const neu = { endpoint: "https://push.example.test/x", toJSON: () => ({ endpoint: "https://push.example.test/x" }) };
    await w.fire("pushsubscriptionchange", { oldSubscription: null, newSubscription: neu });
    expect(w.subscribed).toEqual([]);
    expect(w.fetched.map((f) => f.init.method)).toEqual(["POST"]);
  });
});
