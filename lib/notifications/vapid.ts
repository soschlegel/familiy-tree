/**
 * VAPID-Schlüsselpaar und Kontakt für Web-Push (RFC 8292): Damit weist sich
 * der Server bei den Push-Diensten aus; der öffentliche Schlüssel geht beim
 * Einschalten an den Browser (`applicationServerKey`). Beschreibung:
 * docs/komponenten/benachrichtigungen.md, Abschnitt „Einrichtung“.
 *
 * Keine Pflicht-Variable mehr:
 * - Sind `VAPID_PUBLIC_KEY` und `VAPID_PRIVATE_KEY` beide gesetzt und gültig,
 *   gilt dieses Paar (Übersteuerung, wie bisher).
 * - Sonst gilt das gespeicherte Paar: Es entsteht beim ersten Bedarf und liegt
 *   in `AppSetting` unter `push.vapid` — der private Schlüssel verschlüsselt
 *   (lib/crypto/secret-box.ts, Zweck `push.vapid`). Gleichzeitiges Anlegen:
 *   das zuerst gespeicherte gewinnt. Unlesbar (AUTH_SECRET geändert): neues
 *   Paar.
 * - Kontakt: `VAPID_SUBJECT`, sonst die öffentliche https-Adresse
 *   (`AUTH_URL`), sonst ein neutraler Platzhalter.
 * - `PUSH_NOTIFICATIONS=off` schaltet Push insgesamt ab.
 *
 * Wechselt der wirksame öffentliche Schlüssel (Variablen gesetzt oder
 * entfernt, neues Paar), passen die Geräte-Abos nicht mehr — sie werden dann
 * einmal gelöscht (Merkzeichen `push.vapid.active`), die Seite bittet die
 * Benutzer, neu einzuschalten.
 *
 * Der private Schlüssel erscheint nie im Log, in Fehlertexten, in der
 * Verwaltung (`/admin/settings` zeigt nur Schlüssel aus
 * lib/settings/registry.ts), in der Änderungsgeschichte oder im Browser.
 */
import { createECDH } from "node:crypto";

import { prisma } from "../prisma";
import { openSecret, sealSecret, secretBoxAvailable, SecretBoxError } from "../crypto/secret-box";

type Env = Record<string, string | undefined>;

export type PushConfig = { publicKey: string; privateKey: string; subject: string };
export type VapidKeys = { publicKey: string; privateKey: string };

/** Warum Push gerade nicht geht: bewusst abgeschaltet oder technisch nicht möglich. */
export type PushUnavailableReason = "disabled" | "unavailable";

export type PushConfigResult =
  | { config: PushConfig; source: "env" | "stored"; reason: null }
  | { config: null; source: null; reason: PushUnavailableReason };

/** Eintrag in `AppSetting` mit dem Paar (privater Schlüssel versiegelt). */
export const VAPID_SETTING_KEY = "push.vapid";
/** Merkzeichen: öffentlicher Schlüssel, zu dem die gespeicherten Abos gehören. */
export const VAPID_ACTIVE_KEY = "push.vapid.active";
/** Zweck der Verschlüsselung (eigener abgeleiteter Schlüssel). */
export const VAPID_PURPOSE = "push.vapid";
/** Kontakt, wenn weder VAPID_SUBJECT noch eine öffentliche https-Adresse bekannt ist. */
export const VAPID_FALLBACK_SUBJECT = "mailto:push@stammbaum.invalid";

// ---------------------------------------------------------------------------
// Schlüssel prüfen und erzeugen

function b64urlBytes(value: string): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  return Buffer.from(value, "base64url");
}

/** Öffentlicher Schlüssel: P-256, unkomprimiert (65 Byte, beginnt mit 0x04). */
export function validPublicKey(value: string): boolean {
  const b = b64urlBytes(value);
  return b !== null && b.length === 65 && b[0] === 0x04;
}

/** Privater Schlüssel: P-256, 32 Byte. */
export function validPrivateKey(value: string): boolean {
  const b = b64urlBytes(value);
  return b !== null && b.length === 32;
}

/** Kontakt, wie die Push-Dienste ihn annehmen: mailto:… oder https://… */
export function validSubject(value: string): boolean {
  return /^mailto:\S+@\S+$/.test(value) || /^https:\/\/\S+$/.test(value);
}

/** Neues Schlüsselpaar (P-256, base64url) — wie `web-push` es erzeugt. */
export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const priv = ecdh.getPrivateKey();
  const padded = priv.length < 32 ? Buffer.concat([Buffer.alloc(32 - priv.length), priv]) : priv;
  return { publicKey: ecdh.getPublicKey().toString("base64url"), privateKey: padded.toString("base64url") };
}

