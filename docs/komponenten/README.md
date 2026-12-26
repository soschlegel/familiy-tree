# Komponenten-Dokumentation

Fachlich-technische Beschreibung jeder Komponente bzw. jedes Moduls der
Stammbaum-App: wozu es da ist, was es tut, welche Regeln gelten, wer es
benutzt und welche Tests es abdecken. Sie erspart das Suchen im Code — der
Code bleibt aber die Wahrheit.

**Pflege:** Nach jeder abgeschlossenen Änderung im selben Commit
fortschreiben (siehe [AGENTS.md](../../AGENTS.md), Abschnitt 1).

Einstieg und Schnellstart: [README](../../README.md); Bedienung, Betrieb
und Tests je Thema: [docs/](../README.md) (`fachlich/`, `betrieb/`,
`entwicklung/`); frühere Stände und Umstiege für alte Installationen
(MinIO, `db-access`, Zwei-Image-Stack, privates Image, Baselining) stehen in
[docs/dev-history.md](../dev-history.md).

Die Hilfe **für Anwender** (ohne Technik, in der App unter `/hilfe`) steht
getrennt davon in [docs/anwender/](../anwender/README.md) und wird ebenso
mit jeder Änderung fortgeschrieben (AGENTS.md, „Anwender-Hilfe
fortschreiben“).

## Wegweiser

| Datei | Inhalt | Wann lesen |
|---|---|---|
| [datenmodell.md](datenmodell.md) | Alle Prisma-Modelle und Enums (`prisma/schema.prisma`), ungenaue Datumsangaben, Löschverhalten, Indizes, Liste der Migrationen und Migrationsregeln | Bei jeder Schemaänderung, beim Verstehen von Feldern |
| [dienste.md](dienste.md) | Dienstschicht `lib/services/`: Geschäftslogik für Seiten, API und MCP — Personen, Beziehungen, Ereignisse, Quellen/Belege, Bilder, Import/Export, Herkunft (Importe sichtbar machen und benennen), Dubletten und Zusammenführen, Changelog, Bezugsperson, Wurzeln und Ringe (Vorfahren generationsweise), Startseite „Heute in der Familie“, Karte/Orte (auch „Lebensweg“), KI-Zugang, Einstellungen der Installation (App vor Umgebungsvariable), Zeitgeschichte, Favoriten je Benutzer | Vor fachlichen Änderungen; Rechte- und Protokollfragen |
| [bibliotheken.md](bibliotheken.md) | Alle Module in `lib/` außer den Diensten: Rechte (Scope), Datumslogik, Dubletten-Bewertung, Verwandtschaft, Linien, Layouts (auch Ringe/Ahnenfächer), GEDCOM lesen/schreiben/importieren, Karte und Ortsverzeichnis, SSRF-Schutz, Audit/Pakete, Verzeichnis der Einstellungen, Zeitgeschichte (mitgelieferte Liste, Auswahl, Lebenszeit) | Bei Algorithmen und Regeln |
| [seiten-und-api.md](seiten-und-api.md) | Alle Seiten unter `app/` (Adresse, Rechte, Parameter, Daten) und alle API-Routen (Methode, Eingaben, Fehlercodes, Rechte, Dienst, Protokoll) | Bei Änderungen an Seiten oder Schnittstellen |
| [suche.md](suche.md) | Suche über die Freitexte: was durchsucht wird, Volltext und sinngemäß (Modell, Vektoren ohne pgvector), Rechte in zwei Stufen, Abgleich und Zeitplan ohne Worker, Messwerte | Bei Änderungen an Suche, Freitextfeldern, Rechten oder dem Image |
| [mcp.md](mcp.md) | MCP-Server: Anmeldung, Stufen, Limits, Server-Hinweis, jedes Werkzeug, Prompts, Ressource, Tests | Bei Änderungen an der KI-Schnittstelle |
| [oberflaeche-komponenten.md](oberflaeche-komponenten.md) | Alle React-Komponenten in `components/`, Gestaltungssystem `app/globals.css`, Zusammenspiel der Baumansichten (Fokus, Generationen, Zeitstrahl, Ringe) | Bei Änderungen an der Oberfläche |
| [pwa.md](pwa.md) | Installierbare App: Web-Manifest, Symbole (`scripts/icons.mjs`), Service Worker `/sw.js` (cacht nur die Offline-Seite), Versionswechsel, Installationshinweis und Seite „Als App installieren“, sichere Bereiche im eigenen Fenster | Bei Änderungen an Manifest, Service Worker, Symbolen, Kopf-/Fußzeile auf dem Telefon |
| [benachrichtigungen.md](benachrichtigungen.md) | Push-Benachrichtigungen: Web-Push mit VAPID (`web-push`; Schlüsselpaar selbst erzeugt und verschlüsselt gespeichert, Variablen als Übersteuerung), Geräte-Abos, Seite „Benachrichtigungen“, Geburtstags-Erinnerungen (Berechnung, Zeitplan im App-Prozess, Versandprotokoll gegen Doppelversand), Rechte, Nahtstelle zu den Favoriten | Bei Änderungen an Push, Service Worker, Geburtstagsregeln oder Favoriten |
| [betrieb-und-tests.md](betrieb-und-tests.md) | Skripte, Docker, Compose, CI, Konfiguration, Mock-Umgebung, Geodaten, Umgebungsvariablen; Aufbau von `tests/` und `e2e/`, bekannte Flakes | Bei Betrieb, Ausrollen und Tests |
| [paket-skills.md](paket-skills.md) | Paket-Skills unter `.claude/skills/` (Worktree einrichten, prüfen, ansehen, abschließen): Herkunft aus der Skills-Vorlage, `projekt.json`, Schutzregeln | Bei Änderungen an Worktree-Abläufen, Mock-Port oder Skills |
| [../sicherheit.md](../sicherheit.md) | Sicherheitsprüfung: geprüfte Bereiche, behobene Befunde, akzeptierte Restrisiken, Hinweise für den Betrieb | Bei Änderungen an Anmeldung, Rechten, Schnittstellen oder Betrieb |

