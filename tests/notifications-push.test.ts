/**
 * Push-Grundlage ohne Datenbank: VAPID-Angaben aus der Umgebung (fehlend oder
 * unbrauchbar = aus), Aufruf von `web-push` (gemockt) mit den richtigen
 * Angaben, Zeitplan nur mit Schlüsseln und abschaltbar, Gerätenamen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const webpush = vi.hoisted(() => ({ sendNotification: vi.fn(async () => ({ statusCode: 201 })) }));
vi.mock("web-push", () => ({ default: webpush }));

const db = vi.hoisted(() => ({
  subs: [] as { id: string; endpoint: string; p256dh: string; auth: string }[],
  updated: [] as unknown[],
  deleted: [] as unknown[],
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    pushSubscription: {
      findMany: async () => db.subs,
      updateMany: async (a: unknown) => (db.updated.push(a), { count: 1 }),
      deleteMany: async (a: unknown) => (db.deleted.push(a), { count: 1 }),
    },
  },
}));

import { pushConfig, pushEnabled, sendToUser } from "@/lib/notifications/push";
import { autoNotifyEnabled, startNotificationScheduler } from "@/lib/notifications/schedule";
import { deviceLabel } from "@/lib/notifications/subscriptions";
import { TEST_MESSAGE } from "@/lib/notifications/birthdays";

const OK = { VAPID_PUBLIC_KEY: "BPub_key-1", VAPID_PRIVATE_KEY: "priv_key-2", VAPID_SUBJECT: "mailto:betrieb@example.test" };

afterEach(() => {
  webpush.sendNotification.mockClear();
  db.subs = [];
  db.updated = [];
  db.deleted = [];
});

describe("pushConfig", () => {
  it("alle drei Werte nötig, sonst aus", () => {
    expect(pushConfig(OK)).toEqual({ publicKey: "BPub_key-1", privateKey: "priv_key-2", subject: "mailto:betrieb@example.test" });
    expect(pushConfig({})).toBeNull();
    expect(pushConfig({ ...OK, VAPID_PRIVATE_KEY: " " })).toBeNull();
    expect(pushEnabled({ ...OK, VAPID_SUBJECT: "" })).toBe(false);
  });

  it("Kontakt als mailto: oder https://, Schlüssel nur base64url", () => {
    expect(pushConfig({ ...OK, VAPID_SUBJECT: "https://stammbaum.example.test" })?.subject).toBe("https://stammbaum.example.test");
    expect(pushConfig({ ...OK, VAPID_SUBJECT: "betrieb@example.test" })).toBeNull();
    expect(pushConfig({ ...OK, VAPID_SUBJECT: "http://unsicher.example.test" })).toBeNull();
    expect(pushConfig({ ...OK, VAPID_PUBLIC_KEY: "abc+/=" })).toBeNull();
  });
});

describe("sendToUser mit web-push", () => {
  it("ruft web-push mit Abo, JSON-Inhalt, VAPID und TTL auf", async () => {
    db.subs = [{ id: "s1", endpoint: "https://push.example.test/1", p256dh: "p", auth: "a" }];
    const r = await sendToUser("u1", TEST_MESSAGE, pushConfig(OK));
    expect(r).toEqual({ sent: 1, failed: 0, removed: 0 });
    expect(webpush.sendNotification).toHaveBeenCalledTimes(1);
    const [sub, payload, options] = webpush.sendNotification.mock.calls[0] as unknown as [unknown, string, Record<string, unknown>];
    expect(sub).toEqual({ endpoint: "https://push.example.test/1", keys: { p256dh: "p", auth: "a" } });
    expect(JSON.parse(payload)).toEqual(TEST_MESSAGE);
    expect(options).toMatchObject({
      vapidDetails: { subject: "mailto:betrieb@example.test", publicKey: "BPub_key-1", privateKey: "priv_key-2" },
      TTL: 86400,
    });
  });

  it("410 vom Push-Dienst löscht das Abo", async () => {
    db.subs = [{ id: "s2", endpoint: "https://push.example.test/2", p256dh: "p", auth: "a" }];
    webpush.sendNotification.mockRejectedValueOnce(Object.assign(new Error("Gone"), { statusCode: 410 }));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await sendToUser("u1", TEST_MESSAGE, pushConfig(OK))).toEqual({ sent: 0, failed: 0, removed: 1 });
    expect(db.deleted).toEqual([{ where: { id: "s2" } }]);
    log.mockRestore();
  });

  it("ohne Konfiguration: nichts verschickt, nichts gelesen", async () => {
    db.subs = [{ id: "s3", endpoint: "https://push.example.test/3", p256dh: "p", auth: "a" }];
    expect(await sendToUser("u1", TEST_MESSAGE, null)).toEqual({ sent: 0, failed: 0, removed: 0 });
    expect(webpush.sendNotification).not.toHaveBeenCalled();
  });
});

describe("Zeitplan", () => {
  it("NOTIFY_AUTO=off/false/0/aus schaltet ab", () => {
    expect(autoNotifyEnabled({})).toBe(true);
    for (const v of ["off", "false", "0", "aus", " OFF "]) expect(autoNotifyEnabled({ NOTIFY_AUTO: v }), v).toBe(false);
  });

  it("startet nur mit VAPID-Schlüsseln und ohne NOTIFY_AUTO=off", () => {
    expect(startNotificationScheduler({})).toBe(false);
    expect(startNotificationScheduler({ ...OK, NOTIFY_AUTO: "off" })).toBe(false);
  });
});

describe("deviceLabel", () => {
  it("System und Browser aus dem User-Agent", () => {
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1")).toBe("iPhone · Safari");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0 Safari/537.36 Edg/130.0")).toBe("Windows · Edge");
    expect(deviceLabel("Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:132.0) Gecko/20100101 Firefox/132.0")).toBe("Mac · Firefox");
    expect(deviceLabel(null)).toBe("Unbekanntes Gerät");
  });
});