// ---------------------------------------------------------------------------
// Umgebung

/** `PUSH_NOTIFICATIONS=off` (auch false, 0, aus): Push insgesamt aus. */
export function pushSwitchedOff(env: Env = process.env): boolean {
  const v = (env.PUSH_NOTIFICATIONS ?? "").trim().toLowerCase();
  return v === "off" || v === "false" || v === "0" || v === "aus";
}

/**
 * Schlüsselpaar aus der Umgebung. `complete`: beide gesetzt und gültig — gilt.
 * `partial`: nur einer gesetzt oder ungültig — wird ignoriert (Warnung im
 * Log), es gilt das gespeicherte Paar. `none`: keiner gesetzt.
 */
export function envVapidKeys(
  env: Env = process.env,
): { state: "complete"; keys: VapidKeys } | { state: "partial" | "none"; keys: null } {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? "").trim();
  if (!publicKey && !privateKey) return { state: "none", keys: null };
  if (validPublicKey(publicKey) && validPrivateKey(privateKey)) return { state: "complete", keys: { publicKey, privateKey } };
  return { state: "partial", keys: null };
}

function isLocalHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\./.test(h) || h === "0.0.0.0";
}

/**
 * Kontakt für die Push-Dienste (`sub` im VAPID-Token): gültiges
 * `VAPID_SUBJECT`, sonst die öffentliche Adresse der App (`AUTH_URL`, nur
 * https und nicht lokal), sonst `VAPID_FALLBACK_SUBJECT`.
 */
export function vapidSubject(env: Env = process.env): string {
  const subject = (env.VAPID_SUBJECT ?? "").trim();
  if (subject && validSubject(subject)) return subject;
  if (subject) warnOnce("subject", "[push] VAPID_SUBJECT ist ungültig (mailto:… oder https://…) und wird ignoriert.");
  const raw = (env.AUTH_URL ?? "").trim();
  if (raw) {
    try {
      const url = new URL(raw);
      if (url.protocol === "https:" && !url.username && !url.password && !isLocalHost(url.hostname)) return url.origin;
    } catch {
      // keine brauchbare Adresse
    }
  }
  return VAPID_FALLBACK_SUBJECT;
}

const warned = new Set<string>();
function warnOnce(id: string, message: string) {
  if (warned.has(id)) return;
  warned.add(id);
  console.warn(message);
}

// ---------------------------------------------------------------------------
// Gespeichertes Paar

type StoredValue = { publicKey: string; privateKey: string };

function openStored(value: string): VapidKeys | null {
  let parsed: Partial<StoredValue>;
  try {
    parsed = JSON.parse(value) as Partial<StoredValue>;
  } catch {
    return null;
  }
  if (typeof parsed?.publicKey !== "string" || typeof parsed.privateKey !== "string") return null;
  if (!validPublicKey(parsed.publicKey)) return null;
  try {
    const privateKey = openSecret(parsed.privateKey, VAPID_PURPOSE);
    return validPrivateKey(privateKey) ? { publicKey: parsed.publicKey, privateKey } : null;
  } catch (err) {
    if (err instanceof SecretBoxError && err.kind === "unreadable") return null;
    throw err;
  }
}

function sealed(keys: VapidKeys): string {
  return JSON.stringify({ publicKey: keys.publicKey, privateKey: sealSecret(keys.privateKey, VAPID_PURPOSE) });
}

/**
 * Das gespeicherte Paar; beim ersten Aufruf angelegt. Mehrere gleichzeitige
 * erste Aufrufe ergeben genau ein Paar (INSERT … ON CONFLICT DO NOTHING, danach
 * gilt das gespeicherte). Ein unlesbares Paar wird nur ersetzt, wenn es
 * inzwischen niemand anders ersetzt hat.
 */
