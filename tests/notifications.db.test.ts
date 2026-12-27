/**
 * Push-Benachrichtigungen gegen die Mock-Datenbank (lib/notifications/ und
 * /api/push/…): Geräte an- und abmelden (nur eigene, Übernahme einer
 * bekannten Push-Adresse), Lauf der Geburtstags-Erinnerungen mit
 * Versandprotokoll (kein Doppelversand, auch nicht bei zwei Läufen
 * zugleich), Aufräumen abgelaufener Abos (410/404), Freigabe nach
 * gescheiterter Zustellung, Rechte (nur sichtbare Personen), Kandidaten nur
 * für Benutzer mit Abo. `web-push` wird nie aufgerufen (Ersatz über
 * setPushSenderForTests).
 *
 * Legt eigene Personen, Abos und Protokolleinträge an und räumt sie ab.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ current: null as null | { user: { id: string; role: string } } }));
vi.mock("@/lib/auth", () => ({ auth: async () => session.current }));

import { prisma } from "@/lib/prisma";
import { loadScope } from "@/lib/scope";
import { favoriteBirthdayCandidates, loadBirthdayPersons, type UserBirthdayCandidates } from "@/lib/notifications/candidates";
import { setPushSenderForTests, type PushSender } from "@/lib/notifications/push";
import { generateVapidKeys, VAPID_ACTIVE_KEY, VAPID_SETTING_KEY } from "@/lib/notifications/vapid";
import { runBirthdayNotifications } from "@/lib/notifications/run";
import { isAllowedPushEndpoint, subscribe, unsubscribe } from "@/lib/notifications/subscriptions";
import { GET as statusGet } from "@/app/api/push/route";
import { POST as subPost, DELETE as subDelete } from "@/app/api/push/subscriptions/route";
import { DELETE as subIdDelete } from "@/app/api/push/subscriptions/[id]/route";
import { POST as testPost } from "@/app/api/push/test/route";
import { mockDbSkipReason } from "./db-ready";

const skipReason = await mockDbSkipReason();
if (skipReason) console.warn(`\n[tests] Push-Tests übersprungen: ${skipReason}\n`);

const ADMIN = "mock-user-admin";
const EDITOR = "mock-user-editor"; // A: EDITOR, B: VIEWER
const VIEWER = "mock-user-viewer"; // A: VIEWER
const NOFAMILY = "mock-user-nofamily";

const P = {
  a: "vitest-push-a", // Familie A, Geburtstag am Stichtag
  a7: "vitest-push-a7", // Familie A, Geburtstag in 7 Tagen
  b: "vitest-push-b", // Familie B, Geburtstag am Stichtag
  c: "vitest-push-c", // Familie C (Bearbeiter und Leser ohne Zugang)
  none: "vitest-push-none", // ohne Familie (nur Admin)
  dead: "vitest-push-dead", // Familie A, verstorben
  marked: "vitest-push-marked", // Familie A, nur als verstorben markiert (ohne Sterbedaten)
};
const ALL = Object.values(P);
const EP = "https://push.example.test/vitest-";
// Sonst sind nur die Push-Dienste der Browser-Hersteller erlaubt.
process.env.PUSH_ALLOWED_HOSTS = "push.example.test";
// Zum Speichern des VAPID-Paars nötig; ohne .env (Image-Bau) fehlt es.
process.env.AUTH_SECRET ||= "vitest-geheimnis-fuer-push-0123456789";

/** Stichtag 1.6.2031, 12 Uhr in Berlin. */
const NOW = new Date("2031-06-01T10:00:00Z");
const DAY = "2031-06-01";
// Echtes Paar: Die Variablen gelten nur mit gültigen Schlüsseln (lib/notifications/vapid.ts).
const config = { ...generateVapidKeys(), subject: "mailto:test@example.test" };
const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };

const sub = (name: string) => ({ endpoint: `${EP}${name}`, keys: KEYS });

async function cleanup() {
  await prisma.notificationLog.deleteMany({ where: { personId: { in: ALL } } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { startsWith: EP } } });
  await prisma.person.deleteMany({ where: { id: { in: ALL } } });
}

