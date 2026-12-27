import Link from "next/link";
import { cookies } from "next/headers";

import { requireScope } from "@/lib/session";
import { oneOffPerson, REFERENCE_COOKIE, type ReferenceSummary } from "@/lib/reference";
import { loadMapView, type MapMode } from "@/lib/services/map";
import { loadReferenceSummary } from "@/lib/services/reference";
import { listHistoryEvents } from "@/lib/services/history";
import { HISTORY_COOKIE, historyEnabled } from "@/lib/history/events";
import { MapExplorer } from "@/components/MapExplorer";
import { ReferenceBar } from "@/components/ReferenceBar";
import { HelpLink } from "@/components/HelpLink";
import { PhoneDisclosure } from "@/components/PhoneDisclosure";
import { LifePathMap } from "@/components/LifePathMap";
import type { Scope } from "@/lib/scope";
import { loadLifePathView, type LifePathKind } from "@/lib/services/life-path";
import { DisclosureIcon } from "@/components/DisclosureIcon";

export const dynamic = "force-dynamic";
export const metadata = { title: "Karte" };

const ID_PATTERN = /^[\w-]{1,64}$/;

/** Betriebsart „Lebensweg“: Wert in ?art= ↔ Art des Wegs. */
const LIFE_PATH_ART: Record<string, LifePathKind> = { person: "person", vaterlinie: "father", mutterlinie: "mother" };
const ART_OF: Record<LifePathKind, string> = { person: "person", father: "vaterlinie", mother: "mutterlinie" };

const MODE_LABEL: Record<MapMode | "lifepath", string> = {
  ancestors: "Vorfahren",
  all: "Alle sichtbaren Personen",
  lifepath: "Lebensweg",
};

/** Umschalter der Betriebsart (Vorfahren, alle, Lebensweg) — auf beiden Ansichten gleich. */
function ModeSwitch({ personParam, current }: { personParam: string; current: MapMode | "lifepath" }) {
  const items = [
    { mode: "ancestors", href: `/map?${personParam}mode=vorfahren`, label: MODE_LABEL.ancestors, testId: "map-mode-ancestors" },
    { mode: "all", href: `/map?${personParam}mode=alle`, label: MODE_LABEL.all, testId: "map-mode-all" },
    { mode: "lifepath", href: `/map?${personParam}mode=lebensweg`, label: MODE_LABEL.lifepath, testId: "map-mode-lifepath" },
  ] as const;
  return (
    <div role="group" aria-label="Auswahl" className="flex flex-wrap gap-1 sm:ml-auto">
      {items.map((i) => (
        <Link
          key={i.mode}
          href={i.href}
          className="btn-secondary"
          aria-current={current === i.mode ? "true" : undefined}
          data-testid={i.testId}
          style={current === i.mode ? { boxShadow: "inset 0 0 0 2px rgb(var(--accent-600))" } : undefined}
        >
          {i.label}
        </Link>
      ))}
    </div>
  );
}

/**
 * Bezugsperson und Betriebsart — auf dem Telefon eingeklappt zu einer Zeile,
 * die beides nennt; nach einer Wahl klappt sie wieder zu. Fehlt eine nötige
 * Bezugsperson, steht sie offen (`needsPerson`).
 */
function MapControls({
  reference,
  shown,
  personParam,
  current,
  needsPerson,
}: {
  reference: ReferenceSummary | null;
  shown: { id: string; name: string } | null;
  personParam: string;
  current: MapMode | "lifepath";
  needsPerson: boolean;
}) {
  const who = shown ? `Nur hier: ${shown.name}` : `Bezugsperson: ${reference?.name ?? "keine"}`;
  return (
    <div
      className="card flex flex-wrap items-center gap-x-4 gap-y-2 p-3 text-sm max-sm:py-0.5 max-sm:has-[[aria-expanded=true]]:pb-3"
      data-testid="map-controls"
    >
      <PhoneDisclosure
        testId="map-controls-toggle"
        resetKey={`${current} ${shown?.id ?? ""} ${reference?.id ?? ""}`}
        defaultOpen={needsPerson}
        summary={
          <>
            <span className="font-medium">{MODE_LABEL[current]}</span>
            <span className="muted"> · {who}</span>
          </>
        }
      >
        <ReferenceBar reference={reference} shown={shown} />
        <ModeSwitch personParam={personParam} current={current} />
      </PhoneDisclosure>
    </div>
  );
}

