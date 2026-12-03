import Link from "next/link";

import { requireScope } from "@/lib/session";
import { getToday } from "@/lib/services/today";
import { favoriteBirthdays } from "@/lib/services/favorites";
import {
  addDays,
  BIRTHDAY_WINDOW_DAYS,
  FAVORITE_BIRTHDAY_LIMIT,
  calendarDayIn,
  daysBetween,
  formatDayMonth,
  formatIsoDay,
  formatLongDay,
  parseIsoDay,
  UPCOMING_DAYS,
  type CalendarDay,
} from "@/lib/today";
import { HelpLink } from "@/components/HelpLink";
import { InstallHint } from "@/components/pwa/InstallHint";
import { AnniversaryList, AnniversarySentence } from "@/components/TodayList";

export const dynamic = "force-dynamic";
export const metadata = { title: "Heute in der Familie" };

type Params = { datum?: string };

/** Einstieg in die wichtigsten Bereiche. */
const ENTRIES = [
  { href: "/tree", title: "Stammbaum", text: "Vorfahren und Nachkommen, Generationen, Zeitstrahl und Ringe", testId: "start-tree" },
  { href: "/map", title: "Karte", text: "Wo die Familie in einem Jahr lebte", testId: "start-map" },
  { href: "/people", title: "Personen", text: "Alle Personen mit Suche nach Namen und Orten", testId: "start-people" },
  { href: "/statistics", title: "Statistik", text: "Namen, Orte, Lebensalter und Kinderzahl in Zahlen", testId: "start-statistics" },
  { href: "/records", title: "Rekorde", text: "Die Ältesten, die längste Ehe, die meisten Nachkommen — mit Namen", testId: "start-records" },
  {
    href: "/progress",
    title: "Forschungs-Fortschritt",
    text: "Wie vollständig deine Vorfahren erforscht sind — und wo sich Weitersuchen lohnt",
    testId: "start-progress",
  },
] as const;

/** Adresse eines Tages: der wirkliche heutige Tag ohne Parameter. */
const dayHref = (d: CalendarDay, realToday: CalendarDay) =>
  daysBetween(realToday, d) === 0 ? "/" : `/?datum=${formatIsoDay(d)}`;

const dayNavClass =
  "btn-secondary btn-sm max-md:min-h-11 max-md:px-3";

/**
 * Startseite „Heute in der Familie“: zuerst Geburtstage Lebender (der Tag und
 * die BIRTHDAY_WINDOW_DAYS Tage danach), dann die übrigen Jahrestage des
 * Tages, weitere Geburtstage und runde Jahrestage der nächsten Wochen,
 * Einstieg in die Bereiche. Nur über
 * Personen, die der Benutzer sehen darf. Regeln: lib/today.ts, Laden und
 * Rechte: lib/services/today.ts. Ein anderer Tag per `?datum=JJJJ-MM-TT`.
 */
