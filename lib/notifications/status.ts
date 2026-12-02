/**
 * Stand der Push-Benachrichtigungen für einen Benutzer (Seite
 * /benachrichtigungen und GET /api/push).
 */
import { pushConfig } from "./push";
import { listDevices, type DeviceDto } from "./subscriptions";

export type PushStatusDto = {
  /** Server eingerichtet (VAPID-Schlüssel gesetzt)? */
  enabled: boolean;
  /** Öffentlicher VAPID-Schlüssel (base64url) — nur wenn eingerichtet. */
  publicKey: string | null;
  devices: DeviceDto[];
};

export async function pushStatus(userId: string): Promise<PushStatusDto> {
  const config = pushConfig();
  return {
    enabled: config !== null,
    publicKey: config?.publicKey ?? null,
    devices: await listDevices(userId),
  };
}
