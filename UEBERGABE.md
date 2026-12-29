# Übergabe (Stand 29.12.2026)

Kurze Arbeitsnotiz für die nächste Sitzung: Stand, Arbeitsumgebung, Fallen,
offene Punkte. Was gebaut ist, beschreibt
[docs/komponenten/](docs/komponenten/README.md); was wann ausgerollt wurde,
[CHANGELOG.md](CHANGELOG.md) und die Git-Historie. Beim Weiterarbeiten
aktuell halten — Erledigtes streichen, keine Paketgeschichte sammeln.

## Stand

- `main` = ausgerollter Stand. Jeder Merge nach `main` baut das Image
  (GitHub Actions, Workflow „Images“) und zieht den Branch `deploy` nach;
  Portainer aktualisiert den Stack von dort. **Ein Merge ist ein
  Produktiv-Deployment auf echte Daten.**
- `optimierung` = Arbeitsbranch.
- Release **2026-12-29.3** über Pull Request #16 (Vitest 2100 bestanden,
  keiner übersprungen — auf dem Endstand ohne die 22 Zeittests, weil der
  Rechner von einem anderen Projekt voll ausgelastet war; mit Zeittests
  lief derselbe Code vorher im Worktree vollständig durch; E2E 667
  bestanden, 1 übersprungen, im zweiten Versuch nach einer Korrektur an
  `e2e/read/help-window.spec.ts`): sieben Pakete in einem Zug, vom
  Eigentümer vorab per Formular entschieden (Brain, „Stammbaum –
  Entscheidungen“). Keine Migration.
  - Aufräumen: MCP-Werkzeuge nach Themen unter `mcp/tools/` (Vertragstest
    `tests/mcp-tools-contract.test.ts` hält Namen, Beschreibung, Schema und
    Reihenfolge fest), Anzeigenamen in `lib/person-name.ts`, Gruppenbildung
    über `lib/group-by.ts`.
  - Export in Stücken (`lib/download.ts`, `lib/zip-stream.ts` mit ZIP64,
    `planExport`/`exchangeJson`, `gedcomRecordWriter`): Fehler nach dem
    ersten Byte brechen die Verbindung ab. Der Reverse-Proxy muss HTTP/1.1
    zur App sprechen (`docs/betrieb/reverse-proxy.md`), sonst kann er einen
    abgebrochenen Download als vollständig weiterreichen — am echten Proxy
    nicht geprüft.
  - Einspielen in Stücken (`lib/services/exchange-upload.ts`,
    `exchange-file.ts`, `lib/zip-read.ts`, `lib/json-stream.ts`,
    `lib/spool.ts`): Hochladen in 16-MB-Stücken in den Temp-Ordner des
    Containers (Dateigröße plus 1 GB frei nötig), Lauf im Hintergrund, die
    Karte fragt nach; weiter eine Transaktion mit 10 Minuten Zeitgrenze
    (96 000 Personen brauchten auf dem Entwicklungsrechner gut 4 Minuten,
    auf der NAS ungemessen). `POST /api/import` nimmt kein Formular mehr.
  - Familienzeitleiste: Seiten kommen aus der Datenbank (`familyEntryKeys`);
    die alte Fassung bleibt als Testhilfe
    (`tests/family-timeline-reference.ts`) und muss bei gewollten
    Änderungen mitgezogen werden.
  - Stammbaum: Reihenfolge der Kästen in `lib/layer-order.ts`, waagerechte
    Lage in `lib/layer-place.ts`, Bewertung an den gezeichneten Linien
    (`lib/line-check.ts`), Zeitstrahl-Linien in `lib/timeline-lines.ts`,
    geschätzte Lage ohne Geburtsdatum in `lib/birth-estimate.ts`. Garantie
    „nie mehr Kreuzungen als das frühere Verfahren“ bis 2000 Kästen;
    Messung mit `TREE_METRICS=1 npx vitest run tests/tree-order.test.ts`
    (Maßstab: erzeugter Bestand mit 2166 Personen). Bekannte Reste in
    großen Bäumen: einzelne täuschende Stellen, im Zeitstrahl einzelne
    Linien durch Karten; die Breite bleibt, der Baum ist höher.
  - Karte: Vollbild über `useTreeFullscreen`, Jahr auf der Karte, Abspielen
    mit 1, 2 oder 5 Jahren je Sekunde (`SPEEDS` in `MapExplorer.tsx`).
- Release **2026-12-29.2** über Pull Request #15 (Vitest 1994 bestanden,
  keiner übersprungen; E2E 654 bestanden, 1 übersprungen — im ersten
  Versuch scheiterte einmalig `e2e/read/data-page.spec.ts` am Wechsel zu
  „Orte zuordnen“, die Wiederholung lief durch; keine Migration): GEDCOM-Export und Sicherung
  bauen Zuordnungen einmal vorab auf (`lib/group-by.ts`) und machen Pausen
  über `lib/pace.ts` — bei 12 000 Personen 6 statt 25 s, der Server ist
  höchstens rund 0,1 s am Stück belegt; `searchPersons` liefert ohne
  `limit` höchstens `MAX_PAGE_SIZE` (1000) je Antwort; die Familienzeitleiste
  gruppiert Ereignisse einmal (`lib/services/timeline.ts`). Gleichheit der
  Export-Ausgabe über feste Prüfwerte in `tests/export-unchanged.db.test.ts`
  — nach gewollten Änderungen am Format oder an den Mock-Daten nachziehen.
