import type { ExportFamilyOverview, ExportPersonCard } from "@/lib/export-selection";

import { FoldedCard } from "./DataSection";
import { GedcomExportDialog } from "./GedcomExportDialog";

/**
 * Karten des Abschnitts „Sichern und weitergeben“ (Seite „Daten“): Sicherung
 * im eigenen Format und GEDCOM für andere Programme. Für alle Benutzer; der
 * Server gibt nur Sichtbares heraus.
 */
export function DataExport({
  gedcomOverview,
  gedcomSelf = null,
  gedcomPerson = null,
}: {
  gedcomOverview: ExportFamilyOverview;
  /** Eigene Person für die Vorbelegung „Ab einer Person“. */
  gedcomSelf?: ExportPersonCard | null;
  /** Einstieg von der Personenseite: Dialog gleich mit dieser Person öffnen. */
  gedcomPerson?: ExportPersonCard | null;
}) {
  return (
    <div className="grid gap-4 md:grid-cols-2 [&>*]:min-w-0">
      <div className="card p-5">
        <h3 className="section-title">Sicherung herunterladen</h3>
        <p className="mt-1 text-sm muted">
          Alles in einer Datei: Personen, Beziehungen, Ereignisse, Quellen mit Belegen und die Bilder. Gut zum Aufheben
          oder für den Umzug der App auf einen anderen Server.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href="/api/export?format=zip" className="btn-primary">
            ZIP mit Bildern
          </a>
          <a href="/api/export?format=json" className="btn-secondary">
            Nur JSON
          </a>
        </div>
        <p className="mt-3 text-sm muted">
          „Nur JSON“ enthält dasselbe ohne die Bilddateien. Beide Dateien liest nur diese App; einspielen kann sie ein
          Administrator.
        </p>
      </div>

      <div className="card p-5">
        <h3 className="section-title">Für andere Stammbaumprogramme</h3>
        <p className="mt-1 text-sm muted">
          Eine Datei zum Austausch mit Programmen wie MyHeritage, Ancestry, Gramps oder Ahnenblatt; das Format heißt
          GEDCOM. Vor dem Herunterladen wählst du, welche Familien hineinkommen — oder eine Person mit ihren Vorfahren.
        </p>
        <GedcomExportDialog overview={gedcomOverview} self={gedcomSelf} initialPerson={gedcomPerson} />
      </div>
    </div>
  );
}

/** Karte im Abschnitt „Für Fachleute“: was die GEDCOM-Datei enthält. Für alle, die exportieren. */
export function GedcomFormatInfo() {
  return (
    <FoldedCard
      title="Aufbau der GEDCOM-Datei"
      hint="Was in der Datei für andere Stammbaumprogramme steht."
      testId="gedcom-format"
    >
      <p className="text-sm muted">
        GEDCOM 5.5.1 mit Ereignissen, Namen, Quellen und Belegen; beim Import aufbewahrte Zusatzangaben (z.B. von
        MyHeritage) werden zurückgeschrieben. Ob MyHeritage, Gramps oder Ancestry die Datei vollständig übernehmen, ist
        noch nicht ausprobiert.
      </p>
    </FoldedCard>
  );
}