export async function storedVapidKeys(): Promise<VapidKeys> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await prisma.appSetting.findUnique({ where: { key: VAPID_SETTING_KEY } });
    if (!row) {
      const fresh = generateVapidKeys();
      const { count } = await prisma.appSetting.createMany({
        data: [{ key: VAPID_SETTING_KEY, value: sealed(fresh) }],
        skipDuplicates: true,
      });
      if (count === 1) {
        console.log("[push] VAPID-Schlüsselpaar erzeugt und gespeichert.");
        return fresh;
      }
      continue; // gleichzeitig angelegt — das gespeicherte gewinnt
    }
    const opened = openStored(row.value);
    if (opened) return opened;
    const fresh = generateVapidKeys();
    const { count } = await prisma.appSetting.updateMany({
      where: { key: VAPID_SETTING_KEY, value: row.value },
      data: { value: sealed(fresh) },
    });
    if (count === 1) {
      console.warn(
        "[push] Gespeichertes VAPID-Schlüsselpaar war unlesbar (AUTH_SECRET geändert?) — neues Paar erzeugt. " +
          "Alle Geräte müssen die Benachrichtigungen neu einschalten.",
      );
      return fresh;
    }
    // inzwischen von einem gleichzeitigen Aufruf ersetzt — erneut lesen
  }
  throw new Error("VAPID-Schlüsselpaar ließ sich nicht anlegen.");
}

/**
 * Merkt sich den wirksamen öffentlichen Schlüssel. Hat er sich geändert,
 * gehören alle gespeicherten Abos zum alten Schlüssel — die Push-Dienste
 * lehnen sie ab; sie werden gelöscht (genau einmal, auch bei gleichzeitigen
 * Aufrufen). Fehlt das Merkzeichen (erster Start mit dieser Version), stammen
 * vorhandene Abos aus der Zeit vor dem gespeicherten Paar: Gilt jetzt das
 * gespeicherte Paar, werden sie gelöscht; gelten die Variablen, bleiben sie.
 */
async function noteActiveKey(publicKey: string, source: "env" | "stored"): Promise<void> {
  const row = await prisma.appSetting.findUnique({ where: { key: VAPID_ACTIVE_KEY } });
  if (row?.value === publicKey) return;
  const removed = await prisma.$transaction(async (tx) => {
    if (!row) {
      const { count } = await tx.appSetting.createMany({
        data: [{ key: VAPID_ACTIVE_KEY, value: publicKey }],
        skipDuplicates: true,
      });
      if (count === 0 || source === "env") return 0;
    } else {
      const { count } = await tx.appSetting.updateMany({
        where: { key: VAPID_ACTIVE_KEY, value: row.value },
        data: { value: publicKey },
      });
      if (count === 0) return 0;
    }
    return (await tx.pushSubscription.deleteMany({})).count;
  });
  if (removed > 0) {
    console.warn(`[push] VAPID-Schlüssel gewechselt — ${removed} Geräte-Anmeldungen gelöscht (müssen neu einschalten).`);
  }
}

// ---------------------------------------------------------------------------
// Wirksame Einstellung

/**
 * Wirksame Push-Einstellung. Wirft nie: Ist Push abgeschaltet, `disabled`;
 * fehlt `AUTH_SECRET` oder ist die Datenbank nicht erreichbar, `unavailable`
 * (Ursache nur als Kurzform im Log, nie ein Schlüssel).
 */
export async function resolvePushConfig(env: Env = process.env): Promise<PushConfigResult> {
  if (pushSwitchedOff(env)) return { config: null, source: null, reason: "disabled" };
  try {
    const fromEnv = envVapidKeys(env);
    if (fromEnv.state === "partial") {
      warnOnce(
        "partial",
        "[push] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY unvollständig oder ungültig — sie werden ignoriert, es gilt das gespeicherte Schlüsselpaar.",
      );
    }
    let keys: VapidKeys;
    let source: "env" | "stored";
    if (fromEnv.state === "complete") {
      keys = fromEnv.keys;
      source = "env";
    } else {
      if (!secretBoxAvailable()) {
        warnOnce("secret", "[push] Ohne AUTH_SECRET kann kein VAPID-Schlüsselpaar gespeichert werden — Push ist aus.");
        return { config: null, source: null, reason: "unavailable" };
      }
      keys = await storedVapidKeys();
      source = "stored";
    }
    await noteActiveKey(keys.publicKey, source);
    return { config: { ...keys, subject: vapidSubject(env) }, source, reason: null };
  } catch (err) {
    // Nur Art des Fehlers — Prisma-Meldungen können Argumente enthalten.
    const kind = err instanceof Error ? `${err.name}${"code" in err ? ` ${String((err as { code?: unknown }).code)}` : ""}` : "unbekannt";
    console.error(`[push] VAPID-Einstellung nicht verfügbar (${kind}).`);
    return { config: null, source: null, reason: "unavailable" };
  }
}

/** Kurzform: wirksame Einstellung oder null. */
export async function getPushConfig(env: Env = process.env): Promise<PushConfig | null> {
  return (await resolvePushConfig(env)).config;
}
