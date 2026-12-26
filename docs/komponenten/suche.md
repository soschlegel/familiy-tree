# Suche über die Freitexte (`lib/search/`)

**Zweck:** Alle Freitexte des Stammbaums durchsuchbar machen — hybrid aus
Volltext und sinngemäßer Suche, zusammengeführt per Reciprocal Rank Fusion,
nach dem Vorbild der App „Digital Brain“ desselben Eigentümers. Auslöser:
Familienmitglieder ohne Technikwissen vermissten eine Suche; deshalb ein
Feld, gut erreichbar im Menü, freundliche leere Zustände. Anwender-Hilfe:
[docs/anwender/17-suche.md](../anwender/17-suche.md).

Bausteine: Tabelle `SearchChunk` ([datenmodell.md](datenmodell.md#searchchunk)),
Module unter `lib/search/`, Dienst `lib/services/search.ts`, Seite `/suche`,
Abschnitt „Suchindex“ auf `/admin/settings` mit `/api/search-index`,
MCP-Werkzeug `search_notes` ([mcp.md](mcp.md)).

## Was durchsucht wird (`lib/search/documents.ts`)

Je Eintrag ein „Dokument“ aus seinen Freitextfeldern:

| Art (`kind`) | Felder | Einordnung fürs Einbetten |
|---|---|---|
| `PERSON` | `notes`, `deathCause` („Todesursache: …“) | „Notiz zur Person“ |
| `PERSON_NAME` | `notes` | „Notiz zum Namen (Ehename: …)“ |
| `EVENT` | `value`, `cause` („Ursache: …“), `agency` („Stelle: …“), `notes` — an Personen und Beziehungen | Art bzw. Bezeichnung („Beruf“) |
| `RELATIONSHIP` | `notes` | „Notiz zur Partnerschaft“ bzw. „… Eltern-Kind-Beziehung“ |
| `SOURCE` | `notes` (Abschrift/Notiz) | „Abschrift/Notiz der Quelle: <Titel>“ |
| `CITATION` | `detail` („Fundstelle: …“), `text` | „Beleg aus: <Titel der Quelle>“ |

HTML aus älteren Importen wird mit `plainText` (`lib/source-classify.ts`) zu
Text. **Bewusst nicht** aufgenommen: Namen, Daten, Ortsfelder (Personensuche,
Karte, Ortsseiten); Bildunterschriften (eigene Rechte über
`lib/media-scope.ts` — mögliche Erweiterung); Zeitgeschichte (allgemeines
Wissen); Verwaltungstexte nur für Administratoren (Import-Notizen,
`Place.note`, KI-Begründungen, Dubletten-Urteile) und Rohdaten aus Importen.

Fingerabdruck je Eintrag: `md5` in SQL über alle Felder, die Inhalt,
Einordnung oder Träger bestimmen, plus `DOC_VERSION` (erhöhen, wenn sich
Aufbau oder Zerlegung ändert — dann wird alles neu indexiert; „2“, seit
`plainText` auch mehrfach maskiertes HTML auflöst; „3“, seit die Einordnung
von Ereignissen GEDCOM-Kürzel deutsch nennt).

## Zerlegung und Volltext

- `lib/search/chunk.ts` (`splitText`, aus dem Vorbild): Abschnitte ~1200,
  höchstens 1600 Zeichen, an Absätzen/Sätzen, 200 Zeichen Überlappung.
  Notizen sind fast immer ein einziger Abschnitt. Eingebettet wird
  `passage: <Einordnung>\n<Inhalt>`; gespeichert und angezeigt nur der Inhalt.
- `lib/search/text.ts`: `fold` = Vergleichsform (klein; ä/ö/ü → ae/oe/ue,
  ß → ss, übrige Akzente weg). Der Volltext `tsv` entsteht beim Schreiben als
  `to_tsvector('simple', fold(content))`, die Anfrage ebenso gefaltet —
  „Mueller“ findet „Müller“ und umgekehrt, ohne Postgres-Erweiterung.
  Konfiguration `simple` wie im Vorbild: keine Stammformbildung (die bei
  alten Schreibweisen, Namen und Orten eher falsch zusammenlegt); Wortformen
  deckt die Präfixsuche ab 4 Zeichen ab (`PREFIX_MIN`).
- `queryTokens`: Wörter aus Buchstaben/Ziffern, ohne Füllwörter (deutsch und
  englisch, gefaltet), höchstens 24; `toTsQuery` verknüpft mit ODER — tsquery-
  Operatoren lassen sich so nicht einschleusen, der Text geht trotzdem als
  Parameter an Postgres.
- `parseQuery`: zerlegt die Anfrage in **Wortfolgen** (Teile in
  Anführungszeichen, wie bei Google) und übrige Suchwörter (`queryTokens`).
  Als Anführungszeichen zählen `"` und die typografischen „ “ ” » «; jedes
  wechselt nachsichtig zwischen außen und innen (auch ungleiche Paare),
  einfache Anführungszeichen bewusst nicht (Apostroph in Namen). Ein nicht
  geschlossenes Anführungszeichen macht den Rest zur Wortfolge; leere (oder
  nur Satzzeichen) zählen nicht; Doppelte einmal. Wortfolgen behalten
  Füllwörter und kurze Wörter. Ein Durchlauf, keine Rückverfolgung.
  `plain` = Anfrage ohne Anführungszeichen (für die sinngemäße Suche).
- `makeSnippet` (über `findMatches`): Ausschnitt (~280 Zeichen) um die erste
  Fundstelle einer Wortfolge, sonst eines Suchworts; Wortfolgen als **ein**
  `mark` vom ersten bis zum letzten Wort (genaue Wörter, direkt
  hintereinander — Satzzeichen dazwischen zählen wie im Index nicht), die
  übrigen Suchwörter einzeln (über `foldWithMap` auch bei Umlauten an der
  richtigen Stelle). Einzelne Wörter einer Wortfolge außerhalb von ihr werden
  nicht markiert. Aufwand Wörter des Abschnitts × Länge der Wortfolgen.
  Sinngemäße Treffer ohne gemeinsames Wort zeigen den Anfang ohne Markierung.

## Sinngemäße Suche (`lib/search/embedder.ts`, `vector-cache.ts`)

- Modell `Xenova/multilingual-e5-small`, q8, 384 Dimensionen, normalisiert,
  über `@huggingface/transformers` (onnxruntime-node). Ein Modell je Prozess,
  erst beim ersten Bedarf geladen; schlägt das Laden fehl, bleibt es beim
  Volltext und ein neuer Versuch folgt frühestens nach 10 Minuten.
  `SEARCH_EMBEDDINGS=off` lädt es nie. Rechen-Threads begrenzt
  (`SEARCH_EMBED_THREADS`, Standard 1 — siehe
  [Drosseln und Zurückhalten](#drosseln-und-zurückhalten)).
- **Wichtig für den Betrieb:** onnxruntime-node rechnet jeden Modellaufruf
  **synchron im Haupt-Thread** des App-Prozesses (`run` wird nur per
  `setImmediate` verschoben). Solange ein Aufruf rechnet, wartet jede andere
  Anfrage. Deshalb kurze Aufrufe mit Pausen dazwischen.
- **Kein pgvector** (Produktion läuft auf `postgres:17-alpine`): Vektoren
  liegen als `bytea` (384 × float32, little-endian) in `SearchChunk.embedding`.
  Die Kosinus-Ähnlichkeit (= Skalarprodukt) rechnet die App selbst, nur über
  die für den Benutzer sichtbaren Abschnitte.
- `vector-cache.ts`: Kennung → `Float32Array` im Speicher des App-Prozesses
  (30 000 Abschnitte ≈ 46 MB). Ohne Invalidierung korrekt, weil ein Abschnitt
  unveränderlich ist (Textänderung = neue Zeile mit neuer Kennung, Vektor wird
  genau einmal gesetzt). Fehlende Kennungen werden nachgeladen — stapelweise
  als ein zusammenhängendes `bytea` (`string_agg`), weil Prisma tausende
  kleine `bytea`-Felder sehr langsam umwandelt; `refreshVectorCache` räumt nach
  jedem Abgleich gelöschte Kennungen weg und lädt neue vorab.
- Schwelle `SEARCH_MIN_SIMILARITY` (Standard **0,80**, wie im Vorbild
  gemessen; 0 = aus, Komma oder Punkt): Ohne Schwelle liefert die Vektorsuche
  für jede Anfrage die nächsten Nachbarn — auch für völlig unpassende.
  Eigene Stichprobe mit dem echten Modell: „Wer war Schuhmacher?“ gegen
  „Er arbeitete als Schuster …“ 0,79 — knapp darunter; solche Grenzfälle
  findet die Suche nur, wenn auch ein Wort passt. Die Schwelle ist eine
  Abwägung, keine Garantie.

## Suche (`lib/search/search.ts`, `searchNotes`)

`searchNotes(scope, { q, filter?, limit = 30 })` → `{ query, hits, semantic }`.

1. Anfrage: Leerraum zusammengezogen, höchstens 200 Zeichen.
2. **Volltext:** bis zu 50 Kandidaten, `tsv @@ to_tsquery('simple', …)`,
   Rang `ts_rank(tsv, q, 1)` (nach Länge normalisiert). Bewusst nicht
   `ts_rank_cd` wie im Vorbild: Bei häufigen Wörtern mit zehntausenden
   Treffern gemessen 1,8 s statt 0,05 s. Wörter ohne Anführungszeichen sind
   mit **ODER** verknüpft (ein Wort genügt, mehr Wörter = höherer Rang).
   **Mit Wortfolge(n):** Bedingung ist `phraseto_tsquery('simple', Wortfolge)`
   je Wortfolge, mit `&&` verknüpft (jede ist Pflicht; `<->` = direkt
   hintereinander, genaue Wörter ohne Präfix); Rang über
   `Wortfolgen || übrige Wörter` — die übrigen Wörter ordnen nur. Postgres
   zerlegt die Wortfolge mit demselben Zerleger wie den Index (Bindestrich,
   Satzzeichen, Zahlen wie im Text) und kennt in `phraseto_tsquery` keine
   Operatoren; der Text geht als Parameter hinein, nichts wird
   zusammengeklebt. Die Konstanten faltet der Planer, der GIN-Index wird
   benutzt. Der Index braucht dafür Wortpositionen — `to_tsvector` speichert
   sie (kein `strip`), also keine Migration.
3. **Sinngemäß:** Anfrage (`plain`, ohne Anführungszeichen) als `query: …`
   einbetten (wartet höchstens 4 s auf das Modell, sonst nur Volltext),
   Kennungen aller sichtbaren Abschnitte mit Vektor als ein Feld
   (`array_agg`) holen, Skalarprodukt, Schwelle, bis zu 50 Kandidaten.
   **Mit Wortfolge:** nur Kandidaten, die auch in der Volltextliste stehen
   (also die Wortfolgen enthalten) — die Bedeutung bleibt Rangsignal, ein
   Treffer ohne Wortfolge ist ausgeschlossen. Gewählt statt die Vektorsuche
   ganz wegzulassen: eine Zeile, und gemischte Anfragen
   (`"Name" Auswanderung`) ordnen weiter nach Bedeutung; `semantic` bleibt
   aussagekräftig.
4. **Reciprocal Rank Fusion** (`lib/search/rrf.ts`, k = 60): Wer in beiden
   Listen steht, gewinnt; Gleichstand nach Zahl der Listen, bestem Rang, Kennung.
5. **Zweite Rechteprüfung** der Kandidaten am heutigen Stand (siehe unten).
6. Je Eintrag ein Treffer (der beste Abschnitt), höchstens `limit` (≤ 50).
7. Beschreibung aus dem heutigen Stand: Titel (Name mit Lebensdaten
   wie überall über `lifeSpan`, `personLabel` — entsteht bei der Abfrage, steht
   nicht im Index und braucht kein neues `DOC_VERSION`; bei
   Beziehungen beide Namen, bei Quellen der Titel), `kindLabel` („Notiz zur
   Person“, „Beruf“, „Beleg zu „Taufe““ …; GEDCOM-Kürzel als Ereignisname
   übersetzt `eventTitle`: „Heirat“ statt „MARR“), `href` (`/people/<id>` bzw.
   `/sources/<id>`; Beziehungen führen zur ersten Person), `personId`,
   `source` (bei Quellen und Belegen), `snippet`, `match` (`text`, `sinn`,
   `beides`), `similarity`.

`semantic`: `aktiv` (lief mit), `aus` (abgeschaltet/kein Modell/leere
Anfrage), `leer` (Modell da, aber noch kein Abschnitt mit Vektor).

Filter „Art“ (`SEARCH_FILTERS`): `personen` (PERSON + PERSON_NAME),
`ereignisse`, `beziehungen`, `quellen`, `belege`.

## Rechte (`lib/search/visibility.ts`)

Hart und in SQL — ein unsichtbarer Abschnitt wird weder gezählt noch
bewertet noch beschrieben:

- Person, weiterer Name, Ereignis bzw. Beleg an einer Person: die Person ist
  sichtbar (`lib/scope.ts`: gemeinsame Familie; Administratoren alles).
- **Beziehung und alles daran (Notiz, Ereignis, Beleg): BEIDE Personen
  sichtbar.** Strenger als die Personenseite (dort genügt eine Seite, die
  andere erscheint maskiert): Ein Suchtreffer zeigt Text, der die verborgene
  Seite betreffen kann. Vorsichtige Wahl, Entscheidung des Eigentümers offen.
- Quelle: Administrator, Ersteller oder mindestens ein sichtbarer Beleg
  (mit der strengeren Beziehungsregel) — wie `lib/services/sources.ts`.

Zwei Stufen:

1. `visibleChunks` (Vorauswahl in beiden Kandidaten-Abfragen): CTEs `vp`
   (sichtbare Personen, live aus `PersonFamily`), `vr` (Beziehungen mit zwei
   sichtbaren Seiten) und `vc` (Abschnitte, deren Träger
   `ownerPersonId`/`ownerRelationshipId` darin liegt; Quellen live über ihre
   Belege). Die Träger-Spalten setzt der Abgleich beim Indexieren; die Indizes
   `(ownerPersonId, kind, id)` und `(ownerRelationshipId, kind, id)` machen
   die Vorauswahl schnell, ohne die breiten Tabellen zu lesen.
2. `stillVisibleSql` (vor der Anzeige, nur die ≤ 100 Kandidaten): prüft jeden
   Abschnitt am heutigen Stand seines Eintrags (Ereignis → heutige Person
   bzw. Beziehung usw.). Ein im Index noch alter Träger — etwa Sekunden nach
   einem Zusammenführen — kann so nie etwas freigeben, höchstens einen
   Treffer bis zum nächsten Abgleich verbergen.

Familienänderungen wirken sofort (beide Stufen lesen `PersonFamily` live).

## Abgleich (`lib/search/sync.ts`) und Zeitplan (`lib/search/schedule.ts`)

**`syncSearchIndex()`** — ein zentraler Abgleich statt Einzelaufrufen:

1. Je Art die Fingerabdrücke aller Einträge mit Freitext in SQL berechnen
   und mit dem Index vergleichen (`indexedHashes`: Fingerabdruck des ersten
   Abschnitts je Eintrag).
2. Geänderte/neue Einträge in Stapeln zu 200 laden, zerlegen und ihre
   Abschnitte in einer Transaktion ersetzen (Löschen + `INSERT … unnest`, mit
   `tsv` und Trägern; Einträge, die inzwischen gelöscht sind, fallen per
   `EXISTS` heraus). Geleerte Texte verlieren ihre Abschnitte; gelöschte
   Einträge verschwinden schon beim Löschen (Fremdschlüssel mit Cascade).
3. Abschnitte ohne Vektor in Stapeln zu 16 aus der Datenbank holen und je
   einzeln einbetten (`EMBED_BATCH_SIZE`; größere Stapel sind nicht
   schneller, heben aber Speicherspitze und Blockade), nach jedem
   Modellaufruf eine Pause (siehe unten). Ohne Modell bleibt es beim
   Volltext (`embeddingsSkipped`).
4. `refreshVectorCache`.

Zwischen den Stapeln von Schritt 2 und 3 fragt der Lauf `shouldYield`
(höchstens alle 2 s): Läuft inzwischen ein Import, endet er vorzeitig
(`deferred`); gezählt wird nur, was geschrieben wurde. Das Ergebnis trägt
die Dauer gesamt und getrennt für Abgleich (`reconcileMs`) und Einbetten
(`embedMs`).

Schreibstapel laufen unter `pg_advisory_xact_lock` (eine feste Kennung) —
zwei Prozesse (z.B. App und MCP über stdio) schreiben nie zugleich. Ein Lauf
ohne Änderungen kostet nur die Fingerabdruck-Abfragen (30 000 Einträge: ~1 s
auf dem Entwicklungsrechner). Weitere Exporte: `clearSearchIndex` (alles
leeren), `searchIndexCounts` (Abschnitte, davon mit Vektor, Einträge).

**Zeitplan (ohne Worker, im App-Prozess):**

- `requestSearchSync()` — entprellt (1,5 s nach der letzten Anfrage), im
  Hintergrund, wirft nie; Fehler nur ins Log, Speichern scheitert nie an der
  Suche. Aufgerufen von `lib/api.ts` (`guarded`, nach jeder nicht lesenden
  Anfrage — dann sind deren Transaktionen beendet), `mcp/tools.ts`
  (`runWrite`, nach jedem Schreibwerkzeug) und `lib/audit.ts` (`auditData`,
  bei jedem Protokolleintrag — deckt Importe, Zusammenführen, Skripte ab).
- `startSearchIndexer()` — aus `instrumentation.ts` beim Serverstart (nur
  Node-Laufzeit): nach 5 s erster Abgleich des Bestands, danach alle 30 s
  ein billiger Wächter (`watchSignature`: neuester `AuditLog`-Eintrag,
  Zeilenzahlen von Person, Ereignis, Quelle, Beleg, Name, Beziehung und
  letzte Änderungszeiten) — Sicherheitsnetz z.B. für einen Import, der nach
  dem letzten Haken noch schreibt, für Skripte und das Neuaufsetzen der
  Mock-Daten — und spätestens stündlich ein ganzer Abgleich.
- Höchstens ein Lauf zugleich je Prozess; eine Anfrage während eines Laufs
  hängt genau einen Folgelauf an. `indexerStatus()` liefert Fortschritt
  (`abgleich`/`einbetten`, erledigt/gesamt), letzten Lauf, Fehler und
  `waiting`/`waitingSince` (zurückgehalten wegen eines Imports).
- Log je Lauf mit Änderungen: Zahl geänderter/entfernter Einträge,
  Abschnitte, eingebettet, Dauer Abgleich/Einbetten/gesamt — ohne Namen oder
  Inhalte; dazu je eine Zeile beim Zurückhalten und beim Weiterlaufen.
- `SEARCH_INDEX_AUTO=off` schaltet alles Automatische ab (Vitest).

## Drosseln und Zurückhalten

Anlass: Bericht aus der Produktion (kleine NAS) — bei GEDCOM-Importen wurde
alles langsam, bis zu Abstürzen. Entscheidung des Eigentümers: **nur
drosseln** — weiterhin alles einbetten, kein eigener Prozess; der Index darf
später fertig werden, die App soll während und nach einem Import ansprechbar
bleiben, der Volltext weiterhin zügig da sein.

**Zurückhalten während eines Imports (`lib/search/hold.ts`):**

- Im Prozess: `withSearchHold(fn)` zählt laufende Importe (verschachtelt
  erlaubt) und gibt im `finally` frei — auch bei Fehler oder Abbruch. Benutzt
  von `applyGenealogyImport` (`lib/services/import-apply.ts`; damit jede
  Vorschau mit `dryRun` und jedes Übernehmen, auch über MCP oder Skripte, die
  den Dienst benutzen), von der Vorschau-Berechnung `computePlan` (Einlesen,
  Abgleich mit dem Bestand, Probelauf) und von `applyGedcomImport` (bis
  einschließlich Löschen auf Wunsch und Fotos).
- Prozessübergreifend: `markImportInTx(tx)` nimmt in der Import-Transaktion
  eine **geteilte** Transaktions-Sperre (`pg_advisory_xact_lock_shared`,
  Kennung `IMPORT_LOCK_KEY`); Postgres gibt sie bei Commit, Rollback oder
  Verbindungsabbruch selbst frei. `importLockHeld()` sieht in `pg_locks` nach
  (nur die eigene Datenbank — mehrere Mock-Datenbanken teilen sich einen
  Server). Geteilt, damit sich zwei Importe nicht gegenseitig aufhalten.
- `searchHeld()` = eins von beiden. Der Zeitplan startet dann keinen Lauf und
  zeigt `waiting`; ein laufender Lauf hört nach dem aktuellen Stapel auf.
  Nach dem Import geht es von selbst weiter: sofort (Beobachter
  `onSearchHoldReleased`, entprellt), wenn der Import im selben Prozess lief,
  sonst spätestens nach 5 s (Nachsehen in `pg_locks`). Der Wächter stößt
  während des Wartens nichts an.
- Der Volltext ist danach wie bisher zügig da: Der Abgleich (Schritt 1–2)
  läuft ungedrosselt; gedrosselt wird nur das Einbetten.

**Rücksichtsvolles Einbetten (`lib/search/throttle.ts`, `embedder.ts`):**

- Threads: `SEARCH_EMBED_THREADS` (Standard **1**, 1–32): Ohne Angabe nimmt
  onnxruntime alle Kerne — dann konkurrieren Modell, Import, Datenbank und
  Anfragen um jeden Kern. `interOpNumThreads` 1, sequentiell.
- Pause nach jedem Modellaufruf = seine Dauer (mindestens 20 ms, höchstens
  5 s, `embedPauseMs`): Das Einbetten belegt den Haupt-Thread so höchstens
  etwa die Hälfte der Zeit — auf einer langsamen NAS automatisch mit
  längeren Pausen.
- Vorrang (`politePause`): Nach der Pause wird weiter gewartet, solange
  API-Anfragen laufen (`trackRequest` in `lib/api.ts`, `guarded`) oder die
  Ereignisschleife spürbar belegt war (Wecker > 40 ms verspätet — erfasst
  auch Seitenaufbau und MCP) — höchstens 10 s am Stück, damit Dauerabfragen
  wie die Fortschrittsanzeige das Einbetten nicht ganz anhalten.
- Stapel: 16 Abschnitte je Datenbankabfrage, **ein** Abschnitt je
  Modellaufruf (`EMBED_BATCH_SIZE`): Die Zeit je Abschnitt hängt mit einem
  Thread nicht vom Stapel ab, die Blockade des Haupt-Threads schon
  (Tabelle unten).

**Zeitmessung im Log** (ohne Namen oder Inhalte): `[import] Vorschau
berechnet: … Einträge, … ms, RSS … MB`, `[import] Übernommen: … Einträge
verarbeitet, … ms, RSS … MB` (`lib/services/gedcom-import.ts`), dazu die
Zeilen des Zeitplans oben.

**Messung** mit `scripts/bench-import.ts` (nur Mock-Datenbank; erzeugt eine
synthetische GEDCOM-Datei mit erfundenen Namen, Orten und Texten, führt
Vorschau und Übernehmen über dieselben Dienste aus, lässt den Zeitplan wie im
Server laufen und startet nach 20 s einen zweiten, kleineren Import, während
noch eingebettet wird). „Abfrage“ ist eine typische Seitenabfrage (50
Personen mit Namen + Zählung) alle 500 ms im selben Prozess — Ersatz für die
Antwortzeit einer Seite. Aufruf und Ergebnisse siehe unten.

```
npx tsx scripts/bench-import.ts --persons 3000 --minutes 50
# Umgebung: MOCK_DATABASE_URL (…_mock), TRANSFORMERS_CACHE_DIR; danach npm run mock:setup
```

Messwerte vom 03.12.2026, Entwicklungsrechner (12 Kerne, Postgres im Docker),
erster Import 3000 Personen = 36 804 Einträge (5 MB), zweiter 600 Personen;
danach 33 247 Abschnitte. „Vorher“ = Stand vor dem Drosseln (Modell mit allen
Kernen, Stapel 4, 25 ms Pause, kein Zurückhalten), „Nachher“ = 1 Thread,
Stapel 1, Pause = Aufrufdauer, Zurückhalten. Abfrage p95/max und längste
Blockade der Ereignisschleife je Abschnitt:

| Abschnitt | Vorher | Nachher | Ohne Modell (`SEARCH_EMBEDDINGS=off`) |
|---|---|---|---|
| Vorschau 3000 Personen | 2,3 s · RSS 1055 MB · 194/194 ms · 684 ms | 2,3 s · 1040 MB · 31/31 ms · 701 ms | 2,3 s · 615 MB · 7/7 ms · 719 ms |
| Übernehmen | 21,6 s · RSS 1676 MB · 21/175 ms · 606 ms | 20,1 s · 1672 MB · 32/60 ms · 610 ms | 21,1 s · 1234 MB · 26/196 ms · 617 ms |
| Abgleich Volltext danach (27 639 Einträge) | 11 s | 10,7 s (startet 1,5 s nach Importende) | 11 s |
| Zweite Vorschau, während eingebettet wird | 4,9 s · 1091 MB · 580/580 ms · 531 ms; Einbetten läuft weiter | 4,1 s · 999 MB · 2519/2519 ms · 2487 ms; Einbetten wartet | 4,1 s · 620 MB · 2461/2461 ms · 2435 ms |
| Einbetten aller 33 247 Abschnitte | ≈ 5 min (≈ 8 ms je Abschnitt, alle Kerne) | ≈ 25 min (≈ 45 ms je Abschnitt, 1 Kern) | — |
| Während des Einbettens | RSS ≤ 923 MB · 83/141 ms · 73 ms | RSS ≤ 1035 MB · 26/69 ms · 60 ms | — |

Lesart:

- **Speicher:** Den größten Teil der Spitze verursacht der Import selbst:
  Übernehmen von 3000 Personen hebt den Prozess ohne Modell von ~105 MB auf
  ~1,23 GB; das geladene Modell kommt mit ~450–500 MB dazu (Spitze
  ~1,67 GB, vorher wie nachher — das Modell bleibt geladen; `dispose()` gäbe
  nur ~75 MB zurück, gemessen). Drosseln senkt also nicht die Spitze des
  Imports, verhindert aber, dass Einbetten und Abgleich zusätzlich
  mitlaufen.
- **Blockaden von 0,6–2,5 s** gehören zum Import (Vorschau und Übernehmen
  rechnen synchron; die zweite Vorschau gleicht gegen alle vorhandenen
  Personen ab) — sie treten ohne Modell genauso auf.
- **Einbetten:** Auf dem Entwicklungsrechner war es auch vorher erträglich,
  weil zwölf Kerne mitrechneten. Auf einer NAS mit wenigen, langsamen Kernen
  belegte es ohne Begrenzung alle Kerne, und jeder Modellaufruf (4
  Abschnitte) blockierte den Haupt-Thread entsprechend länger, bei 25 ms
  Pause also fast durchgehend. Nachher belegt es einen Kern und höchstens
  etwa die Hälfte der Zeit des Haupt-Threads; der Index ist dafür später
  fertig.

Einzelmessung des Modells (1 bzw. 4 Threads, 32 Abschnitte à ~500 Zeichen):

| Threads · Stapel | je Abschnitt | längster Aufruf (= Blockade) |
|---|---|---|
| 1 · 1 | 34 ms | 39 ms |
| 1 · 4 | 33 ms | 134 ms |
| 1 · 8 | 33 ms | 267 ms |
| 4 · 1 | 15 ms | 20 ms |
| 4 · 4 | 11 ms | 47 ms |

## Dienst, Seite, API

- `lib/services/search.ts`: `searchNotes(scope, …)`, `parseSearchFilter`,
  `searchIndexInfo(scope)` und `startSearchIndexRun(scope, { rebuild })` (nur
  Administratoren, sonst `FORBIDDEN`; `rebuild` leert vorher den Index).
- `/suche` ([seiten-und-api.md](seiten-und-api.md)): GET-Formular `q`,
  `art`; Treffer mit Titel-Link, Art, Ausschnitt mit `<mark>`, „enthält
  deine Wörter“/„ähnliche Bedeutung“/„Wörter und Bedeutung“, bei Belegen
  Link zur Quelle; Hinweis, wenn die sinngemäße Suche nicht lief; leerer
  Zustand mit erfundenen Beispielen und dem Tipp zu Anführungszeichen
  (genaue Wortfolge); ohne Treffer Tipps (bei Anführungszeichen: sie
  weglassen) und Link zur Personensuche (`/people?q=`).
- `/api/search-index` (GET Stand, POST `{ rebuild? }` → 202), Recht
  `setting:manage`; Oberfläche `components/SearchIndexAdmin.tsx` auf
  `/admin/settings` — zeigt während eines Imports „Wartet, solange ein Import
  läuft — danach geht es von selbst weiter.“ (Knöpfe dann gesperrt, Abfrage
  alle 2 s) und beim letzten Lauf „wegen eines Imports unterbrochen“.
- MCP `search_notes` (lesend, gleiche Rechte), siehe [mcp.md](mcp.md).

## Betrieb

- Image: Debian statt Alpine (onnxruntime-node braucht glibc), Modell
  eingebacken unter `/opt/models`, Laufzeit-Pakete neben dem
  Standalone-Bundle — [betrieb-und-tests.md](betrieb-und-tests.md#dockerfile-stufen).
- **Nur eine `sharp`-Version im Prozess:** `package.json` erzwingt über
  `overrides` für alle Pakete die `sharp`-Version der App.
  `@huggingface/transformers` und Next brächten sonst eigene Versionen mit;
  zwei verschiedene libvips im selben Prozess ließen Bild-Uploads mit
  „colourspace: parameter space not set“ scheitern, sobald das Modell
  geladen war. Beim Anheben von `sharp` die Uploads mitprüfen
  (`e2e/write/media.spec.ts`).
- Umgebungsvariablen: `SEARCH_EMBEDDINGS`, `SEARCH_MIN_SIMILARITY`,
  `SEARCH_EMBED_THREADS`, `SEARCH_INDEX_AUTO`, `TRANSFORMERS_CACHE_DIR` (lokal Standard
  `./data/models`, beim ersten Bedarf aus dem Netz geladen),
  `TRANSFORMERS_OFFLINE`.
- Speicher: Modell geladen ≈ +450 MB RSS (Prozess ~520–600 MB); beim Einbetten
  zeitweise etwas mehr (Messung siehe unten). Wer das auf der NAS nicht will:
  `SEARCH_EMBEDDINGS=off` — dann nur Volltext.

**Messwerte** (01.12.2026, Entwicklungsrechner; Postgres im Docker auf einem
Windows-Ordner — die Platte ist deutlich langsamer als auf der NAS; 30 000
synthetische Ereignis-Notizen à Ø 520 Zeichen aus 50 Wörtern, also extrem
viele Treffer je Wort — ein ungünstiger Fall):

| Was | Wert |
|---|---|
| Erster Abgleich (Volltext, 30 000 Einträge) | 36–58 s |
| Abgleich ohne Änderung | 0,7–1,8 s |
| Suche (Volltext + sinngemäß, Admin bzw. Betrachter, warm) | 0,10–0,26 s |
| Alle 30 000 Vektoren in den Speicher laden | 1,2–1,4 s, +80 MB RSS |
| Modell laden | 2,7 s (erstes Mal aus dem Netz ~14 s) |
| Einbetten je Abschnitt (Ø 430 Zeichen, CPU) | ~50 ms → 30 000 Abschnitte ≈ 25 min im Hintergrund |
| Anfrage einbetten | ~35 ms |
| Arbeitsspeicher mit geladenem Modell | ~520–600 MB RSS, beim Einbetten (Stapel 4) Spitze ~660 MB |

Vor den Umbauten (Bedingung je Zeile, `ts_rank_cd` über ganze Zeilen,
Vektoren einzeln laden) dauerte dieselbe Suche 2–10 s.

**Güte der sinngemäßen Suche (Stichprobe mit dem echten Modell, kurze
Notizen):** passende Fragen erreichen 0,80–0,85 („Wer war Bäcker?“ →
„Bäckermeister …“ 0,84; „Wer ist ausgewandert?“ → „Wanderte … nach Amerika
aus“ 0,83), aber auch unpassende liegen bei kurzen Texten um 0,79–0,83
(„Emigration in die USA“ → „Pflegekind seit 2016.“ 0,83;
„Quantencomputer Raumstation“ → 0,79–0,80). Bei kurzen Notizen trennt die
Schwelle 0,80 also nicht sauber; Wörter-Treffer stehen dank RRF meist vorn.
Ob die Schwelle angehoben wird (`SEARCH_MIN_SIMILARITY`), sollte am echten
Bestand entschieden werden.

## Tests

- `tests/search-throttle.test.ts` — rein: Pause nach Dauer des Aufrufs
  (Grenzen), Vorrang für laufende Anfragen und belegte Ereignisschleife mit
  Obergrenze, Anfragezähler, Threads aus der Umgebung, Zurückhalten
  verschachtelt, Freigabe auch bei Fehler, Beobachter nur bei der letzten
  Freigabe.
- `tests/search.test.ts` — rein: `fold`, Suchwörter/tsquery (keine
  Operatoren einschleusbar), Zerlegung in Wortfolgen (alle
  Anführungszeichen, gemischt, mehrere, ein Wort, nicht geschlossen, leer,
  Operatoren, lange Eingabe), Ausschnitt und Hervorhebung (auch Wortfolgen), RRF, Zerlegung,
  Dokumentaufbau, Speicherform der Vektoren, Schwelle, Schalter.
- `tests/search.db.test.ts` — Mock-DB mit Ersatz-Embeddings (Wortsack mit
  Synonymen): Admin findet alles, Betrachter A nur A (nichts von B, nichts
  ohne Familie, keine halb sichtbare Beziehung, keine Quelle nur mit
  unsichtbaren Belegen), Bearbeiter A+B sieht die Beziehung, ohne Familie
  nichts (auch nicht sinngemäß); Umlaute/Präfix/Hervorhebung; Filter;
  sinngemäßer Treffer ohne gemeinsames Wort, Schwelle; ohne Modell nur
  Volltext; Abgleich (geändert, geleert, gelöscht, nichts doppelt, zweiter
  Lauf ohne Arbeit); Wortfolge (nur direkt hintereinander, alle Arten von
  Anführungszeichen, keine sinngemäßen Treffer ohne sie, übrige Wörter als
  Rang, mehrere Pflicht, ein Wort ohne Präfix, Ausschnitt um die Wortfolge,
  Rechte unverändert); Familie entzogen wirkt sofort; Trägerwechsel ohne
  Abgleich bleibt verborgen; Stand nur für Administratoren; Zurückhalten:
  Import-Sperre für andere Verbindungen sichtbar und nach Rollback frei,
  Import-Dienst (auch `dryRun`) setzt beide Zeichen, Abgleich während eines
  Imports endet `deferred` ohne zu schreiben und holt danach nach, Zeitplan
  zeigt `waiting` und läuft danach wieder.
- `tests/mcp.db.test.ts`, `tests/mcp-http.db.test.ts` — `search_notes` in der
  Werkzeugliste.
- `e2e/read/suche.spec.ts` — echtes Modell im Produktions-Build:
  Menüpunkt, leerer Zustand (mit Tipp zu Anführungszeichen), wörtlicher
  Treffer mit Hervorhebung und Link, Wortfolge in Anführungszeichen,
  sinngemäßer Treffer, Filter, keine Treffer, Rechte zweier Rollen.