## Grobe Architektur

- **Oberfläche:** Next.js App Router. Seiten (`app/**/page.tsx`) sind
  Server-Komponenten, die über die Dienste Daten laden; interaktive Teile
  sind Client-Komponenten in `components/`, die über `components/api-client.ts`
  die API-Routen aufrufen.
- **Schnittstellen:** API-Routen (`app/api/**/route.ts`) laufen über
  `route()` in `lib/api.ts` (Herkunftsprüfung, Anmeldung, Größen- und
  Anfragegrenzen, Rechteprüfung, Fehlerabbildung, Changelog-Paket je
  Anfrage, Kopfzeilen gegen Zwischenspeichern) und rufen die Dienste.
  Ergebnis der Sicherheitsprüfung: [../sicherheit.md](../sicherheit.md). Der MCP-Server
  (`mcp/`, `/api/mcp`) nutzt dieselben Dienste mit den Rechten des
  Schlüssel-Inhabers.
- **Geschäftslogik:** `lib/services/` — alle Regeln, Rechteprüfung über den
  Scope (`lib/scope.ts`), Protokoll über `lib/audit.ts`/`lib/change-sets.ts`.
- **Daten:** PostgreSQL über Prisma (`lib/prisma.ts`), Bilder als Dateien
  unter `MEDIA_DIR` (`lib/storage.ts`).
- **Querschnitt:** Rechte = Familien × Rolle (Betrachter/Bearbeiter/Admin);
  unsichtbare Personen erscheinen als „nicht freigegeben“ und dürfen nirgends
  durchsickern — auch nicht in Zahlen, Verwandtschaftsgraden oder Karten.