/** Fußzeile beider Ansichten: Quellenangabe der Geodaten; wie lange der Server gerechnet hat, sehen nur Administratoren. */
function MapAttribution({ ms, showMs }: { ms: number; showMs: boolean }) {
  return (
    <p className="text-xs muted" data-testid="map-attribution">
      Ländergrenzen (heutige Grenzen): Natural Earth, gemeinfrei. Ortsverzeichnis: GeoNames (geonames.org), Lizenz CC BY
      4.0. Die Karte lädt nichts von fremden Servern.
      {showMs && <span data-testid="map-compute-ms"> · berechnet in {ms} ms</span>}
    </p>
  );
}

/**
 * Karte „Wurzeln nach Jahr“ (docs/fachlich/karte-und-orte.md).
 * Adresse: /map?person=<id>&mode=vorfahren|alle|lebensweg&jahr=<JJJJ>&art=…
 * - Ausgangsperson ist die Bezugsperson (Cookie bzw. „das bin ich“), gewählt
 *   über die Leiste „Bezugsperson“ (components/ReferenceBar.tsx) — dieselbe
 *   wie im Baum und im Forschungs-Fortschritt.
 * - person: einmalige Ansicht einer anderen Person per Adresse (Lesezeichen,
 *   „Lebensweg auf der Karte“ der Personenseite); ändert die Bezugsperson
 *   nicht, die Leiste sagt das und bietet „als Bezugsperson übernehmen“.
 * - mode: Vorfahren der Ausgangsperson (Standard), alle sichtbaren Personen
 *   oder „lebensweg“ (eigene Betriebsart, siehe LifePathPage).
 * - jahr: Startjahr (sonst das Jahr mit den meisten Personen auf der Karte).
 * - art (nur Lebensweg): person (Standard), vaterlinie, mutterlinie.
 */