- Release **2026-12-29.1** über Pull Request #14 ausgerollt. Hilfe als Fenster über der Seite
  (`components/HelpWindow.tsx`, gemeinsames Fenster `ModalDialog`, Route
  `GET /api/help/[topic]`, Verlauf in `lib/help/trail.ts`; `newTab` an
  `HelpLink` entfällt). Gleichzeitige Änderungen für Ereignisse,
  Beziehungen, Quellen, weitere Namen und Belege über gemeinsame Bausteine
  (`lib/form-state.ts`, `lib/services/form-base.ts`,
  `components/useEditForm.ts`, `components/EditConflict.tsx`) — das
  Personenformular läuft ebenfalls darauf. Importe nehmen
  `lockFamilyGraph` und prüfen die Beziehungsregeln unter der Sperre
  (`lib/services/relationship-rules.ts`; wartende Aufrufe bis 11 Minuten,
  `GRAPH_TX_OPTIONS`). Abfragen mit langen Kennungslisten laufen in Teilen
  (`lib/in-chunks.ts`) — Postgres nimmt höchstens 32 767 Werte je
  Anweisung, und Prisma teilt nur eine einzelne Liste ohne weitere Werte
  selbst auf; neue Abfragen über Listen, die mit dem Bestand wachsen,
  gehören über diesen Helfer. Keine Migration. Prüfstand:
  Schema-Vergleich ohne Abweichung, Typecheck, Lint, Vitest 1990 bestanden
  und 0 übersprungen, `npm run test:e2e` 654 bestanden, 1 übersprungen. Nur
  an Mock-Daten und in Chromium geprüft.
- Davor: Release **2026-12-28.1** über Pull Request #13 ausgerollt. Import: Treffer nur über die
  laufende Nummer werden gegen Name, Geburt und Geschlecht geprüft
  (`lib/services/import-xref-check.ts`, `plausiblySameEntry`), Zweifelsfälle
  müssen in der Vorschau entschieden werden
  (`lib/services/import-doubtful.ts`, `components/ImportDoubtful.tsx`,
  Plan-Version 4 — offene Vorschauen neu laden); Nacharbeiten eines
  unterbrochenen Imports im Feld `ImportBatch.followUp` (Migration
  `20261227000200_import_nacharbeiten`, rein ergänzend,
  `lib/services/gedcom-followup.ts`); Bereinigung vergleicht beim Schreiben
  neu; eine Sperre für den Beziehungsgraphen (`lib/services/graph-lock.ts`)
  für Beziehungen und Zusammenführen — Importe nehmen sie noch nicht.
  Oberfläche: Telefon-Anordnung (`components/PhoneDisclosure.tsx`),
  Startausschnitt von Karte und Zeitstrahl, Zeile „Familie“ auf der
  Personenseite, Menü-Markierung (`lib/nav-section.ts`), Seite „Daten“ in
  vier Abschnitten mit je Person gemerktem Aufklappen
  (`components/RememberedFold.tsx`, `lib/open-folds.ts`), alle Rückfragen
  über `useConfirm` (`components/ConfirmDialog.tsx`; ein Test hält
  `confirm()` fern), Gestaltungsregeln in `app/globals.css`
  (`segmented`, `chip`, `link`, `flow-list`, Breitenstufe `schmal`),
  Baumlinien (`lib/tree-lines.ts`). Nur an Mock-Daten und in Chromium
  angesehen; echte Importdateien, echte Geräte, Safari und Firefox
  ungeprüft. Prüfstand: Schema-Vergleich ohne Abweichung, Typecheck, Lint,
  Vitest 1925 bestanden und 0 übersprungen, `npm run test:e2e` 622
  bestanden, 1 übersprungen. Entscheidungen in der Brain-Notiz „Stammbaum –
  Entscheidungen“.
- Davor: Release **2026-12-27.2** über Pull Request #12 ausgerollt, der
  geänderte Image-Bau lief dabei erstmals und war grün (Zeitpunkte in der Zeit des Geräts,
  auch im Änderungsverlauf — `components/LocalTime.tsx`,
  `lib/change-time.ts`; Zusammenführen liest je Paar nur die Linien der
  beiden — `lineageEdges` in `lib/services/merge.ts`; Graph ohne
  Notiztexte; Index `Source.mediaId`, Migration
  `20261227000100_quelle_bild_index`, rein ergänzend. **Image-Bau geändert:**
  Der Job `checks` in `.github/workflows/images.yml` hat eine
  Wegwerf-Datenbank, prüft die Migrationen auf einer leeren Datenbank
  gegen das Schema und lässt übersprungene Tests scheitern
  (`TEST_FORBID_SKIP`, `tests/no-skip-reporter.ts`); Zeitgrenzen sind dort
  ausgenommen (`TEST_SKIP_TIMING`, `tests/timing.ts`). Der geänderte
  Workflow läuft mit diesem Release zum ersten Mal — scheitert er, entsteht
  kein Image; Hilfe in `docs/betrieb/fehlersuche.md`. Prüfstand: Typecheck,
  Lint, Vitest 1822 bestanden und 0 übersprungen, `npm run test:e2e` 556
  bestanden, 1 übersprungen; nur an Mock-Daten, nicht im Container mit
  UTC geprüft).
