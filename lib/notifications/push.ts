/**
 * Web-Push-Versand (Bibliothek `web-push`, VAPID) und Pflege der Geräte-Abos.
 * Beschreibung: docs/komponenten/benachrichtigungen.md.
 *
 * - Ohne VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY/VAPID_SUBJECT ist Push aus:
 *   `pushConfig()` liefert null, nichts wirft, nichts wird verschickt; die
 *   Oberfläche zeigt einen Hinweis.
 * - Antwortet der Push-Dienst mit 404 oder 410, ist das Abo abgelaufen
 *   (App deinstalliert, Berechtigung entzogen) — der Eintrag wird gelöscht.
 *   Andere Fehler zählen `failureCount` hoch; ein Erfolg setzt ihn zurück und
 *   merkt `lastSuccessAt`.
 * - Fehler landen im Log, nie beim Aufrufer (außer der Testmitteilung, die
 *   ihr Ergebnis zurückgibt).
 */
import type { PushSubscription as PushSubscriptionRow } from "@prisma/client";

import { prisma } from "../prisma";
import type { PushMessage } from "./birthdays";

type Env = Record<string, string | undefined>;

export type PushConfig = { publicKey: string; privateKey: string; subject: string };

/** VAPID-Angaben aus der Umgebung; null, wenn eine fehlt oder unbrauchbar ist. */
export function pushConfig(env: Env = process.env): PushConfig | null {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? "").trim();
  const subject = (env.VAPID_SUBJECT ?? "").trim();
  if (!publicKey || !privateKey || !subject) return null;
  // web-push verlangt „mailto:…“ oder eine https-Adresse.
  if (!/^mailto:\S+@\S+$/.test(subject) && !/^https:\/\/\S+$/.test(subject)) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(publicKey) || !/^[A-Za-z0-9_-]+$/.test(privateKey)) return null;
  return { publicKey, privateKey, subject };
}

export const pushEnabled = (env: Env = process.env) => pushConfig(env) !== null;

/** Antwort des Push-Dienstes, wie `web-push` sie liefert bzw. wirft. */
type SendError = { statusCode?: number; message?: string };

/** Schnittstelle des Versands — in Tests ersetzbar (setPushSenderForTests). */
export type PushSender = (
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  config: PushConfig,
) => Promise<void>;

const defaultSender: PushSender = async (sub, payload, config) => {
  const webpush = (await import("web-push")).default;
  await webpush.sendNotification(sub, payload, {
    vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey },
    // Eine Geburtstags-Erinnerung ist nach einem Tag wertlos.
    TTL: 24 * 60 * 60,
    urgency: "normal",
    timeout: 15_000,
  });
};

let sender: PushSender = defaultSender;

/** Nur für Tests: Versand ersetzen (null = wieder `web-push`). */
export function setPushSenderForTests(s: PushSender | null): void {
  sender = s ?? defaultSender;
}

export type DeliveryResult = {
  /** Geräte, an die erfolgreich verschickt wurde. */
  sent: number;
  /** Geräte mit Fehler (Abo bleibt). */
  failed: number;
  /** Abgelaufene Abos (404/410), gelöscht. */
  removed: number;
};

/** Eine Mitteilung an alle Geräte eines Benutzers. */
export async function sendToUser(
  userId: string,
  message: PushMessage,
  config: PushConfig | null = pushConfig(),
): Promise<DeliveryResult> {
  const result: DeliveryResult = { sent: 0, failed: 0, removed: 0 };
  if (!config) return result;
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  const payload = JSON.stringify(message);
  for (const sub of subs) {
    const outcome = await deliver(sub, payload, config);
    result[outcome]++;
  }
  return result;
}

async function deliver(
  sub: PushSubscriptionRow,
  payload: string,
  config: PushConfig,
): Promise<"sent" | "failed" | "removed"> {
  try {
    await sender({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, config);
    await prisma.pushSubscription.updateMany({
      where: { id: sub.id },
      data: { lastSuccessAt: new Date(), failureCount: 0 },
    });
    return "sent";
  } catch (err) {
    const status = (err as SendError)?.statusCode;
    if (status === 404 || status === 410) {
      await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
      console.log(`[push] Abgelaufenes Abo entfernt (HTTP ${status}).`);
      return "removed";
    }
    await prisma.pushSubscription
      .updateMany({ where: { id: sub.id }, data: { failureCount: { increment: 1 } } })
      .catch(() => {});
    console.error(`[push] Versand fehlgeschlagen${status ? ` (HTTP ${status})` : ""}:`, (err as SendError)?.message ?? err);
    return "failed";
  }
}