export default async function MapPage({
  searchParams,
}: {
  searchParams: Promise<{ person?: string; mode?: string; jahr?: string; art?: string }>;
}) {
  const { scope } = await requireScope();
  const params = await searchParams;
  const jar = await cookies();
  const person = params.person && ID_PATTERN.test(params.person) ? params.person : null;
  if (params.mode === "lebensweg") {
    return (
      <LifePathPage
        scope={scope}
        person={person}
        cookie={jar.get(REFERENCE_COOKIE)?.value ?? null}
        kind={LIFE_PATH_ART[params.art ?? ""] ?? "person"}
      />
    );
  }
  const mode: MapMode | undefined = params.mode === "alle" ? "all" : params.mode === "vorfahren" ? "ancestors" : undefined;

  const cookie = jar.get(REFERENCE_COOKIE)?.value ?? null;
  const [view, reference] = await Promise.all([
    loadMapView(scope, { person, cookie, mode }),
    loadReferenceSummary(scope, { cookie }),
  ]);
  const p = view.payload;
  const requestedYear = Number(params.jahr);
  const initialYear = Number.isInteger(requestedYear) && requestedYear > 0 ? requestedYear : p.defaultYear;
  const shown = oneOffPerson(person, view.person, reference);
  const personParam = shown ? `person=${encodeURIComponent(shown.id)}&` : "";
  // Linien gibt es nur mit Ausgangsperson; auf der Karte immer an.
  const linesOn = view.person !== null;

  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">Karte</p>
        <h1 className="page-title">Wurzeln nach Jahr</h1>
        <p className="mt-1 max-w-3xl text-sm muted max-sm:hidden">
          Wo lebten die Vorfahren in einem bestimmten Jahr? Jede Person steht am zuletzt bekannten Ort; mit dem
          Zeitstrahl oder „Abspielen“ reist du durch die Familiengeschichte — daneben steht, wer damals lebte und wie
          alt er war.
        </p>
      </div>

      <MapControls
        reference={reference}
        shown={shown}
        personParam={personParam}
        current={view.mode}
        needsPerson={view.mode === "ancestors" && !view.person}
      />

      {view.mode === "ancestors" && !view.person ? (
        <p className="card p-4 text-sm" data-testid="map-empty">
          Für „Vorfahren“ fehlt eine Bezugsperson. Wähle oben mit „Person wählen …“ eine oder zeige{" "}
          <Link href="/map?mode=alle" className="btn-link">
            alle sichtbaren Personen
          </Link>
          .
        </p>
      ) : (
        <MapExplorer
          payload={p}
          initialYear={initialYear}
          grandparents={view.grandparents}
          showLines={linesOn}
          history={await listHistoryEvents()}
          initialHistory={historyEnabled(jar.get(HISTORY_COOKIE)?.value)}
        />
      )}

      {scope.isAdmin && p.unmappedTexts > 0 && (
        <p className="text-sm" data-testid="map-admin-hint">
          {p.unmappedTexts} {p.unmappedTexts === 1 ? "Ortsangabe hat" : "Ortsangaben haben"} in dieser Auswahl noch keine
          Koordinaten —{" "}
          <Link href="/admin/places" className="btn-link">
            Orte zuordnen
          </Link>{" "}
          <HelpLink to="orteZuordnen" compact label="Wie funktioniert das Zuordnen der Orte?" className="ml-1 align-middle" />
        </p>
      )}

      <details className="card p-3 text-sm" data-testid="map-rules">
        <summary className="disclosure font-medium">
          <DisclosureIcon />
          Wie wird gezählt?
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <strong>Lebend</strong> ist eine Person von ihrem Geburtsjahr bis zum Todesjahr. Fehlt die Geburt, zählt das
            früheste datierte Ereignis (Taufe, Heirat …); fehlt der Tod, das Jahr der Beerdigung, sonst höchstens 100 Jahre
            nach dem Beginn (nicht über das laufende Jahr hinaus).
          </li>
          <li>
            <strong>Ort</strong> ist der zuletzt bekannte bis zu diesem Jahr: Geburt, Ereignisse mit Ort und Datum (Wohnort,
            Volkszählung, Beruf, Auswanderung …), Heirat, Scheidung, Tod. Vor der ersten Ortsangabe gilt „ohne bekannten
            Ort“.
          </li>
          <li>
            <strong>Ungenaue Daten</strong> zählen mit ihrem Jahr: „um 1850“, „vor 1850“ und „nach 1850“ als 1850,
            „zwischen 1850 und 1854“ als 1852, ein Zeitraum mit seinem Beginn.
          </li>
          <li>
            <strong>Alter</strong> ist das Alter, das die Person in diesem Jahr erreicht: Jahr minus Geburtsjahr (fehlt die
            Geburt, das Jahr der Taufe). „Etwa“ steht davor, wenn die Geburt ungenau ist oder nur die Taufe bekannt ist; ohne
            beides „Alter unbekannt“.
          </li>
          <li>
            <strong>In diesem Jahr</strong> zählt Geburten (ersatzweise Taufen), Hochzeiten und Todesfälle (ersatzweise
            Beerdigungen) des Jahres. Eine Hochzeit erscheint nur, wenn du beide Partner sehen darfst.
          </li>
          <li>
            Orte, die nur als Region oder Land bekannt sind, stehen in deren Mitte. Gezählt werden nur Personen, die du sehen
            darfst.
          </li>
        </ul>
        <p className="mt-2">
          <HelpLink to="karte" label="Ausführlich mit Beispiel: wie die Karte zählt" />
        </p>
      </details>

      <MapAttribution ms={view.ms} showMs={scope.isAdmin} />
    </div>
  );
}

/**
 * Betriebsart „Lebensweg“ (/map?mode=lebensweg&person=<id>&art=…): die Orte
 * eines Lebens bzw. die Geburtsorte der Vater- oder Mutterlinie als Weg
 * (lib/services/life-path.ts, components/LifePathMap.tsx). Lädt nicht die
 * Kartendaten der anderen Betriebsarten.
 */
