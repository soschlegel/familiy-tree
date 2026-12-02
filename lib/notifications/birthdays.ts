/**
 * Geburtstags-Erinnerungen per Push: welche Erinnerungen an einem Stichtag
 * fällig sind und wie die Mitteilung lautet. Reine Funktionen ohne Datenbank
 * und ohne Versand — Laden macht lib/notifications/candidates.ts, Versand
 * und Protokoll lib/notifications/run.ts. Beschreibung:
 * docs/komponenten/benachrichtigungen.md.
 *
 * Regeln (wie die Startseite, lib/today.ts):
 * - Nur tagesgenaue, sichere Geburtsdaten (preciseDay).
 * - Nur Lebende (isLiving am Stichtag) und nur Personen mit `visible`.
 * - Ein 29. Februar wird in Nicht-Schaltjahren am 28. Februar begangen.
 * - Erinnert wird zweimal: sieben Tage vorher und am Tag selbst.
 */
import type { FuzzyDate } from "../dates";
import {
  addDays,
  calendarDayIn,
  daysBetween,
  formatDayMonth,
  formatIsoDay,
  isLiving,
  observedDay,
  preciseDay,
  TODAY_TIME_ZONE,
  type CalendarDay,
} from "../today";

/** Art einer Erinnerung (steht so im Versandprotokoll). */
export type BirthdayReminderKind = "birthday-7d" | "birthday-today";

/** Tage vor dem Geburtstag je Art. */
export const REMINDER_OFFSETS: Record<BirthdayReminderKind, number> = {
  "birthday-7d": 7,
  "birthday-today": 0,
};

/** Kandidat: eine Person, an deren Geburtstag erinnert werden könnte. */
export type BirthdayPerson = {
  id: string;
  /** Anzeigename („Anna Beispiel“). */
  name: string;
  /** Darf der Benutzer die Person sehen? Nicht sichtbare fallen immer heraus. */
  visible: boolean;
  birth: FuzzyDate | null;
  death: FuzzyDate | null;
  /** Sterbeangabe ohne Datum (Ort, Wortlaut) — die Person ist verstorben. */
  deathWithoutDate: boolean;
};

export type BirthdayReminder = {
  kind: BirthdayReminderKind;
  personId: string;
  name: string;
  /** Alter, das die Person an ihrem Geburtstag erreicht. */
  age: number;
  /** Tag des Geburtstags. */
  on: CalendarDay;
};

/** Fällige Erinnerungen am Stichtag `day`: Geburtstag heute und in sieben Tagen. */
export function dueBirthdayReminders(day: CalendarDay, persons: readonly BirthdayPerson[]): BirthdayReminder[] {
  const out: BirthdayReminder[] = [];
  const seen = new Set<string>();
  for (const p of persons) {
    if (!p.visible || seen.has(p.id)) continue;
    seen.add(p.id);
    const birth = preciseDay(p.birth);
    if (!birth || !isLiving(p, day)) continue;
    for (const kind of Object.keys(REMINDER_OFFSETS) as BirthdayReminderKind[]) {
      const target = addDays(day, REMINDER_OFFSETS[kind]);
      const on = observedDay(birth.month, birth.day, target.year);
      if (daysBetween(on, target) !== 0) continue;
      const age = target.year - birth.year;
      // Erst ab dem ersten Geburtstag (kein „wird 0“, nichts aus der Zukunft).
      if (age < 1) continue;
      out.push({ kind, personId: p.id, name: p.name, age, on });
    }
  }
  return out.sort(
    (a, b) =>
      REMINDER_OFFSETS[a.kind] - REMINDER_OFFSETS[b.kind] ||
      a.name.localeCompare(b.name, "de") ||
      a.personId.localeCompare(b.personId),
  );
}

// ---------------------------------------------------------------------------
// Zeitpunkt
// ---------------------------------------------------------------------------

/** Einstellungen des Versands (Umgebung: NOTIFY_TIMEZONE, NOTIFY_HOUR). */
export type NotifyTiming = { timeZone: string; hour: number };

export const DEFAULT_NOTIFY_HOUR = 8;