- Davor: Release **2026-12-27.1** über Pull Request #11 ausgerollt (Person bearbeiten erkennt
  gleichzeitige Änderungen je Feld — `lib/person-form.ts`,
  `lib/services/person-form.ts`, `updatePerson` mit `base`; JSON/ZIP-Import
  als Dienst in einer Transaktion, leert nie, Auffangwerte zählen als leer,
  Zusammengeführte kommen nicht zurück — `lib/services/exchange-import.ts`;
  Personen- und Quellenauswahl suchen auf dem Server — `lib/picker.ts`,
  `components/SearchPicker.tsx`, `/api/persons/pick`, `/api/sources/pick`.
  Prüfstand: keine Migration, Typecheck, Lint, Vitest ohne übersprungene
  Tests, `npm run test:e2e` 554 bestanden, 1 übersprungen. Nur an Mock-Daten
  angesehen; dunkle Darstellung der neuen Auswahl und die geöffnete Auswahl
  in der Benutzerverwaltung nicht im Bild geprüft. Entscheidungen dazu in
  der Brain-Notiz „Stammbaum – Entscheidungen“).
- Davor: Release **2026-12-26.2** (Zusammenführen: Auswahl der
  abweichenden Angaben vor dem Knopf — `components/MergeView.tsx`;
  Dublettenkarten je Person; Lebensdaten überall über `lifeSpan`, auch
  Ortsseite, Suchtitel, Karte und Trefferlisten; Reihenfolge bei gleichem
  Datum an einer Stelle — `lifeOrderRank` in `lib/events.ts`; eine
  Zählregel lebend/verstorben — `lib/life-status.ts`, Datenlücken daran
  angeglichen; gemeinsamer Aufklapp-Pfeil `components/DisclosureIcon.tsx`;
  Neuigkeiten setzen Fettdruck um; „Rekorde“ ohne Vorabladen der
  Personen-Links. Prüfstand: keine Migration, Typecheck, Lint, Vitest
  1758/1758, `npm run test:e2e` 542 bestanden, 1 übersprungen. Nur an
  Mock-Daten und in der Sicht eines Administrators angesehen; offene Funde
  der Oberflächen-Durchsicht stehen in der Brain-Notiz „Aufgaben“).