async function LifePathPage({
  scope,
  person,
  cookie,
  kind,
}: {
  scope: Scope;
  person: string | null;
  cookie: string | null;
  kind: LifePathKind;
}) {
  const [view, reference] = await Promise.all([
    loadLifePathView(scope, { person, cookie, kind }),
    loadReferenceSummary(scope, { cookie }),
  ]);
  const shown = oneOffPerson(person, view.person, reference);
  const personParam = shown ? `person=${encodeURIComponent(shown.id)}&` : "";
  const kinds: { kind: LifePathKind; label: string }[] = [
    { kind: "person", label: "Person" },
    { kind: "father", label: "Vaterlinie" },
    { kind: "mother", label: "Mutterlinie" },
  ];

  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow">Karte</p>
        <h1 className="page-title">Lebensweg</h1>
        <p className="mt-1 max-w-3xl text-sm muted max-sm:hidden">
          {kind === "person"
            ? "Die Orte eines Lebens als Weg: Geburt, Taufe, Wohnorte, Heirat, Auswanderung, Tod — in zeitlicher Reihenfolge, mit Jahreszahlen."
            : `Die ${kind === "father" ? "Vaterlinie" : "Mutterlinie"} hinauf: je Generation der Geburtsort, von der ältesten bekannten bis zur Person — so siehst du, wie die Familie gewandert ist.`}
        </p>
      </div>

      <MapControls
        reference={reference}
        shown={shown}
        personParam={personParam}
        current="lifepath"
        needsPerson={!view.person}
      />

      <div role="group" aria-label="Art des Wegs" className="flex flex-wrap gap-1" data-testid="lifepath-kinds">
        {kinds.map((k) => (
          <Link
            key={k.kind}
            href={`/map?${personParam}mode=lebensweg&art=${ART_OF[k.kind]}`}
            className="btn-secondary"
            aria-current={kind === k.kind ? "true" : undefined}
            data-testid={`lifepath-kind-${ART_OF[k.kind]}`}
            style={kind === k.kind ? { boxShadow: "inset 0 0 0 2px rgb(var(--accent-600))" } : undefined}
          >
            {k.label}
          </Link>
        ))}
      </div>

      {view.person && view.path ? (
        <LifePathMap key={`${view.person.id}-${kind}`} path={view.path} kind={kind} lineEnd={view.lineEnd} />
      ) : (
        <p className="card p-4 text-sm" data-testid="map-empty">
          Für den Lebensweg fehlt eine Bezugsperson. Wähle oben mit „Person wählen …“ eine.
        </p>
      )}

      <details className="card p-3 text-sm" data-testid="lifepath-rules">
        <summary className="disclosure font-medium">
          <DisclosureIcon />
          Wie entsteht der Weg?
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            <strong>Person:</strong> alle Angaben mit Ort — Geburt, Taufe, Wohnorte, Ausbildung und Beruf, Heirat,
            Aus- und Einwanderung, Tod, Beerdigung … Die Geburt steht vorn, Tod und Beerdigung hinten, dazwischen nach
            Datum. Angaben ohne Datum stehen unter „ohne Datum“ und gehören nicht zum Weg.
          </li>
          <li>
            <strong>Ungenaue Daten</strong> („um 1850“, nur das Jahr) werden mit ihrem Jahr eingeordnet und so
            beschriftet. Abweichende Zweitangaben zählen nicht.
          </li>
          <li>
            <strong>Vater- und Mutterlinie:</strong> je Generation der leibliche Vater bzw. die leibliche Mutter, mit
            Geburtsort (sonst Taufort). Die Linie endet, wo niemand erfasst ist, das Geschlecht nicht eindeutig ist
            oder eine Person nicht freigegeben ist.
          </li>
          <li>
            Auf der Karte stehen nur Orte mit Zuordnung. Folgen Stationen am selben Ort aufeinander, ist das ein
            Punkt; gestrichelt heißt: dazwischen liegt eine Station ohne Ort auf der Karte.
          </li>
        </ul>
        <p className="mt-2">
          <HelpLink to="lebensweg" label="Ausführlich mit Beispiel: wie der Lebensweg entsteht" />
        </p>
      </details>

      <MapAttribution ms={view.ms} showMs={scope.isAdmin} />
    </div>
  );
}