type Env = Record<string, string | undefined>;

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Zeitzone und Versandstunde aus der Umgebung; Ungültiges fällt auf den Standard zurück. */
export function notifyTiming(env: Env = process.env): NotifyTiming {
  const tz = (env.NOTIFY_TIMEZONE ?? "").trim();
  const h = Number((env.NOTIFY_HOUR ?? "").trim());
  return {
    timeZone: tz && validTimeZone(tz) ? tz : TODAY_TIME_ZONE,
    hour: (env.NOTIFY_HOUR ?? "").trim() !== "" && Number.isInteger(h) && h >= 0 && h <= 23 ? h : DEFAULT_NOTIFY_HOUR,
  };
}

/** Stunde (0–23) eines Zeitpunkts in einer Zeitzone. */
export function hourIn(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).formatToParts(now);
  return Number(parts.find((p) => p.type === "hour")?.value ?? 0);
}

/**
 * Stichtag eines Laufs: der heutige Kalendertag in der Zeitzone — aber erst ab
 * der Versandstunde. Vorher null (noch nichts fällig). Ein verpasster
 * Zeitpunkt wird so am selben Tag nachgeholt, an Folgetagen nie.
 */
export function dueDay(now: Date, timing: NotifyTiming): CalendarDay | null {
  if (hourIn(now, timing.timeZone) < timing.hour) return null;
  return calendarDayIn(now, timing.timeZone);
}

export { formatIsoDay };

// ---------------------------------------------------------------------------
// Mitteilung
// ---------------------------------------------------------------------------

/** Inhalt einer Push-Mitteilung (geht als JSON an den Service Worker). */
export type PushMessage = {
  title: string;
  body: string;
  /** Ziel beim Antippen — immer ein Pfad dieser App („/…“). */
  url: string;
  /** Gleiche Kennung ersetzt eine ältere Mitteilung statt sie zu stapeln. */
  tag: string;
};

/** Höchstens so viele Namen im Text, der Rest als „und N weitere“. */
export const MAX_NAMES = 3;

const TITLES: Record<BirthdayReminderKind, string> = {
  "birthday-7d": "Geburtstag in einer Woche",
  "birthday-today": "Heute Geburtstag",
};

function line(r: BirthdayReminder): string {
  return r.kind === "birthday-today" ? `${r.name} wird heute ${r.age}` : `${r.name} wird am ${formatDayMonth(r.on)} ${r.age}`;
}

/**
 * Eine Mitteilung je Art und Stichtag — mehrere Geburtstage am selben Tag
 * werden zusammengefasst (höchstens zwei Mitteilungen am Tag, statt das
 * Handy mehrfach klingeln zu lassen). Bei einer Person öffnet das Antippen
 * ihre Personenseite, bei mehreren die Startseite mit der Karte
 * „Geburtstage“. Leere Liste → keine Mitteilung.
 */
export function birthdayMessages(day: CalendarDay, reminders: readonly BirthdayReminder[]): PushMessage[] {
  const out: PushMessage[] = [];
  for (const kind of Object.keys(REMINDER_OFFSETS) as BirthdayReminderKind[]) {
    const list = reminders.filter((r) => r.kind === kind);
    if (list.length === 0) continue;
    const shown = list.slice(0, MAX_NAMES).map(line);
    const rest = list.length - shown.length;
    const body = shown.join(", ") + (rest > 0 ? ` und ${rest} ${rest === 1 ? "weitere Person" : "weitere Personen"}` : "");
    out.push({
      title: TITLES[kind],
      body,
      url: list.length === 1 ? `/people/${encodeURIComponent(list[0].personId)}` : "/",
      tag: `${kind}-${formatIsoDay(day)}`,
    });
  }
  return out;
}

/** Testmitteilung („Testmitteilung senden“ in den Einstellungen). */
export const TEST_MESSAGE: PushMessage = {
  title: "Stammbaum",
  body: "Testmitteilung — Benachrichtigungen funktionieren auf diesem Gerät.",
  url: "/benachrichtigungen",
  tag: "test",
};