- Davor: **2026-12-26.1**, am 26.12. über Pull Request #9 nach
  `main` gegangen, Image gebaut, `deploy` nachgezogen (Sicheres Zusammenführen: eine
  Gleichheitsregel mit dem Import — `lib/import-equality.ts` in
  `lib/services/merge.ts`; „kein Duplikat“ sperrt hart, auch über Dritte;
  ohne eigene Bewertung höchstens „wahrscheinlich“; Begründungen als
  Kennungen; „Importe verbinden“ lehnt veraltete Läufe ab; Quellen werden
  beim Zusammenführen nicht zusammengelegt. Bild-Upload über MCP:
  `request_media_upload` und `PUT /api/media-upload/<Token>` —
  `lib/services/media-uploads.ts`. GEDCOM-Kürzel als Ereignisbezeichnung
  werden bei der Anzeige übersetzt — `eventLabelText` in `lib/events.ts`,
  `DOC_VERSION` 3. Paket-Skills aus der Skills-Vorlage 1.2.0 unter
  `.claude/skills/`). Offen beim Eigentümer: am Reverse-Proxy
  `/api/media-upload/` vom Zugriffsprotokoll ausnehmen
  ([docs/betrieb/reverse-proxy.md](docs/betrieb/reverse-proxy.md), an
  keinem echten Proxy ausprobiert). Ungeprüft: alles an echten Daten, die
  Dauer der neuen Prüfung vor „Importe verbinden“ bei großem Bestand, der
  Upload über claude.ai. Offene Funde der Code-Durchsicht vom 26.12. stehen
  in der Brain-Notiz „Aufgaben“ (u. a. JSON/ZIP-Import setzt fehlende
  Felder zurück; zwei Bearbeiter überschreiben sich still).
  Davor **2026-12-07.1** (Import: exakt gleiche Ereignisse,
  Quellen und Belege an zugeordneten Personen und Beziehungen werden
  wiederverwendet statt doppelt angelegt — `lib/import-equality.ts`,
  `reuseEqualSubRecords` in `lib/services/gedcom-import.ts`; Ort über die
  Ortskennung, auch in der Exportform des eigenen Exports
  (`lib/services/place-identity.ts`); Text der Ereigniszeile bei Arten ohne
  echten Wert nach `notes`, Belege an der Familie `PARTNERSHIP`;
  Admin-Aktion „Doppelte Einträge zusammenlegen“ unter Daten —
  `lib/services/import-cleanup.ts`. Auslöser: Rundreise App → MyHeritage →
  App mit sich überschneidenden Teilbäumen. Nur mit erfundenen Daten
  geprüft; die Altfälle im echten Bestand löst der Eigentümer selbst aus).
  Offen dazu: Vorschläge für nur ähnliche Ereignisse (andere Datumsschärfe,
  Ort nur einseitig zugeordnet, andere Notiz); „Rückkehr erkennen“ — der
  Export schreibt Kennungen nur aus früheren Importen, eine eigene stabile
  Kennung fehlt, und ob MyHeritage Kennungen beim Rundlauf erhält, ist
  ungeprüft.
  Wackelnde Tests behoben: `tests/records.test.ts` misst das Wachstum
  statt einer festen Sekunde; `e2e/read/notifications.spec.ts` wartet auf
  die Anzeige im Service Worker (das Abfragen selbst löschte die
  Mitteilung).
  Davor **2026-12-04.4** (Suche: Anführungszeichen suchen eine
  genaue Wortfolge — `parseQuery` in `lib/search/text.ts`,
  `phraseto_tsquery` in `lib/search/search.ts`; mit Wortfolge keine rein
  sinngemäßen Treffer; Wörter ohne Anführungszeichen bleiben mit ODER
  verknüpft; gilt auch für das MCP-Werkzeug `search_notes`. Nicht gemessen:
  Rang und Zeitbedarf auf dem echten Bestand).
  Am selben Tag **.3** (eine Bezugsperson für Baum, Karte
  samt Lebensweg und Forschungs-Fortschritt: Leiste
  `components/ReferenceBar.tsx` mit `ReferenceChooser`, gemerkt im Cookie
  `tree-bezug`; der Baum merkt den Fokus nicht mehr und öffnet immer bei
  der Bezugsperson — vom Eigentümer so entschieden; `?person=` auf Karte
  und Fortschritt ist nur noch eine einmalige Ansicht „Nur hier“.
  Mehrfach maskiertes HTML aus Importen wird ganz aufgelöst —
  `lib/gedcom/html.ts`, Suchindex `DOC_VERSION` 2, baut sich nach dem
  Ausrollen neu auf). Offen: Auf dem Telefon wird die Leiste mit „Sicht
  von …“ bzw. „Nur hier …“ mehrzeilig und schiebt den Baum nach unten
  (nicht nachgemessen).
  „MARR“ als Ereignisname in Suchtreffern: behoben — frei benannte
  Ereignisse, deren Bezeichnung in der Datei nur ein GEDCOM-Kürzel ist
  (`EVEN` mit `TYPE MARR`), zeigt die App überall deutsch
  (`eventLabelText`, `lib/events.ts`); gespeicherte Daten unverändert,
  Suchindex `DOC_VERSION` 3 baut sich nach dem Ausrollen neu auf. Offen:
  ob solche Ereignisse zur Heirat der Partnerschaft werden sollen.
  Am selben Tag **.2** (Seite „Als App installieren“
  `/als-app` mit Menüeintrag „App installieren“ —
  `components/pwa/InstallApp.tsx`, gemeinsamer Stand
  `components/pwa/install-state.ts`; Kopfzeile auf jeder Seite an
  derselben Kante — `NAV_WIDTH_CLASS` in `components/pageWidth.ts`;
  Benutzerverwaltung: `/admin/users` und `/admin/families` als Karten über
  die ganze Breite (`cols-user`, `cols-field`, `components/UserIdentity.tsx`),
  Einladen in einem Schritt (`POST /api/users` mit `userInviteInput`),
  Rückfragen über `components/ConfirmDialog.tsx`, Anwender-Hilfe
  `docs/anwender/20-benutzer-und-zugriffe.md`). Ungeprüft: Installation
  auf echten Geräten. Am selben Tag **.1** (Import-Speicher gesenkt: Schreiben
  in Stücken, Rechenschleifen mit Pausen — `lib/pace.ts`, Messpunkte
  `lib/gedcom-import/probe.ts`, Messskript
  `scripts/bench-import-memory.ts` mit Vorher-Nachher-Vergleich;
  Speicherschutz der Vorschläge `pairBudget` in
  `lib/services/import-suggestions.ts` — bei zu wenig freiem Speicher wird
  der Abgleich mit Meldung ausgelassen, vom Eigentümer so bestätigt;
  Suchindex wartet während Importen — `lib/search/hold.ts`,
  `lib/search/throttle.ts`, Modell mit einem Thread,
  `SEARCH_EMBED_THREADS`). Auslöser: Importe machten die Produktion sehr
  langsam bis zum Absturz; nachgestellt als „heap out of memory“ mit
  knapper Heap-Grenze, auf dem Server selbst nicht gemessen. Für die
  Pausen und den Speicherschutz gibt es keine eigenen Vitest-Tests.
  Davor **2026-12-03.1** (Karte mit neuem Kartengrund,
  Ländernamen, Ortsnamen und Maßstab — `components/MapBackdrop.tsx`,
  `lib/map/labels.ts`; Seitenbreiten in Stufen mit fließenden Spalten —
  `components/pageWidth.ts`, Raster-Klassen `cols-*` in `app/globals.css`;
  Personenseite mit Profil-Seitenleiste, Abschnitten als Karten
  (`components/FlowSections.tsx`) und „Verwaltung“ zum Aufklappen
  (`components/PersonManage.tsx`); Push ohne Einrichtung: das
  VAPID-Schlüsselpaar entsteht von selbst und liegt verschlüsselt in
  `AppSetting` — `lib/notifications/vapid.ts`, `lib/crypto/secret-box.ts`;
  `VAPID_*` nur noch Übersteuerung, Aus-Schalter `PUSH_NOTIFICATIONS=off`).
  Echte Zustellung einer Mitteilung auf einem Gerät ist ungeprüft. Wer
  `AUTH_SECRET` ändert, erzwingt ein neues Schlüsselpaar — alle Geräte
  müssen Benachrichtigungen neu einschalten.
  Davor **2026-12-02.2** (Favoriten je Benutzer mit Stern,
  Filter und Abschnitt auf der Startseite; Push-Benachrichtigungen zu
  Geburtstagen lebender Favoriten, Seite `/benachrichtigungen`; Häkchen
  „verstorben“ ohne Sterbedaten, zentrale Regel `lib/life-status.ts`,
  Austauschformat Version 6). Am selben Tag **.1** (Suche über alle Freitexte `/suche`
  mit MCP-Werkzeug `search_notes`, Stammbaum als App installierbar,
  Karte: „Abspielen“ immer vorhanden). App-Image seitdem Debian statt
  Alpine. Auf dem Server läuft die Suche zunächst **nur nach Wörtern**
  (`SEARCH_EMBEDDINGS` im Stack Standard `off`, Entscheidung des
  Eigentümers wegen des Arbeitsspeichers; Einschalten mit `on`).
  Davor **2026-11-27.6** (GEDCOM-Export „Ab einer Person“ mit
  wählbaren Verwandten), am selben Tag .5 (Startseite: Geburtstage
  Lebender zuerst; Zeitgeschichte mit Geltungsbereich und regionaler
  Reihenfolge), .4 (Zeitgeschichte über MCP lesen und pflegen,
  Vermerk „von KI, ungeprüft“ bis zur Bestätigung) und **.3** (Startseite „Heute in der Familie“,
  `/kinship` „Wie sind wir verwandt?“, Lebenslauf-Text, Karte: Lebensweg
  und Zeitreise, Ringe: Nachfahren und Druckseite, Seiten „Rekorde“ und
  „Forschungs-Fortschritt“, Zeitgeschichte), .2
  (Ansicht „Ringe“ im Stammbaum) und .1 (Abschnitt „Wurzeln“ auf der Personenseite, Seite
  „Statistik“) und **2026-11-26.3** (Anmeldung per E-Mail-Link über SMTP,
  Vollbild im Stammbaum, Vorschläge schon beim GEDCOM-Import gegen alle
  vorhandenen Personen, Familien auch an Ereignis-/Namens-/Beleg-/Bild- und
  Beziehungseinträgen der Änderungsgeschichte, Content-Security-Policy mit
  Not-Schalter `CSP_MODE`), am selben Tag .2 (Verlauf aufgegangener
  Personen, verschlankte Doku) und .1 (Seite „Einstellungen“). Neueste
  Migration: `20261202000300_verstorben` (Liste aller
  Migrationen:
  [datenmodell.md](docs/komponenten/datenmodell.md#migrationen-prismamigrations)).
- Prüfstand des Releases 2026-12-26.1: eine neue, rein ergänzende Migration
  (`MediaUploadTicket`), Typecheck, Lint, Vitest 1736/1736 (Image nicht
  lokal gebaut, nur in GitHub Actions); `npm run test:e2e`
  (Produktions-Build, strenger Hydration-Wächter, CSP-Wächter): 540
  bestanden, 1 übersprungen. Bei hoher Fremdlast auf dem Rechner war die
  lokale Datenbank zeitweise nicht erreichbar (Datenbanktests übersprungen,
  E2E-Abbruch beim Befüllen) — dann wiederholen, nicht im Code suchen.
- Git-Verlauf am 23.11. umgeschrieben (alle Zweige neu hochgeladen). Ältere
  Klone und Worktrees passen nicht mehr dazu — neu klonen statt
  zusammenführen.

### Arbeitsumgebung für Sub-Agenten

Je Paket ein eigener Worktree mit eigener Mock-Datenbank und eigenem Port
(AGENTS.md, Abschnitt 2):

```powershell
docker compose -f docker-compose.dev.yml up -d     # Postgres (einmal für alle Worktrees)
node .claude/skills/paket-einrichten/einrichten.mjs <paket>
```

Das legt Worktree, Branch `paket/<paket>`, `.env` (mit `MOCK_DATABASE_URL`
und `MOCK_PORT`), Abhängigkeiten samt `prisma generate` (Install-Skripte
sind blockiert) und die befüllte Mock-Datenbank an.

Gezielt prüfen: `node .claude/skills/paket-pruefen/pruefen.mjs` (Schema,
Typecheck, Lint, Vitest) und nur die Playwright-Specs des eigenen Bereichs
(`npm run test:e2e -- e2e/read/….spec.ts`); Seiten fotografieren mit
`ansehen`. Anleitungen: [docs/entwicklung/pakete.md](docs/entwicklung/pakete.md),
[docs/entwicklung/tests.md](docs/entwicklung/tests.md),
[docs/entwicklung/mock-daten.md](docs/entwicklung/mock-daten.md).

### Bekannte Fallen dieser Umgebung

- **E2E-Setup und Deadlock:** Der Testserver läuft schon, wenn das Setup die
  Mock-Daten neu aufbaut; das Leeren (`TRUNCATE`) konnte mit einer seiner
  Abfragen kollidieren („deadlock detected“), dann lief kein einziger Test.
  `prisma/seed-mock.ts` wiederholt das Leeren jetzt bis zu fünfmal. Tritt
  es trotzdem auf: Lauf wiederholen, nicht im Code der App suchen.

- **Vitest nach einem E2E-Lauf:** Der E2E-Lauf hinterlässt Testpersonen in
  der Mock-Datenbank des Ordners; danach zählen einige Datenbanktests eine
  Person zu viel (`services.db.test.ts`, `map.db.test.ts`). Vor dem
  nächsten Vitest-Lauf `npm run mock:setup`, statt im Code zu suchen.

- **PowerShell:** in Befehlen absolute Pfade des eigenen Worktrees
  verwenden — sonst landen Änderungen im Hauptordner. Das gilt auch für
  .NET-Aufrufe (`[IO.File]::…`): Sie lösen relative Pfade gegen den
  Hauptordner auf, nicht gegen `Set-Location`.
- **PowerShell und Git-Nachrichten:** Commit- und Merge-Nachrichten mit
  typografischen Anführungszeichen („…“) über eine Datei übergeben
  (`git commit -F`, `git merge -F`) — PowerShell liest „“ als
  Anführungszeichen, der Befehl scheitert dann still. Danach prüfen, dass
  der Commit entstanden ist (`git log -1`).
- **Mock-Daten:** `e2e/read/tree-whole.spec.ts` erwartet die Gesamtzahl der
  Personen und Beziehungen fest; ergänzt ein Paket Mock-Personen (nur am
  Ende des Generators, ohne Zufallszahlen), die Zahl dort nachziehen.
- **E2E-Build:** Die Aktualitätsprüfung erkennt gelöschte Dateien nicht —
  nach dem Löschen einer Datei mit `--rebuild` bauen.
- **`npx prisma db push` ohne Mock-Skript** nimmt `DATABASE_URL` (die
  normale Dev-Datenbank), nicht die Mock-Datenbank.
- **`instrumentation.ts`:** Importe von Node-Modulen müssen im Block `if
  (process.env.NEXT_RUNTIME === "nodejs") { … }` stehen. Next übersetzt die
  Datei im Dev-Modus auch für die Edge-Laufzeit; ein früher Ausstieg davor
  nimmt die Importe dort nicht heraus, `npm run dev:mock` und `ansehen`
  antworteten dann auf jeder Seite mit Fehler 500 („Can't resolve 'http'“
  über `web-push`).
- **`MOCK_PORT`** steht je Worktree in der `.env`; ein Wert aus der Shell
  geht vor — ein vergessenes `$env:MOCK_PORT` lenkt `dev:mock` und die E2E
  also auf einen anderen Port. `paket-einrichten` sieht nur Ports aus
  `.env`-Dateien und laufende Server; in älteren Worktrees ohne `MOCK_PORT`
  in der `.env` den Port nachtragen oder `--port` angeben.
- **`paket-einrichten` zweigt von `origin/optimierung` ab**, nicht vom
  lokalen Stand: noch nicht gepushte Commits im neuen Worktree mit `git merge
  optimierung` nachholen.
- **E2E laufen gegen einen Produktions-Build** (`npm run test:e2e` baut nach
  `.next-e2e`, nur bei geänderten Quellen). Ein schon laufender Server auf
  dem Port wird mitbenutzt — nach Codeänderungen einen von Hand gestarteten
  `mock:start` beenden.
- **Entwicklungsserver** (`--dev` bzw. `npm run dev:mock`): wächst auf
  3–4 GB, verwirft übersetzte Seiten, die erste Übersetzung reißt
  Zeitgrenzen — vor dem Lauf und zwischen read und write neu starten,
  währenddessen nichts ändern.
- **Dev-Login im Produktions-Build** nur über die eng begrenzte
  Mock-Freigabe (`lib/dev-login.ts`: `E2E_PRODUCTION_DEV_LOGIN=mock-only`
  plus Datenbank `…_mock`/`…_test` plus Medienordner `…-mock`/`…-test`).
  Nie im Stack setzen.
- **Mock:** Seed und Setup verweigern Datenbanknamen ohne `_mock`/`_test`
  und Medienordner ohne `-mock`/`-test`.
- **Windows:** `prisma generate` scheitert mit EPERM, solange ein
  Entwicklungsserver die Engine geladen hat — vorher stoppen.
- **Playwright:** lesende Tests mit 6 Workern, schreibende mit 2 (mehr ist
  nicht schneller und trifft fremde „E2E …“-Datensätze); `serial`-Dateien
  überspringen nach einem Fehler den Rest der Datei. Weitere Flakes:
  [betrieb-und-tests.md](docs/komponenten/betrieb-und-tests.md#10-bekannte-flakes-und-stolperfallen).
- **Viele Links auf einer Seite:** Next.js lädt jeden sichtbaren `<Link>`
  vorab; unter Last wartet ein Klick dann hinter Dutzenden Anfragen. In
  langen Personenlisten `prefetch={false}` setzen (wie `RecordCards`).
- **Migrationen:** veröffentlichte nie ändern; jede neue mit
  `node docker/schema-diff-check.mjs < migration.sql` prüfen.
- **Ausrollen:** Der Reverse-Proxy muss für `/api/mcp` größere Anfragen
  durchlassen (Bilder als base64, bis `MAX_UPLOAD_BYTES` × 4/3 + 1 MiB),
  sonst 413.
- **Öffentliches Repository:** nichts Persönliches committen (keine
  Hostnamen, keine Namen oder Daten aus echten Stammbäumen). Echte
  GEDCOM-Dateien liegen nur lokal unter `data/import/` (von Git ausgenommen).

## Leitlinien des Eigentümers

- **Die App ist die Wahrheit, Importe sind Quellen.** Zusammenführen heißt
  anreichern: Leeres füllen, der genauere Wert bleibt, Widersprüchliches wird
  Zweitangabe. Keine Verwaltung nach „Bäumen“, keine Frage „welcher Baum
  gewinnt“. Herkunft ist Zusatzinformation.
- **Falsche Zusammenführungen sind der schlimmste Fehler.** Die Klasse
  „sicher“ wird nie gelockert; eine einzelne Brücke zwischen sonst getrennten
  Familien ist nie „sicher“.
- **KI über MCP: vorprüfen und vorschlagen, nicht selbst zusammenführen.**
- Lange Arbeiten in kleine Schritte teilen und nach jedem Schritt berichten.
- Nach `main` nur abgeschlossene, geprüfte Stände.

## Offene Punkte

- **Neu vom 03.12.** (Karte, Seitenbreiten, Personenseite): nur mit
  Mock-Daten und Bildschirmfotos geprüft (390 bis 3440 px), nicht auf
  echten Geräten und nicht mit echtem Bestand. Karte: Küsten wirken bei
  starkem Zoom eckig (vereinfachte Grenzdaten, bewusst nicht verfeinert).
  Personenseite: Spalten nicht immer gleich lang (große Karten werden
  nicht geteilt); die Seitenleiste scrollt in sich, die Zeile
  „Familie“ haftet dabei unten; „sehr viel Inhalt“ nur mit künstlich
  verlängerter Karte geprüft. Auch bei Laptop-Breite ordnen sich Seiten jetzt mehrspaltig an.
- **Push ohne Einrichtung — vom Eigentümer noch nicht bestätigt:**
  unvollständige `VAPID_*` werden mit Log-Warnung ignoriert (statt Push
  aus); Kontakt gegenüber den Push-Diensten ist die öffentliche Adresse,
  nicht eine Admin-E-Mail; jeder Schlüsselwechsel löscht alle
  Geräte-Anmeldungen.
- **Suche nach Bedeutung auf dem Server einschalten** (`SEARCH_EMBEDDINGS=on`,
  rund 450 MB mehr Arbeitsspeicher) und dann die Schwelle
  `SEARCH_MIN_SIMILARITY` am echten Bestand einstellen: Bei kurzen Notizen
  trennt 0,80 passende und unpassende Anfragen nicht sauber.
- **Als App installiert:** auf echtem iPhone/iPad/Android ungeprüft —
  besonders die Anmeldung (E-Mail-Link öffnet sich in Safari, die
  Home-Bildschirm-App hat einen eigenen Anmeldezustand) und Downloads.
  Kein eigener Zurück-Knopf im App-Fenster.
- **Baum, Fokus-Ansicht:** Ein Klick auf einen Menüpunkt in dem Augenblick,
  in dem die Ansicht die Person in der Adresse ergänzt
  (`FamilyTree.tsx`, `replaceState`), wird überholt — man bleibt im Baum.
  `e2e/read/today.spec.ts` wartet deshalb auf die ergänzte Adresse.
- **Lokaler Dev-Postgres:** unter Last (Docker-Build + viele Schreibzugriffe)
  einmal mit WAL-Fehler abgestürzt und selbst erholt (Windows-Bind-Mount).

- **Umleitung alter Kennungen** mit echten Daten prüfen: eine alte Adresse
  aufrufen und im Server-Log `[umleitungen] … nachgetragen` suchen.
- **Änderungsgeschichte, zur Entscheidung:** Paket-Titel aus
  `begin_change_set` werden Bearbeitern unverändert gezeigt (der
  Server-Hinweis verbietet Namen darin, erzwungen wird es nicht);
  GEDCOM-Import protokolliert gelöschte Datensätze nur als Zahl, nicht je
  Person.
- **Bilder:** Abruf per MCP nur über https (keine http-Adressen). Löscht ein
  erneuter GEDCOM-Import ein Ereignis oder einen Beleg, bleibt dessen Bild
  verwaist (nur für Admins sichtbar).
- **GEDCOM:** eine abgelehnte Eltern-Kind-Verbindung wird nicht
  zurückgeschrieben. Nicht ausprobiert: Import des Exports in MyHeritage &
  Co., Foto-Download gegen echte MyHeritage-Server.
- **Sicheres Zusammenführen** (Paket „zusammen“, noch nicht ausgerollt):
  Zusammenführen und „Importe verbinden“ vergleichen jetzt nach
  `lib/import-equality.ts`; „kein Duplikat“ sperrt hart. Verbleibende
  Dubletten: Ereignisse, die sich nur in der Notiz unterscheiden, bleiben
  zwei; inhaltsgleiche Quellen (und ihre Belege) bleiben immer doppelt
  (Entscheidung vom 26.12.2026: Zusammenführen legt keine Quellen zusammen,
  weil Belege fremder Personen mit umzögen) — dafür gibt es die Admin-Aktion
  „Doppelte Einträge zusammenlegen“ mit eigener Vorschau. Nach einer Unterbrechung
  setzt „Importe verbinden“ ohne erneuten Abgleich fort. Namensvarianten
  mit gleicher Vergleichsform („Müller“/„Mueller“) werden wie beim Import
  eine, die zweite Schreibweise entfällt.
- **Importe verbinden** (`/research/connect`) mit echten Datenmengen über
  die Oberfläche noch nicht erprobt.
- **Admin-Aktion „Quellen neu einordnen“** für gespeicherte Daten älterer
  Importe (Art, Anbieter, Belegadressen). Regeln: von Hand Geändertes nicht
  anfassen, Fingerabdrücke der Herkunftsvermerke nachziehen, doppelte Belege
  nur auf ausdrückliches Ankreuzen entfernen.
- **Stammbaum auf dem Telefon:** Vollbild-Knopf vorhanden (Entscheidung des
  Eigentümers); auf echtem iOS-Safari und Android-Chrome nicht geprüft
  (Zurück-Geste, Adressleiste). Die Karten sind beim Standardzoom klein.
- **Karte:** Kreise ab 70 px begrenzt; Kartendaten für „alle“ bei 12 000
  Personen 1,4 MB und gut 1 s auf dem Server.
- **Bezugsperson:** kein MCP-Werkzeug für „ich“.
- **Sicherheit:** Anfragegrenzen für Unangemeldete und HSTS gehören in den
  Reverse-Proxy ([docs/sicherheit.md](docs/sicherheit.md)). Nach dem
  Ausrollen der Content-Security-Policy die echte Anmeldung mit GitHub und
  Google einmal ausprobieren; Not-Schalter `CSP_MODE=report-only` bzw.
  `off` in Portainer ([docs/betrieb/fehlersuche.md](docs/betrieb/fehlersuche.md)).
- **E-Mail-Link:** SMTP-Versand mit echtem Postfach noch nicht erprobt
  (Tests laufen über den Test-Briefkasten); einzurichten nach
  [docs/betrieb/email-anmeldung.md](docs/betrieb/email-anmeldung.md). Idee:
  automatische Einladungs-Mail beim Einladen.
- **Vorschläge beim Import:** mit echten Datenmengen unerprobt (Laufzeit der
  Vorschau, Liste „unklar“ bei Tausenden Einträgen, erneuter Import mit
  verknüpften Personen). Beziehungsfelder (z. B. Heiratsdatum) werden beim
  Verknüpfen nicht ergänzt.
- **Neue Funktionen vom 27.11.** (Startseite, Verwandtschaft, Lebenslauf,
  Lebensweg, Zeitreise, Rekorde, Forschungs-Fortschritt, Zeitgeschichte):
  nur mit Mock-Daten geprüft, Laufzeiten bei echtem Bestand nicht gemessen.
  Mehrfache Verwandtschaft, „nur fremder Stammbaum“ als Beleg und die
  400-Flächen-Grenze der Nachfahren-Ringe nur in Vitest. Lebenslauf:
  Freitexte (Beruf, Orte mit eigener Präposition) können holpern; die Liste
  der Länder mit Artikel ist klein. Zeitgeschichte: Jahreszahlen der
  mitgelieferten Liste nicht gegen eine Quelle geprüft; kein Abgleich mit
  Wohnorten. Forschungs-Fortschritt: nähere Generationen stehen vor
  fehlenden Eltern entfernterer — bei Bedarf Reihenfolge ändern.
- **GEDCOM-Export ab einer Person:** Geschwister kommen nur über einen
  exportierten Elternteil mit (Geschwister der obersten Vorfahren fehlen,
  wenn deren Eltern unbekannt sind). Einspielen des Teil-Exports in
  MyHeritage, Gramps & Co. nicht ausprobiert. Der Hilfe-Link im Dialog
  wechselt die Seite, die Auswahl geht dabei verloren.
- **Zeitgeschichte regional:** Gebiete nach heutigen Grenzen (bewusste
  Vereinfachung); Geltungsbereiche der mitgelieferten Liste und die
  benannten Gruppen (Preußen, Habsburgermonarchie …) sind eine Einschätzung
  und nicht gegen eine Quelle geprüft. Zwischen zwei Stationen kennt die
  App den Aufenthaltsort nicht; mit nur einem Geburtsort gilt dieser für das
  ganze Leben. Zeitstrahl mit blassen Marken („andere Gegend“) nur im
  Dienst-Test geprüft, kein Bildschirmfoto. Anwerbung: ganz Berlin passt.
- **Mock/Tests:** Ein E2E-Schreiblauf hinterlässt für 30 Minuten ein
  bündelbares KI-Änderungspaket; `tests/places-ai.db.test.ts` kann danach
  einmal scheitern — vorher `npm run mock:setup`.
- **Zeitgeschichte über MCP:** nur gegen Mock und SDK-Client getestet, nicht
  mit einem echten Claude-Client. Personennamen in Einträgen werden nicht
  technisch erkannt (nur Werkzeugbeschreibung und Server-Hinweis verbieten
  sie). Die KI löscht nur eigene, unbestätigte Einträge und kann nichts
  bestätigen (Entscheidungen des Eigentümers).
- **Ringe drucken:** nur mit Chromium geprüft (Firefox, Safari, echte
  Drucker und Druckereien nicht); SVG ohne eingebettete Schriften.
- **`/kinship` gegenüber `get_kinship`:** Die Seite rechnet streng nur über
  sichtbare Personen (Entscheidung des Eigentümers); das MCP-Werkzeug
  zeigt weiterhin Wege über nicht sichtbare Personen als Platzhalter.
- **Ringe:** mit echten Datenmengen und auf echten Telefonen nicht geprüft;
  bei 7 Generationen sind die äußersten Flächen auf dem Telefon sehr klein
  (dafür das Vollbild). Kein Zoomen/Verschieben.
- **Wurzeln und Statistik:** mit echten Datenmengen nicht gemessen; die
  Mock-Daten kennen nur ein Land (mehrere Länder, „Sonstige“ nur in Vitest).
  Orte, die nur auf ein Land oder eine historische Landschaft zugeordnet
  sind, erscheinen „nach Region“ als „Land (ohne Region)“.
- **Ladeanzeige `/research`** (`loading.tsx`): Ein Wechsel auf dieselbe
  Seite nur mit anderen Suchparametern bleibt damit hängen; heute ohne
  Folge, weil dort kein Link nur Suchparameter ändert. `/statistics` hat
  deshalb bewusst keine Ladeanzeige.
- **Herkunfts-Übersicht** bei 390 px: Beim seitlichen Kreis überdeckt die
  Zahl an der Linie den Namensanfang.

## Wunschliste

Gesammelte Wünsche des Eigentümers — **erst nach seiner Freigabe bauen**
(AGENTS.md, Abschnitt 4).

- OAuth-Zugang für claude.ai-Connectoren; Anbindung an das Gateway (eigenes
  Repository).
- **Orte: zeitabhängige Staatszugehörigkeit** (Idee, nicht beauftragt):
  Breslau 1900 = Deutsches Reich, heute Polen — Bezeichnung oder Karte je
  nach Jahr mit dem damaligen Staat; bräuchte historische Grenzen bzw. eine
  Zuordnung Ort × Zeitraum → Staat.
- **Orte: eigene Orte in der Automatik:** Eigene Orte (Wüstung, Hof)
  erscheinen bei späteren Texten als Vorschlag, die automatische Zuordnung
  nutzt sie aber nicht (gleichnamige Weiler wären riskant). Bei Bedarf
  entscheiden.
