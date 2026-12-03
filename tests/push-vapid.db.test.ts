/**
 * Gespeichertes VAPID-Schlüsselpaar gegen die Mock-Datenbank
 * (lib/notifications/vapid.ts): beim ersten Bedarf genau einmal erzeugt (auch
 * bei gleichzeitigen Aufrufen), privater Schlüssel nur verschlüsselt
 * gespeichert und nirgends im Klartext ausgegeben (Log, Verwaltung,
 * Änderungsgeschichte), Variablen als Übersteuerung (ganz/teilweise),
 * unlesbares Paar → neues Paar und Abos gelöscht, Wechsel zwischen Variablen
 * und gespeichertem Paar löscht die Abos genau einmal, ohne AUTH_SECRET oder
 * abgeschaltet → verständlicher Grund statt Fehler.
 *
 * Löscht die Einträge `push.vapid`/`push.vapid.active` und — beim
 * Schlüsselwechsel — alle Push-Abos der Mock-Datenbank.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { prisma } from "@/lib/prisma";
import { listSettings, scopeForEmail } from "@/lib/services";
import { subscribe } from "@/lib/notifications/subscriptions";
import {
  generateVapidKeys,
  resolvePushConfig,
  storedVapidKeys,
  VAPID_ACTIVE_KEY,
  VAPID_FALLBACK_SUBJECT,
  VAPID_SETTING_KEY,
} from "@/lib/notifications/vapid";
import { mockDbSkipReason } from "./db-ready";

const dbReady = !(await mockDbSkipReason());
if (!dbReady) console.warn("\n[tests] VAPID-Tests übersprungen: Mock-Datenbank nicht erreichbar.\n");

const EP = "https://push.example.test/vitest-vapid-";
const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const USER = "mock-user-viewer";
process.env.PUSH_ALLOWED_HOSTS = "push.example.test";

const ENV_NAMES = ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "AUTH_SECRET", "AUTH_URL", "PUSH_NOTIFICATIONS"] as const;
const saved = Object.fromEntries(ENV_NAMES.map((k) => [k, process.env[k]]));
/** Umgebung ohne Push-Variablen, mit festem Geheimnis. */
const BASE = { AUTH_SECRET: "vitest-geheimnis-fuer-vapid-0123456789", AUTH_URL: "http://localhost:3999" };

async function reset() {
  await prisma.appSetting.deleteMany({ where: { key: { in: [VAPID_SETTING_KEY, VAPID_ACTIVE_KEY] } } });
  await prisma.pushSubscription.deleteMany({ where: { endpoint: { startsWith: EP } } });
}

function setEnv(values: Partial<Record<(typeof ENV_NAMES)[number], string>>) {
  for (const k of ENV_NAMES) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** Alles, was die Funktionen ins Log schreiben. */
function captureLog() {
  const lines: string[] = [];
  const spies = (["log", "warn", "error", "info", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" "))),
  );
  return { lines, restore: () => spies.forEach((s) => s.mockRestore()) };
}

const subCount = () => prisma.pushSubscription.count({ where: { endpoint: { startsWith: EP } } });
const addSub = (name: string) => subscribe(USER, { endpoint: `${EP}${name}`, keys: KEYS }, null);

