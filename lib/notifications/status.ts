/**
 * Stand der Push-Benachrichtigungen für einen Benutzer (Seite
 * /benachrichtigungen und GET /api/push).
 */
import { conflictError } from "../services/errors";
import { resolvePushConfig, type PushConfig, type PushUnavailableReason } from "./vapid";
import { listDevices, type DeviceDto } from "./subscriptions";

export type PushStatusDto = {
  /** Push auf diesem Server nutzbar? */
  enabled: boolean;
  /** Warum nicht: `disabled` (vom Betreiber abgeschaltet) oder `unavailable` (technisch gerade nicht möglich). */
  reason: PushUnavailableReason | null;
  /** Öffentlicher VAPID-Schlüssel (base64url) — nur wenn nutzbar. */
  publicKey: string | null;
  devices: DeviceDto[];
};

export async function pushStatus(userId: string): Promise<PushStatusDto> {
  const resolved = await resolvePushConfig();
  return {
    enabled: resolved.config !== null,
    reason: resolved.reason,
    publicKey: resolved.config?.publicKey ?? null,
    devices: await listDevices(userId),
  };
}

/** Für die API: wirksame Einstellung oder 409 mit verständlichem Grund. */
export async function requirePushConfig(): Promise<PushConfig> {
  const resolved = await resolvePushConfig();
  if (resolved.config) return resolved.config;
  throw conflictError(
    resolved.reason === "disabled"
      ? "Mitteilungen sind auf diesem Server abgeschaltet."
      : "Mitteilungen gehen auf diesem Server gerade nicht — bitte später erneut versuchen.",
  );
}
