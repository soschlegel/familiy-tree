/**
 * Ein Lauf der Geburtstags-Erinnerungen: fällige Erinnerungen je Benutzer
 * berechnen, im Versandprotokoll beanspruchen, verschicken. Aufgerufen vom
 * Zeitplan (lib/notifications/schedule.ts). Beschreibung:
 * docs/komponenten/benachrichtigungen.md.
 *
 * Schutz gegen Doppelversand: Vor dem Versand wird je Erinnerung ein Eintrag
 * in `NotificationLog` angelegt (Unique über Benutzer, Art, Person,
 * Stichtag). Wer ihn nicht anlegen kann, weil es ihn schon gibt (früherer
 * Lauf, Neustart, zweite App-Instanz), schickt nichts. Kam eine Mitteilung
 * auf keinem Gerät an (Push-Dienst nicht erreichbar), werden ihre Einträge
 * wieder freigegeben — der nächste Lauf desselben Tages versucht es erneut.
 */
import { prisma } from "../prisma";
import {
  birthdayMessages,
  dueBirthdayReminders,
  dueDay,
  formatIsoDay,
  notifyTiming,
  type BirthdayReminder,
  type NotifyTiming,
} from "./birthdays";
import { favoriteBirthdayCandidates, type UserBirthdayCandidates } from "./candidates";
import { sendToUser, type PushConfig } from "./push";
import { getPushConfig } from "./vapid";

export type RunOptions = {
  now?: Date;
  timing?: NotifyTiming;
  config?: PushConfig | null;
  /** Kandidaten — Standard: favoriteBirthdayCandidates (Tests speisen direkt ein). */
  loadCandidates?: () => Promise<UserBirthdayCandidates[]>;
};

export type RunResult = {
  /** Grund, warum nichts geprüft wurde. */
  skipped: "no-vapid" | "before-hour" | null;
  day: string | null;
  /** Verschickte Mitteilungen (je Benutzer und Art eine). */
  messages: number;
  /** Geräte, an die zugestellt wurde. */
  delivered: number;
  /** Erinnerungen, die schon im Protokoll standen. */
  alreadySent: number;
  /** Erinnerungen, die mangels Zustellung wieder freigegeben wurden. */
  released: number;
};

/** Eintrag beanspruchen; false, wenn es ihn schon gibt. */
async function claim(userId: string, day: string, r: BirthdayReminder): Promise<boolean> {
  // INSERT … ON CONFLICT DO NOTHING: atomar, ohne Fehler im Log.
  const { count } = await prisma.notificationLog.createMany({
    data: [{ userId, kind: r.kind, personId: r.personId, day }],
    skipDuplicates: true,
  });
  return count === 1;
}

async function release(userId: string, day: string, list: readonly BirthdayReminder[]): Promise<void> {
  await prisma.notificationLog.deleteMany({
    where: { userId, day, OR: list.map((r) => ({ kind: r.kind, personId: r.personId })) },
  });
}

export async function runBirthdayNotifications(opts: RunOptions = {}): Promise<RunResult> {
  const result: RunResult = { skipped: null, day: null, messages: 0, delivered: 0, alreadySent: 0, released: 0 };
  const config = opts.config === undefined ? await getPushConfig() : opts.config;
  if (!config) return { ...result, skipped: "no-vapid" };
  const day = dueDay(opts.now ?? new Date(), opts.timing ?? notifyTiming());
  if (!day) return { ...result, skipped: "before-hour" };
  const iso = formatIsoDay(day);
  result.day = iso;

  const candidates = await (opts.loadCandidates ?? favoriteBirthdayCandidates)();
  for (const { userId, persons } of candidates) {
    try {
      const due = dueBirthdayReminders(day, persons);
      const claimed: BirthdayReminder[] = [];
      for (const r of due) {
        if (await claim(userId, iso, r)) claimed.push(r);
        else result.alreadySent++;
      }
      // Je Art eine Mitteilung (birthdayMessages fasst zusammen).
      for (const kind of ["birthday-7d", "birthday-today"] as const) {
        const group = claimed.filter((r) => r.kind === kind);
        const [message] = birthdayMessages(day, group);
        if (!message) continue;
        const delivery = await sendToUser(userId, message, config);
        if (delivery.sent > 0) {
          result.messages++;
          result.delivered += delivery.sent;
        } else {
          await release(userId, iso, group);
          result.released += group.length;
        }
      }
    } catch (err) {
      // Ein Benutzer bricht den Lauf für die anderen nicht ab.
      console.error("[push] Geburtstags-Erinnerungen für einen Benutzer fehlgeschlagen:", err);
    }
  }
  return result;
}