describe.skipIf(!dbReady)("VAPID-Schlüsselpaar (Mock-Datenbank)", () => {
  let log: ReturnType<typeof captureLog>;

  beforeEach(async () => {
    await reset();
    setEnv(BASE);
    log = captureLog();
  });

  afterEach(() => log.restore());

  afterAll(async () => {
    setEnv(saved as Record<string, string>);
    for (const k of ENV_NAMES) if (saved[k] === undefined) delete process.env[k];
    await reset();
  });

  it("ohne Variablen: beim ersten Bedarf erzeugt, verschlüsselt gespeichert, danach dasselbe Paar", async () => {
    const first = await resolvePushConfig();
    expect(first.source).toBe("stored");
    const config = first.config!;
    expect(config.subject).toBe(VAPID_FALLBACK_SUBJECT);

    const row = await prisma.appSetting.findUniqueOrThrow({ where: { key: VAPID_SETTING_KEY } });
    expect(row.value).not.toContain(config.privateKey);
    const stored = JSON.parse(row.value);
    expect(stored.publicKey).toBe(config.publicKey);
    expect(stored.privateKey).toMatch(/^v1\./);

    const again = await resolvePushConfig();
    expect(again.config).toEqual(config);
    expect(await prisma.appSetting.count({ where: { key: VAPID_SETTING_KEY } })).toBe(1);

    // Nirgends im Klartext: Log, Verwaltung, Änderungsgeschichte.
    expect(log.lines.join("\n")).not.toContain(config.privateKey);
    const admin = (await scopeForEmail("admin@example.test"))!;
    const settings = await listSettings(admin);
    expect(settings.map((s) => s.key)).not.toContain(VAPID_SETTING_KEY);
    expect(JSON.stringify(settings)).not.toContain(config.privateKey);
    expect(await prisma.auditLog.count({ where: { entityId: { in: [VAPID_SETTING_KEY, VAPID_ACTIVE_KEY] } } })).toBe(0);
  });

  it("gleichzeitige erste Aufrufe ergeben genau ein Paar", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => storedVapidKeys()));
    expect(new Set(results.map((r) => r.publicKey)).size).toBe(1);
    expect(new Set(results.map((r) => r.privateKey)).size).toBe(1);
    const resolved = await Promise.all(Array.from({ length: 4 }, () => resolvePushConfig()));
    expect(new Set(resolved.map((r) => r.config?.publicKey)).size).toBe(1);
    expect(resolved[0].config?.publicKey).toBe(results[0].publicKey);
  });

  it("Kontakt: VAPID_SUBJECT, sonst öffentliche https-Adresse", async () => {
    setEnv({ ...BASE, AUTH_URL: "https://stammbaum.example.test" });
    expect((await resolvePushConfig()).config?.subject).toBe("https://stammbaum.example.test");
    setEnv({ ...BASE, VAPID_SUBJECT: "mailto:betrieb@example.test" });
    expect((await resolvePushConfig()).config?.subject).toBe("mailto:betrieb@example.test");
  });

  it("Variablen (beide Schlüssel) haben Vorrang; teilweise gesetzt → ignoriert, gespeichertes Paar", async () => {
    const stored = (await resolvePushConfig()).config!;
    const envPair = generateVapidKeys();

    setEnv({ ...BASE, VAPID_PUBLIC_KEY: envPair.publicKey, VAPID_PRIVATE_KEY: envPair.privateKey, VAPID_SUBJECT: "mailto:b@example.test" });
    const fromEnv = await resolvePushConfig();
    expect(fromEnv).toMatchObject({ source: "env", config: { ...envPair, subject: "mailto:b@example.test" } });
    // Das gespeicherte Paar bleibt unangetastet.
    expect(JSON.parse((await prisma.appSetting.findUniqueOrThrow({ where: { key: VAPID_SETTING_KEY } })).value).publicKey).toBe(
      stored.publicKey,
    );

    setEnv({ ...BASE, VAPID_PUBLIC_KEY: envPair.publicKey });
    const partial = await resolvePushConfig();
    expect(partial).toMatchObject({ source: "stored", config: { publicKey: stored.publicKey } });
    setEnv({ ...BASE, VAPID_PUBLIC_KEY: envPair.publicKey, VAPID_PRIVATE_KEY: "kaputt" });
    expect((await resolvePushConfig()).config?.publicKey).toBe(stored.publicKey);
    expect(log.lines.join("\n")).not.toContain(envPair.privateKey);
  });

  it("Wechsel zwischen Variablen und gespeichertem Paar löscht die Abos genau einmal", async () => {
    await resolvePushConfig();
    await addSub("a");
    await addSub("b");
    expect(await resolvePushConfig()).toMatchObject({ source: "stored" });
    expect(await subCount()).toBe(2); // gleicher Schlüssel: nichts gelöscht

    const envPair = generateVapidKeys();
    setEnv({ ...BASE, VAPID_PUBLIC_KEY: envPair.publicKey, VAPID_PRIVATE_KEY: envPair.privateKey });
    await Promise.all([resolvePushConfig(), resolvePushConfig(), resolvePushConfig()]);
    expect(await subCount()).toBe(0);
    expect((await prisma.appSetting.findUniqueOrThrow({ where: { key: VAPID_ACTIVE_KEY } })).value).toBe(envPair.publicKey);

    await addSub("c");
    await resolvePushConfig();
    expect(await subCount()).toBe(1);

    setEnv(BASE); // Variablen wieder entfernt → gespeichertes Paar
    await resolvePushConfig();
    expect(await subCount()).toBe(0);
  });

  it("erster Start mit Variablen: vorhandene Abos bleiben; erster Start ohne: Abos aus der Zeit davor werden gelöscht", async () => {
    const envPair = generateVapidKeys();
    await addSub("alt");
    setEnv({ ...BASE, VAPID_PUBLIC_KEY: envPair.publicKey, VAPID_PRIVATE_KEY: envPair.privateKey });
    await resolvePushConfig();
    expect(await subCount()).toBe(1);

    await prisma.appSetting.deleteMany({ where: { key: VAPID_ACTIVE_KEY } });
    setEnv(BASE);
    await resolvePushConfig();
    expect(await subCount()).toBe(0);
  });

  it("unlesbares Paar (AUTH_SECRET geändert): neues Paar, Abos gelöscht — genau einmal", async () => {
    const before = (await resolvePushConfig()).config!;
    await addSub("x");
    setEnv({ ...BASE, AUTH_SECRET: "ein-anderes-geheimnis-fuer-vitest-987654321" });
    const results = await Promise.all([resolvePushConfig(), resolvePushConfig(), resolvePushConfig()]);
    const keys = new Set(results.map((r) => r.config?.publicKey));
    expect(keys.size).toBe(1);
    expect([...keys][0]).not.toBe(before.publicKey);
    expect(await subCount()).toBe(0);
    expect(await prisma.appSetting.count({ where: { key: VAPID_SETTING_KEY } })).toBe(1);
    expect(log.lines.some((l) => l.includes("unlesbar"))).toBe(true);
    expect(log.lines.join("\n")).not.toContain(before.privateKey);
  });

  it("ohne AUTH_SECRET: nicht verfügbar, nichts gespeichert, nichts gelöscht", async () => {
    await resolvePushConfig();
    await addSub("y");
    setEnv({ AUTH_URL: BASE.AUTH_URL });
    expect(await resolvePushConfig()).toEqual({ config: null, source: null, reason: "unavailable" });
    expect(await subCount()).toBe(1);
    // Mit Variablen geht es auch ohne AUTH_SECRET (nichts zu verschlüsseln).
    const envPair = generateVapidKeys();
    setEnv({ VAPID_PUBLIC_KEY: envPair.publicKey, VAPID_PRIVATE_KEY: envPair.privateKey });
    expect((await resolvePushConfig()).source).toBe("env");
  });

  it("PUSH_NOTIFICATIONS=off: abgeschaltet, ohne Schlüssel anzulegen", async () => {
    setEnv({ ...BASE, PUSH_NOTIFICATIONS: "off" });
    expect(await resolvePushConfig()).toEqual({ config: null, source: null, reason: "disabled" });
    expect(await prisma.appSetting.count({ where: { key: VAPID_SETTING_KEY } })).toBe(0);
  });

  it("Datenbankfehler: nicht verfügbar, Log ohne Einzelheiten", async () => {
    const spy = vi.spyOn(prisma.appSetting, "findUnique").mockRejectedValueOnce(new Error("Verbindung weg mit geheim=xyz"));
    expect(await resolvePushConfig()).toMatchObject({ config: null, reason: "unavailable" });
    spy.mockRestore();
    expect(log.lines.join("\n")).not.toContain("geheim=xyz");
  });
});
