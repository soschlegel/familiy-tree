/**
 * Geräte-Abos für Web-Push eines Benutzers: anmelden, abmelden, auflisten.
 * Genutzt von den API-Routen unter /api/push/… (immer nur für den
 * angemeldeten Benutzer selbst). Beschreibung:
 * docs/komponenten/benachrichtigungen.md.
 */
import { z } from "zod";

import { prisma } from "../prisma";
import { parseOrThrow, ServiceError } from "../services/errors";

const base64url = /^[A-Za-z0-9_-]+={0,2}$/;

/** Abo, wie `PushSubscription.toJSON()` im Browser es liefert. */
export const subscriptionInput = z.object({
  endpoint: z
    .string()
    .max(2048)
    .refine((v) => {
      try {
        return new URL(v).protocol === "https:";
      } catch {
        return false;
      }
    }, "Ungültige Push-Adresse"),
  keys: z.object({
    p256dh: z.string().min(16).max(256).regex(base64url),
    auth: z.string().min(8).max(64).regex(base64url),
  }),
});

export type SubscriptionInput = z.infer<typeof subscriptionInput>;

export type DeviceDto = {
  id: string;
  label: string;
  createdAt: string;
  lastSuccessAt: string | null;
  failureCount: number;
};

/** Kurzer Gerätename aus dem User-Agent: „Android · Chrome“, „iPhone · Safari“ … */
export function deviceLabel(userAgent: string | null | undefined): string {
  const ua = userAgent ?? "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /SamsungBrowser\//.test(ua)
        ? "Samsung Internet"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  return [os, browser].filter(Boolean).join(" · ") || "Unbekanntes Gerät";
}

const toDto = (s: {
  id: string;
  deviceLabel: string | null;
  createdAt: Date;
  lastSuccessAt: Date | null;
  failureCount: number;
}): DeviceDto => ({
  id: s.id,
  label: s.deviceLabel ?? "Unbekanntes Gerät",
  createdAt: s.createdAt.toISOString(),
  lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
  failureCount: s.failureCount,
});

/** Eigene Geräte, neueste zuerst. */
export async function listDevices(userId: string): Promise<DeviceDto[]> {
  const rows = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, deviceLabel: true, createdAt: true, lastSuccessAt: true, failureCount: true },
  });
  return rows.map(toDto);
}

/**
 * Gerät anmelden. Ist die Push-Adresse schon bekannt (dasselbe Gerät meldet
 * sich erneut an, oder ein anderer Benutzer war vorher auf diesem Gerät
 * angemeldet), wird der Eintrag übernommen — ein Gerät gehört immer dem, der
 * es zuletzt angemeldet hat.
 */
export async function subscribe(userId: string, input: unknown, userAgent: string | null): Promise<DeviceDto> {
  const { endpoint, keys } = parseOrThrow(subscriptionInput.safeParse(input));
  const data = { userId, p256dh: keys.p256dh, auth: keys.auth, deviceLabel: deviceLabel(userAgent), failureCount: 0 };
  const row = await prisma.pushSubscription.upsert({
    where: { endpoint },
    create: { endpoint, ...data },
    update: data,
  });
  return toDto(row);
}

/**
 * Gerät abmelden — über die Kennung (Liste „Deine Geräte“) oder die
 * Push-Adresse (Schalter auf diesem Gerät). Nur eigene; fremde oder
 * unbekannte zählen als „nicht gefunden“.
 */
export async function unsubscribe(userId: string, by: { id?: string; endpoint?: string }): Promise<void> {
  if (!by.id && !by.endpoint) throw new ServiceError("VALIDATION", "Kein Gerät angegeben.");
  const { count } = await prisma.pushSubscription.deleteMany({
    where: { userId, ...(by.id ? { id: by.id } : {}), ...(by.endpoint ? { endpoint: by.endpoint } : {}) },
  });
  if (count === 0) throw new ServiceError("NOT_FOUND", "Gerät nicht gefunden.");
}
