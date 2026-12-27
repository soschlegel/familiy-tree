import { cookies } from "next/headers";
import Link from "next/link";

import { requireScope } from "@/lib/session";
import { can } from "@/lib/authz";
import { listFamilies } from "@/lib/services";
import { GEDCOM_PERSON_PARAM } from "@/lib/export-selection";
import { exportFamilyOverview, exportStartPersonCard } from "@/lib/services/export-selection";
import { storedSelfPersonId } from "@/lib/services/reference";
import { BackupImport } from "@/components/BackupImport";
import { DataExport, GedcomFormatInfo } from "@/components/DataExport";
import { DataSection } from "@/components/DataSection";
import { GedcomImport } from "@/components/GedcomImport";
import { ImportHistory } from "@/components/ImportHistory";
import { ImportRawData } from "@/components/ImportRawData";
import { DuplicateEntriesCleanup } from "@/components/DuplicateEntriesCleanup";
import { HelpLink } from "@/components/HelpLink";
import { RememberedFolds } from "@/components/RememberedFold";
import { OPEN_FOLDS_COOKIE, parseOpenFolds } from "@/lib/open-folds";

export const dynamic = "force-dynamic";
export const metadata = { title: "Daten" };

export default async function DataPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { session, scope } = await requireScope();
  const canImport = can(session.user.role, "data:import");
  const canManagePlaces = can(session.user.role, "place:manage");
  const raw = (await searchParams)[GEDCOM_PERSON_PARAM];
  const fromPerson = Array.isArray(raw) ? raw[0] : raw;
  const [families, gedcomOverview, gedcomSelf, gedcomPerson] = await Promise.all([
    canImport ? listFamilies(scope).then((list) => list.map((f) => ({ id: f.id, name: f.name }))) : Promise.resolve([]),
    // Familien und Personenzahlen für den Auswahldialog des GEDCOM-Exports.
    exportFamilyOverview(scope),
    // Vorbelegung „Ab einer Person“: eigene Person bzw. die Person, von deren
    // Seite man kommt — jeweils nur, wenn sichtbar.
    storedSelfPersonId(scope).then((id) => exportStartPersonCard(scope, id)),
    exportStartPersonCard(scope, fromPerson),
  ]);

  // Was diese Person auf diesem Gerät zuletzt aufgeklappt hatte, kommt gleich offen vom Server.
  const openFolds = parseOpenFolds((await cookies()).get(OPEN_FOLDS_COOKIE)?.value, scope.userId);

  return (
    <RememberedFolds open={openFolds} userId={scope.userId}>
      <div className="space-y-8">
        <div>
          <p className="eyebrow">Daten</p>
          <h1 className="page-title">Sichern und einspielen</h1>
          <p className="mt-1 text-sm muted">
            Den Stammbaum als Datei herunterladen, um ihn zu sichern oder weiterzugeben.
            {canImport && " Als Administrator holst du hier auch Daten in die App und räumst danach auf."}
          </p>
        </div>

        <DataSection
          id="export"
          title="Sichern und weitergeben"
          intro="Lade den Stammbaum herunter — für dich als Sicherung oder für Verwandte, die ein anderes Programm benutzen. In der Datei steht nur, was du selbst sehen darfst."
        >
          <DataExport gedcomOverview={gedcomOverview} gedcomSelf={gedcomSelf} gedcomPerson={gedcomPerson} />
        </DataSection>

        {canImport ? (
          <DataSection
            id="import"
            title="Daten einspielen"
            intro="Hole einen Stammbaum aus einem anderen Programm in die App. Zuerst siehst du immer eine Vorschau — geändert wird erst etwas, wenn du bestätigst. Eine Sicherung dieser App spielst du weiter unten unter „Für Fachleute“ ein."
          >
            <GedcomImport families={families} />
            <ImportHistory />
          </DataSection>
        ) : (
          <DataSection id="import" title="Daten einspielen" intro="Nur Administratoren können Daten einspielen." />
        )}

        {canManagePlaces && (
          <DataSection
            id="cleanup"
            title="Aufräumen"
            intro="Nacharbeiten, meist nach einem Import: wenn Orte auf der Karte fehlen."
          >
            <div className="card p-5" data-testid="data-places-link">
              <h3 className="section-title">Orte für die Karte</h3>
              <p className="mt-1 text-sm muted">Sage der App, welcher Ort gemeint ist, damit er auf der Karte erscheint.</p>
              <div className="mt-3 flex items-center gap-2">
                <Link href="/admin/places" className="btn-secondary">
                  Orte zuordnen
                </Link>
                <HelpLink to="orteZuordnen" compact label="Wie funktioniert das Zuordnen der Orte?" />
              </div>
            </div>
          </DataSection>
        )}

        <DataSection
          id="experts"
          title="Für Fachleute"
          intro={
            canImport
              ? "Selten nötig: technische Einzelheiten und Werkzeuge für besondere Fälle, etwa nach einem Umzug der App oder wenn nach einem Import etwas doppelt dasteht. Im Alltag kannst du diesen Abschnitt überspringen."
              : "Selten nötig: technische Einzelheiten zur Datei. Im Alltag kannst du diesen Abschnitt überspringen."
          }
        >
          <GedcomFormatInfo />
          {canImport && (
            <>
              <ImportRawData />
              <DuplicateEntriesCleanup />
              <BackupImport />
            </>
          )}
        </DataSection>
      </div>
    </RememberedFolds>
  );
}
