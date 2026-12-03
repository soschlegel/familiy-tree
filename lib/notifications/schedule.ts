/**
 * Zeitplan der Geburtstags-Erinnerungen — im App-Prozess, ohne Worker (nach
 * dem Muster von lib/search/schedule.ts). Beschreibung:
 * docs/komponenten/benachrichtigungen.md.
 *
 * - `startNotificationScheduler()`: beim Serverstart (instrumentation.ts).
 *   Erster Lauf kurz nach dem Start, danach alle CHECK_MS. Jeder Lauf prüft,
 *   ob für den heutigen Stichtag (ab NOTIFY_HOUR) noch Erinnerungen offen sind
 *   — ein verpasster Zeitpunkt (Server war aus) wird so am selben Tag
 *   nachgeholt, an Folgetagen nichts nachgeschickt.
 * - Höchstens ein Lauf zugleich; Timer mit `unref` (halten den Prozess nicht).
 * - Fehler landen nur im Log.
 * - PUSH_NOTIFICATIONS=off (Push insgesamt aus) oder NOTIFY_AUTO=off (nur
 *   der automatische Versand, z. B. Tests und Mock-Umgebung) schalten den
 *   Zeitplan ab. Das VAPID-Schlüsselpaar holt jeder Lauf selbst
 *   (lib/notifications/vapid.ts) — fehlt es, wird es dabei angelegt.
 */
import { pushSwitchedOff } from "./vapid";
import type { RunResult } from "./run";

type Env = Record<string, string | undefined>;

export const CHECK_MS = 15 * 60_000;
const START_DELAY_MS = 30_000;

const state = globalThis as unknown as {
  __notifySched?: { started: boolean; running: Promise<RunResult | null> | null };
};

function s() {
  state.__notifySched ??= { started: false, running: null };
  return state.__notifySched;
}

export function autoNotifyEnabled(env: Env = process.env): boolean {
  const v = (env.NOTIFY_AUTO ?? "").trim().toLowerCase();
  return !(v === "off" || v === "false" || v === "0" || v === "aus");
}

/** Einen Lauf starten — läuft schon einer, wird dessen Ergebnis geliefert. */
export function runNotificationsNow(): Promise<RunResult | null> {
  const st = s();
  if (st.running) return st.running;
  st.running = (async () => {
    try {
      const { runBirthdayNotifications } = await import("./run");
      const r = await runBirthdayNotifications();
      if (r.messages || r.released) {
        console.log(
          `[push] Geburtstags-Erinnerungen ${r.day}: ${r.messages} Mitteilungen an ${r.delivered} Geräte` +
            (r.released ? `, ${r.released} ohne Zustellung (neuer Versuch später)` : ""),
        );
      }
      return r;
    } catch (err) {
      console.error("[push] Lauf der Geburtstags-Erinnerungen fehlgeschlagen:", err);
      return null;
    } finally {
      st.running = null;
    }
  })();
  return st.running;
}

/** Beim Serverstart: regelmäßig prüfen, ob Erinnerungen fällig sind. */
export function startNotificationScheduler(env: Env = process.env): boolean {
  if (!autoNotifyEnabled(env) || pushSwitchedOff(env)) return false;
  const st = s();
  if (st.started) return true;
  st.started = true;
  const first = setTimeout(() => void runNotificationsNow(), START_DELAY_MS);
  first.unref?.();
  const tick = setInterval(() => void runNotificationsNow(), CHECK_MS);
  tick.unref?.();
  return true;
}