export default async function Home({ searchParams }: { searchParams: Promise<Params> }) {
  const { scope } = await requireScope();
  const params = await searchParams;
  const now = new Date();
  const realToday = calendarDayIn(now);
  const chosenDay = parseIsoDay(params.datum);
  const [data, favorites] = await Promise.all([
    getToday(scope, { day: chosenDay, now }),
    favoriteBirthdays(scope, { day: chosenDay, now }),
  ]);
  const { day, isRealToday } = data;
  const hasFamily = scope.isAdmin || scope.families.size > 0;
  const dayName = isRealToday ? "Heute" : `Am ${formatDayMonth(day)}`;
  const windowText = isRealToday
    ? `heute und in den nächsten ${BIRTHDAY_WINDOW_DAYS} Tagen`
    : `am ${formatDayMonth(day)} und in den ${BIRTHDAY_WINDOW_DAYS} Tagen danach`;
  // Hat am gewählten Tag ein Lebender Geburtstag? Dann steht er oben, und die
  // leere Tageskarte sagt „sonst kein Jahrestag“.
  const birthdayOnDay = data.birthdays.some((a) => a.daysAway === 0);

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow" data-testid="today-date">
          {formatLongDay(day)}
        </p>
        <h1 className="page-title">{isRealToday ? "Heute in der Familie" : `Der ${formatDayMonth(day)} in der Familie`}</h1>
        <p className="mt-1 max-w-2xl text-sm muted">
          Geburtstage, Hochzeiten und andere Jahrestage aus deinem Stammbaum — nur von Personen, die für dich freigegeben
          sind.
        </p>
        <HelpLink to="startseite" className="mt-1" />
      </div>

      {/* Nur im Browser, solange nicht installiert und nicht weggeklickt. */}
      <InstallHint />

      {/* Fließend (app/globals.css): „Einstieg“ als Randspalte, sobald neben
          dem Hauptteil Platz ist, sonst darunter. Die Karten im Hauptteil im
          Mehrspaltensatz — so viele Spalten, wie hineinpassen; die Reihenfolge
          bleibt spaltenweise erhalten. Ist Platz für alle vier Karten
          nebeneinander, stehen sie in einer Reihe (flow-panels-4). */}
      <div className="split gap-6">
        <div className="split-main flow-host">
        <div className={hasFamily ? "flow-panels flow-panels-4" : ""}>
          {!hasFamily ? (
            <section className="card px-6 py-10 text-center" data-testid="today-no-family">
              <h2 className="section-title">Noch keine Familie freigegeben</h2>
              <p className="mt-1 text-sm muted">
                Sobald dir ein Administrator eine Familie freigibt, erscheinen hier Geburtstage und Jahrestage.
              </p>
            </section>
          ) : (
            <>
              <section aria-labelledby="birthdays-h" className="card p-4 sm:p-5" data-testid="birthdays-section">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 id="birthdays-h" className="section-title">
                      Geburtstage
                    </h2>
                    <p className="text-xs muted">{windowText}</p>
                  </div>
                  <nav aria-label="Anderer Tag" className="flex flex-wrap gap-2">
                    <Link href={dayHref(addDays(day, -1), realToday)} className={dayNavClass} data-testid="today-prev" scroll={false}>
                      <span aria-hidden>‹</span> Vortag
                    </Link>
                    {!isRealToday && (
                      <Link href="/" className={dayNavClass} data-testid="today-back">
                        Heute
                      </Link>
                    )}
                    <Link href={dayHref(addDays(day, 1), realToday)} className={dayNavClass} data-testid="today-next" scroll={false}>
                      Folgetag <span aria-hidden>›</span>
                    </Link>
                  </nav>
                </div>
                {data.birthdays.length > 0 ? (
                  <div className="mt-2">
                    <AnniversaryList
                      items={data.birthdays}
                      isRealToday={isRealToday}
                      testId="birthdays-list"
                      label={`Geburtstage ${windowText}`}
                      markToday
                    />
                  </div>
                ) : (
                  <p className="mt-3 rounded-lg bg-stone-50 px-4 py-4 text-sm dark:bg-stone-800/40" data-testid="birthdays-empty">
                    {windowText.charAt(0).toUpperCase() + windowText.slice(1)} hat niemand Geburtstag.{" "}
                    <span className="muted">Gezählt werden Lebende, deren Geburtstag auf den Tag genau bekannt ist.</span>
                  </p>
                )}
              </section>

              <section aria-labelledby="favorite-birthdays-h" className="card p-4 sm:p-5" data-testid="favorite-birthdays-section">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 id="favorite-birthdays-h" className="section-title">
                      Geburtstage deiner Favoriten
                    </h2>
                    <p className="text-xs muted">
                      {isRealToday ? "heute und demnächst" : `ab dem ${formatDayMonth(day)}`}, die nächsten {FAVORITE_BIRTHDAY_LIMIT}
                    </p>
                  </div>
                  <HelpLink to="favoritenGeburtstage" compact label="Wie funktionieren Favoriten?" />
                </div>
                {favorites.birthdays.length > 0 ? (
                  <div className="mt-2">
                    <AnniversaryList
                      items={favorites.birthdays}
                      isRealToday={isRealToday}
                      testId="favorite-birthdays-list"
                      label="Geburtstage deiner Favoriten"
                      markToday
                    />
                  </div>
                ) : (
                  <p className="mt-3 rounded-lg bg-stone-50 px-4 py-4 text-sm dark:bg-stone-800/40" data-testid="favorite-birthdays-empty">
                    {favorites.favoriteCount === 0 ? (
                      <>
                        Du hast noch keine Favoriten.{" "}
                        <span className="muted">
                          Markiere nahe Verwandte mit dem Stern — auf ihrer Personenseite oder in der{" "}
                          <Link href="/people" className="btn-link">
                            Personenliste
                          </Link>
                          . Dann stehen ihre Geburtstage hier.
                        </span>
                      </>
                    ) : (
                      <>
                        Keiner deiner Favoriten hat einen bekannten Geburtstag.{" "}
                        <span className="muted">Gezählt werden Lebende, deren Geburtstag auf den Tag genau bekannt ist.</span>
                      </>
                    )}
                  </p>
                )}
              </section>

              <section aria-labelledby="today-h" className="card p-4 sm:p-5" data-testid="today-section">
                <h2 id="today-h" className="section-title">
                  Jahrestage
                </h2>
                <p className="text-xs muted">was {isRealToday ? "heute" : `am ${formatDayMonth(day)}`} vor Jahren geschah</p>
                {data.today.length > 0 ? (
                  <div className="mt-2">
                    <AnniversaryList items={data.today} isRealToday={isRealToday} testId="today-list" label={`Jahrestage ${dayName.toLowerCase()}`} />
                  </div>
                ) : (
                  <div className="mt-3 rounded-lg bg-stone-50 px-4 py-5 dark:bg-stone-800/40" data-testid="today-empty">
                    <p className="font-serif text-lg">
                      {isRealToday ? "Heute" : `Am ${formatDayMonth(day)}`} steht {birthdayOnDay ? "sonst " : ""}kein Jahrestag im
                      Stammbaum.
                    </p>
                    <p className="mt-1 text-sm muted">
                      Gezählt werden nur Daten, die auf den Tag genau bekannt sind.
                    </p>
                    {data.next && (
                      <p className="mt-3 text-sm" data-testid="today-next-anniversary">
                        <span className="font-medium">Der nächste: </span>
                        <AnniversarySentence item={data.next} isRealToday={isRealToday} />
                        .{" "}
                        <Link href={dayHref(data.next.on, realToday)} className="btn-link" data-testid="today-next-link">
                          Diesen Tag ansehen
                        </Link>
                      </p>
                    )}
                  </div>
                )}
              </section>

              <section aria-labelledby="soon-h" className="card p-4 sm:p-5" data-testid="soon-section">
                <h2 id="soon-h" className="section-title">
                  Demnächst
                </h2>
                <p className="text-xs muted">in den nächsten {UPCOMING_DAYS} Tagen</p>
                <div className="cols-hint mt-3 gap-6">
                  <div>
                    <h3 className="text-sm font-semibold">Weitere Geburtstage</h3>
                    {data.laterBirthdays.length > 0 ? (
                      <AnniversaryList items={data.laterBirthdays} isRealToday={isRealToday} testId="soon-birthdays" label="Weitere Geburtstage demnächst" />
                    ) : (
                      <p className="mt-2 text-sm muted" data-testid="soon-birthdays-empty">
                        Danach hat bis zum {formatDayMonth(addDays(day, UPCOMING_DAYS))} niemand Geburtstag.
                      </p>
                    )}
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold">Runde Jahrestage</h3>
                    {data.upcoming.length > 0 ? (
                      <AnniversaryList items={data.upcoming} isRealToday={isRealToday} testId="soon-round" label="Runde Jahrestage demnächst" />
                    ) : (
                      <p className="mt-2 text-sm muted" data-testid="soon-round-empty">
                        In den nächsten {UPCOMING_DAYS} Tagen steht kein runder Jahrestag an.
                      </p>
                    )}
                  </div>
                </div>
              </section>
            </>
          )}
        </div>
        </div>

        <nav aria-labelledby="start-h" className="split-side" data-testid="start-entries">
          <h2 id="start-h" className="section-title mb-3">
            Einstieg
          </h2>
          <ul className="cols-person gap-3">
            {ENTRIES.map((e) => (
              <li key={e.href}>
                <Link
                  href={e.href}
                  data-testid={e.testId}
                  className="card group flex min-h-11 items-center justify-between gap-3 px-4 py-3 transition hover:border-accent-300 dark:hover:border-accent-700"
                >
                  <span className="min-w-0">
                    <span className="block font-serif text-lg font-semibold">{e.title}</span>
                    <span className="block text-sm muted">{e.text}</span>
                  </span>
                  <span aria-hidden className="text-accent-700 transition group-hover:translate-x-0.5 dark:text-accent-300">
                    →
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </div>
  );
}