async function makePerson(id: string, birth: string, families: string[], extra: Record<string, unknown> = {}) {
  await prisma.person.create({
    data: {
      id,
      givenName: "Vitest",
      familyName: id.replace("vitest-push-", "Push "),
      birthDate: new Date(`${birth}T00:00:00Z`),
      families: { create: families.map((familyId) => ({ familyId })) },
      ...extra,
    },
  });
}

/** Ersatz für web-push: merkt Aufrufe, Antwort je Push-Adresse wählbar. */
function fakeSender(fail: Record<string, number | "network"> = {}) {
  const calls: { endpoint: string; payload: Record<string, string> }[] = [];
  const sender: PushSender = async (s, payload) => {
    calls.push({ endpoint: s.endpoint, payload: JSON.parse(payload) });
    const f = Object.entries(fail).find(([k]) => s.endpoint.endsWith(k))?.[1];
    if (f === "network") throw new Error("getaddrinfo ENOTFOUND");
    if (f) throw Object.assign(new Error(`HTTP ${f}`), { statusCode: f });
  };
  setPushSenderForTests(sender);
  return calls;
}

describe.skipIf(Boolean(skipReason))("Push-Benachrichtigungen (Mock-Datenbank)", () => {
  beforeAll(async () => {
    await cleanup();
    await makePerson(P.a, "1990-06-01", ["mock-family-a"]);
    await makePerson(P.a7, "1981-06-08", ["mock-family-a"]);
    await makePerson(P.b, "1970-06-01", ["mock-family-b"]);
    await makePerson(P.c, "1960-06-01", ["mock-family-c"]);
    await makePerson(P.none, "1950-06-01", []);
    await makePerson(P.dead, "1940-06-01", ["mock-family-a"], { deathDate: new Date("2020-01-01T00:00:00Z") });
    await makePerson(P.marked, "1940-06-01", ["mock-family-a"], { deceased: true });
  });

  afterEach(async () => {
    setPushSenderForTests(null);
    session.current = null;
    await prisma.notificationLog.deleteMany({ where: { personId: { in: ALL } } });
    await prisma.pushSubscription.deleteMany({ where: { endpoint: { startsWith: EP } } });
  });

  afterAll(cleanup);

  describe("Geräte", () => {
    it("anmelden legt an; dieselbe Push-Adresse erneut übernimmt den Eintrag (auch für einen anderen Benutzer)", async () => {
      const d1 = await subscribe(VIEWER, sub("geraet"), "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36");
      expect(d1.label).toBe("Android · Chrome");
      const d2 = await subscribe(EDITOR, { ...sub("geraet"), keys: { ...KEYS, auth: "neuerAuthWert123" } }, null);
      expect(d2.id).toBe(d1.id);
      const row = await prisma.pushSubscription.findUniqueOrThrow({ where: { id: d1.id } });
      expect(row.userId).toBe(EDITOR);
      expect(row.auth).toBe("neuerAuthWert123");
      expect(await prisma.pushSubscription.count({ where: { userId: VIEWER, endpoint: { startsWith: EP } } })).toBe(0);
    });

    it("prüft die Eingabe (nur https, Schlüssel in base64url)", async () => {
      await expect(subscribe(VIEWER, { endpoint: "http://push.example.test/x", keys: KEYS }, null)).rejects.toMatchObject({ code: "VALIDATION" });
      // Nur bekannte Push-Dienste — keine beliebigen (internen) Adressen.
      for (const endpoint of ["https://intern.example.test/x", "https://localhost/x", "https://10.0.0.5/x", "https://push.example.test:8443/x", "https://fcm.googleapis.com.fremd.example.test/x"]) {
        await expect(subscribe(VIEWER, { endpoint, keys: KEYS }, null)).rejects.toMatchObject({ code: "VALIDATION" });
      }
      expect(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/abc", {})).toBe(true);
      expect(isAllowedPushEndpoint("https://updates.push.services.mozilla.com/wpush/v2/abc", {})).toBe(true);
      expect(isAllowedPushEndpoint("https://web.push.apple.com/abc", {})).toBe(true);
      expect(isAllowedPushEndpoint("https://push.example.test/x", {})).toBe(false);
      await expect(subscribe(VIEWER, { ...sub("x"), keys: { p256dh: "<script>", auth: "x" } }, null)).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(subscribe(VIEWER, {}, null)).rejects.toMatchObject({ code: "VALIDATION" });
    });

    it("abmelden nur eigene Geräte", async () => {
      const d = await subscribe(VIEWER, sub("eigen"), null);
      await expect(unsubscribe(EDITOR, { id: d.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(unsubscribe(EDITOR, { endpoint: `${EP}eigen` })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await unsubscribe(VIEWER, { endpoint: `${EP}eigen` });
      expect(await prisma.pushSubscription.count({ where: { id: d.id } })).toBe(0);
    });

    it("Cascade: Abos verschwinden mit dem Benutzer", async () => {
      const u = await prisma.user.create({ data: { email: "vitest-push@example.test", status: "ACTIVE" } });
      try {
        await subscribe(u.id, sub("cascade"), null);
        await prisma.notificationLog.create({ data: { userId: u.id, kind: "birthday-today", personId: P.a, day: DAY } });
      } finally {
        await prisma.user.delete({ where: { id: u.id } });
      }
      expect(await prisma.pushSubscription.count({ where: { endpoint: `${EP}cascade` } })).toBe(0);
      expect(await prisma.notificationLog.count({ where: { userId: u.id } })).toBe(0);
    });
  });

  describe("Rechte der Kandidaten", () => {
    it("nur sichtbare Personen — Leser A, Bearbeiter A+B, ohne Familie nichts, Admin alles", async () => {
      const ids = (await Promise.all([P.a, P.b, P.c, P.none].map((id) => Promise.resolve(id)))) as string[];
      const visible = async (userId: string, role: "ADMIN" | "EDITOR" | "VIEWER") =>
        (await loadBirthdayPersons(await loadScope(userId, role), [...ids, "gibt-es-nicht"])).map((p) => p.id).sort();
      expect(await visible(VIEWER, "VIEWER")).toEqual([P.a]);
      expect(await visible(EDITOR, "EDITOR")).toEqual([P.a, P.b].sort());
      expect(await visible(NOFAMILY, "VIEWER")).toEqual([]);
      expect(await visible(ADMIN, "ADMIN")).toEqual([P.a, P.b, P.c, P.none].sort());
    });

    it("Kandidaten nur für aktive Benutzer mit Abo; Favoriten über die Nahtstelle", async () => {
      await subscribe(VIEWER, sub("v"), null);
      await subscribe("mock-user-blocked", sub("blocked"), null);
      const asked: string[] = [];
      const list = await favoriteBirthdayCandidates(async (userId) => {
        asked.push(userId);
        return [P.a, P.c];
      });
      expect(asked).toContain(VIEWER);
      expect(asked).not.toContain("mock-user-blocked");
      expect(asked).not.toContain(EDITOR);
      expect(list.find((c) => c.userId === VIEWER)?.persons.map((p) => p.id)).toEqual([P.a]);
    });

    it("Kandidaten kommen aus den Favoriten des Benutzers (PersonFavorite)", async () => {
      await subscribe(VIEWER, sub("v"), null);
      const mine = async () =>
        (await favoriteBirthdayCandidates()).find((c) => c.userId === VIEWER)?.persons.map((p) => p.id) ?? [];
      expect(await mine()).toEqual([]);
      // P.c ist für den Betrachter nicht sichtbar und fällt heraus.
      await prisma.personFavorite.createMany({
        data: [
          { userId: VIEWER, personId: P.a },
          { userId: VIEWER, personId: P.c },
        ],
        skipDuplicates: true,
      });
      try {
        expect(await mine()).toEqual([P.a]);
      } finally {
        await prisma.personFavorite.deleteMany({ where: { userId: VIEWER } });
      }
    });
  });

  describe("Lauf der Geburtstags-Erinnerungen", () => {
    /** Kandidaten wie die Nahtstelle sie liefert — mit echter Rechteprüfung. */
    const candidates = (favs: Record<string, string[]>) => async (): Promise<UserBirthdayCandidates[]> =>
      favoriteBirthdayCandidates(async (userId) => favs[userId] ?? []);

    beforeEach(async () => {
      await subscribe(VIEWER, sub("viewer-handy"), null);
      await subscribe(VIEWER, sub("viewer-rechner"), null);
      await subscribe(EDITOR, sub("editor"), null);
    });

    it("schickt je Art eine Mitteilung an alle Geräte — nur Sichtbares, nur Lebende", async () => {
      const calls = fakeSender();
      const r = await runBirthdayNotifications({
        now: NOW,
        config,
        timing: { timeZone: "Europe/Berlin", hour: 8 },
        loadCandidates: candidates({ [VIEWER]: [P.a, P.a7, P.b, P.c, P.none, P.dead, P.marked], [EDITOR]: [P.b] }),
      });
      expect(r).toMatchObject({ skipped: null, day: DAY, messages: 3, delivered: 5, alreadySent: 0, released: 0 });
      const forViewer = calls.filter((c) => c.endpoint.includes("viewer"));
      expect(forViewer.map((c) => c.payload.title).sort()).toEqual([
        "Geburtstag in einer Woche",
        "Geburtstag in einer Woche",
        "Heute Geburtstag",
        "Heute Geburtstag",
      ]);
      const today = forViewer.find((c) => c.payload.title === "Heute Geburtstag")!.payload;
      expect(today).toEqual({ title: "Heute Geburtstag", body: "Vitest Push a wird heute 41", url: `/people/${P.a}`, tag: `birthday-today-${DAY}` });
      // Nichts über Familie B, C, ohne Familie oder Verstorbene an den Leser.
      expect(JSON.stringify(forViewer)).not.toMatch(/Push (b|c|none|dead|marked)/);
      const forEditor = calls.filter((c) => c.endpoint.endsWith("editor"));
      expect(forEditor.map((c) => c.payload.body)).toEqual(["Vitest Push b wird heute 61"]);

      const logs = await prisma.notificationLog.findMany({ where: { personId: { in: ALL } }, orderBy: [{ userId: "asc" }, { kind: "asc" }] });
      expect(logs.map((l) => `${l.userId} ${l.kind} ${l.personId} ${l.day}`)).toEqual([
        `${EDITOR} birthday-today ${P.b} ${DAY}`,
        `${VIEWER} birthday-7d ${P.a7} ${DAY}`,
        `${VIEWER} birthday-today ${P.a} ${DAY}`,
      ]);
      const handy = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: `${EP}viewer-handy` } });
      expect(handy.lastSuccessAt).not.toBeNull();
    });

    it("kein Doppelversand: zweiter Lauf (Neustart) und zwei Läufe zugleich schicken nichts doppelt", async () => {
      const calls = fakeSender();
      const opts = { now: NOW, config, timing: { timeZone: "Europe/Berlin", hour: 8 }, loadCandidates: candidates({ [VIEWER]: [P.a] }) };
      const [r1, r2] = await Promise.all([runBirthdayNotifications(opts), runBirthdayNotifications(opts)]);
      expect(r1.messages + r2.messages).toBe(1);
      expect(r1.alreadySent + r2.alreadySent).toBe(1);
      const r3 = await runBirthdayNotifications({ ...opts, now: new Date("2031-06-01T20:00:00Z") });
      expect(r3).toMatchObject({ messages: 0, alreadySent: 1 });
      expect(calls).toHaveLength(2); // eine Mitteilung an zwei Geräte
    });

    it("vor der Versandstunde nichts; ohne VAPID nichts; am Folgetag nichts nachgeholt", async () => {
      const calls = fakeSender();
      const base = { config, timing: { timeZone: "Europe/Berlin", hour: 8 }, loadCandidates: candidates({ [VIEWER]: [P.a] }) };
      expect(await runBirthdayNotifications({ ...base, now: new Date("2031-06-01T05:59:00Z") })).toMatchObject({ skipped: "before-hour" });
      expect(await runBirthdayNotifications({ ...base, now: NOW, config: null })).toMatchObject({ skipped: "no-vapid" });
      expect(await runBirthdayNotifications({ ...base, now: new Date("2031-06-02T10:00:00Z") })).toMatchObject({ day: "2031-06-02", messages: 0 });
      expect(calls).toEqual([]);
    });

    it("abgelaufene Abos (410, 404) werden gelöscht, andere Fehler gezählt", async () => {
      await subscribe(EDITOR, sub("editor-alt"), null);
      fakeSender({ "viewer-handy": 410, "viewer-rechner": 500, "editor-alt": 404 });
      const r = await runBirthdayNotifications({
        now: NOW,
        config,
        timing: { timeZone: "Europe/Berlin", hour: 8 },
        loadCandidates: candidates({ [VIEWER]: [P.a], [EDITOR]: [P.b] }),
      });
      expect(r).toMatchObject({ messages: 1, delivered: 1, released: 1 });
      expect(await prisma.pushSubscription.count({ where: { endpoint: `${EP}viewer-handy` } })).toBe(0);
      expect(await prisma.pushSubscription.count({ where: { endpoint: `${EP}editor-alt` } })).toBe(0);
      const rechner = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: `${EP}viewer-rechner` } });
      expect(rechner.failureCount).toBe(1);
      expect(rechner.lastSuccessAt).toBeNull();
    });

    it("nichts zugestellt → Protokoll wieder frei, späterer Lauf am selben Tag holt nach", async () => {
      fakeSender({ "viewer-handy": "network", "viewer-rechner": 503 });
      const opts = { config, timing: { timeZone: "Europe/Berlin", hour: 8 }, loadCandidates: candidates({ [VIEWER]: [P.a] }) };
      const r1 = await runBirthdayNotifications({ ...opts, now: NOW });
      expect(r1).toMatchObject({ messages: 0, released: 1 });
      expect(await prisma.notificationLog.count({ where: { userId: VIEWER, personId: P.a } })).toBe(0);
      const calls = fakeSender();
      const r2 = await runBirthdayNotifications({ ...opts, now: new Date("2031-06-01T13:15:00Z") });
      expect(r2).toMatchObject({ messages: 1, delivered: 2 });
      expect(calls).toHaveLength(2);
      const ok = await prisma.pushSubscription.findUniqueOrThrow({ where: { endpoint: `${EP}viewer-rechner` } });
      expect(ok.failureCount).toBe(0);
    });
  });

  describe("API /api/push", () => {
    const BASE = "http://localhost:3999";
    const login = (id: string, role: string) => (session.current = { user: { id, role } });
    const json = (method: string, path: string, body?: unknown) =>
      new Request(`${BASE}${path}`, {
        method,
        headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    const params = <T,>(p: T) => ({ params: Promise.resolve(p) }) as never;
    const env = {
      pub: process.env.VAPID_PUBLIC_KEY,
      priv: process.env.VAPID_PRIVATE_KEY,
      subj: process.env.VAPID_SUBJECT,
      off: process.env.PUSH_NOTIFICATIONS,
    };
    const setVapid = (on: boolean) => {
      if (on) {
        process.env.VAPID_PUBLIC_KEY = config.publicKey;
        process.env.VAPID_PRIVATE_KEY = config.privateKey;
        process.env.VAPID_SUBJECT = config.subject;
      } else {
        delete process.env.VAPID_PUBLIC_KEY;
        delete process.env.VAPID_PRIVATE_KEY;
        delete process.env.VAPID_SUBJECT;
      }
    };
    afterAll(() => {
      for (const [k, v] of [
        ["VAPID_PUBLIC_KEY", env.pub],
        ["VAPID_PRIVATE_KEY", env.priv],
        ["VAPID_SUBJECT", env.subj],
        ["PUSH_NOTIFICATIONS", env.off],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });

    it("ohne Anmeldung 401", async () => {
      expect((await statusGet(json("GET", "/api/push"), params({}))).status).toBe(401);
      expect((await testPost(json("POST", "/api/push/test"), params({}))).status).toBe(401);
    });

    it("PUSH_NOTIFICATIONS=off: Stand „abgeschaltet“, Anmelden und Testmitteilung 409", async () => {
      setVapid(true);
      process.env.PUSH_NOTIFICATIONS = "off";
      try {
        login(VIEWER, "VIEWER");
        const res = await statusGet(json("GET", "/api/push"), params({}));
        expect(await res.json()).toEqual({ enabled: false, reason: "disabled", publicKey: null, devices: [] });
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        const post = await subPost(json("POST", "/api/push/subscriptions", sub("api")), params({}));
        expect(post.status).toBe(409);
        expect(JSON.stringify(await post.json())).toContain("abgeschaltet");
        expect((await testPost(json("POST", "/api/push/test"), params({}))).status).toBe(409);
      } finally {
        delete process.env.PUSH_NOTIFICATIONS;
      }
    });

    it("ohne VAPID-Variablen: eingeschaltet mit dem gespeicherten Paar (so läuft es auf dem Server)", async () => {
      setVapid(false);
      login(VIEWER, "VIEWER");
      const status = await (await statusGet(json("GET", "/api/push"), params({}))).json();
      expect(status).toMatchObject({ enabled: true, reason: null });
      const row = await prisma.appSetting.findUniqueOrThrow({ where: { key: VAPID_SETTING_KEY } });
      expect(JSON.parse(row.value).publicKey).toBe(status.publicKey);
      expect((await prisma.appSetting.findUniqueOrThrow({ where: { key: VAPID_ACTIVE_KEY } })).value).toBe(status.publicKey);
      const created = await subPost(json("POST", "/api/push/subscriptions", sub("api-auto")), params({}));
      expect(created.status).toBe(201);
      const calls = fakeSender();
      expect(await (await testPost(json("POST", "/api/push/test"), params({}))).json()).toEqual({ sent: 1, failed: 0, removed: 0 });
      expect(calls).toHaveLength(1);
      await subDelete(json("DELETE", "/api/push/subscriptions", { endpoint: `${EP}api-auto` }), params({}));
    });

    it("mit VAPID: anmelden, Stand mit Gerät, Test an eigene Geräte, fremdes Gerät 404, abmelden", async () => {
      setVapid(true);
      login(VIEWER, "VIEWER");
      const created = await subPost(json("POST", "/api/push/subscriptions", sub("api")), params({}));
      expect(created.status).toBe(201);
      const device = await created.json();
      expect(device.label).toBe("iPhone · Safari");

      const status = await (await statusGet(json("GET", "/api/push"), params({}))).json();
      expect(status.enabled).toBe(true);
      expect(status.publicKey).toBe(config.publicKey);
      expect(status.devices.map((d: { id: string }) => d.id)).toContain(device.id);
      expect(JSON.stringify(status)).not.toContain(KEYS.auth);

      const calls = fakeSender();
      const test = await (await testPost(json("POST", "/api/push/test"), params({}))).json();
      expect(test).toEqual({ sent: 1, failed: 0, removed: 0 });
      expect(calls[0].payload.title).toBe("Stammbaum");

      expect((await subPost(json("POST", "/api/push/subscriptions", { endpoint: "kaputt" }), params({}))).status).toBe(400);

      login(EDITOR, "EDITOR");
      expect((await subIdDelete(json("DELETE", `/api/push/subscriptions/${device.id}`), params({ id: device.id }))).status).toBe(404);
      expect((await subDelete(json("DELETE", "/api/push/subscriptions", { endpoint: `${EP}api` }), params({}))).status).toBe(404);

      login(VIEWER, "VIEWER");
      expect((await subIdDelete(json("DELETE", `/api/push/subscriptions/${device.id}`), params({ id: device.id }))).status).toBe(204);
      expect(await prisma.pushSubscription.count({ where: { id: device.id } })).toBe(0);
    });
  });
});
