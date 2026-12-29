# Betrieb, Werkzeuge und Tests

Diese Beschreibung fasst alles zusammen, was nicht zur App selbst gehört,
aber für Entwicklung, Prüfung und Betrieb nötig ist: Hilfsskripte, das
Container-Image und die Compose-Dateien, die Build-Pipeline, die
Mock-Umgebung, die mitgelieferten Geodaten, die Umgebungsvariablen und den
Aufbau der Unit- und End-to-End-Tests. Bedienung und Schritt-für-Schritt-
Anleitungen stehen in der [README](../../README.md) („Schnellstart lokal“),
unter [docs/entwicklung/](../entwicklung/tests.md) (Tests, Mock-Daten) und
[docs/betrieb/](../betrieb/nas-portainer.md) (Betrieb auf der NAS,
Migrationen im Betrieb, Sicherung), laufende Stolperfallen in
[UEBERGABE.md](../../UEBERGABE.md).

**Code bleibt die Wahrheit:** Weicht diese Beschreibung vom Code ab, gilt der
Code, und die Beschreibung wird berichtigt.

---

## 1. npm-Skripte (`package.json`)

| Skript | Was es aufruft | Zweck |
|---|---|---|
| `dev` | `next dev` | normaler Dev-Server (Port 3000, normale Datenbank aus `.env`) |
| `build` | `prisma generate` und `next build` | Produktionsbuild (Standalone-Ausgabe) |
| `start` | `next start` | gebauten Stand starten (im Image stattdessen `node server.js`) |
| `lint` | `eslint .` | ESLint mit Flat-Config `eslint.config.mjs` |
| `typecheck` | `tsc --noEmit` | TypeScript-Prüfung |
| `test` / `test:watch` | `vitest run` / `vitest` | Unit- und Dienst-Tests in `tests/` |
| `test:e2e` | `scripts/e2e.mjs all` | Playwright mit einem Befehl: Build prüfen/erneuern, Server starten, setup → read → write, Server beenden |
| `test:e2e:setup` / `:read` / `:write` | `scripts/e2e.mjs setup/read/write` | Teilläufe (read und write jeweils mit vorangestelltem Setup) |
| `test:e2e:headed` | `scripts/e2e.mjs all --headed --workers=1` | sichtbarer Browser, ein Test nach dem anderen |
| `test:e2e:ui` | `playwright test --ui` | Playwright-Oberfläche (geht **nicht** über `scripts/e2e.mjs`) |
| `test:e2e:report` | `playwright show-report` | HTML-Bericht des letzten Laufs |
| `db:push` | `prisma db push` | Schema in die Datenbank aus `DATABASE_URL` schieben (normale Dev-Datenbank!) |
| `db:migrate` | `prisma migrate dev` | neue Migration anlegen |
| `db:seed` | `tsx prisma/seed.ts` | Admin und ggf. Demofamilie (siehe unten); auch als `prisma.seed` eingetragen |
| `db:studio` | `prisma studio` | Datenbank-Browser |
| `db:mock` | `scripts/mock.mjs seed` | Mock-Datenbank neu befüllen |
| `mock:setup` | `scripts/mock.mjs setup` | Mock-Datenbank anlegen, Schema anwenden, befüllen |
| `dev:mock` | `scripts/mock.mjs dev` | Dev-Server gegen die Mock-Daten (Port 3100) |
| `mock:build` | `scripts/mock.mjs build` | Produktions-Build der Mock-Umgebung für die E2E-Tests (`.next-e2e`) |
| `mock:start` | `scripts/mock.mjs start` | diesen Build mit `next start` auf dem Mock-Port |
| `mock:env` | `scripts/mock.mjs env` | berechnete Mock-Umgebung anzeigen |
| `mcp:stdio` | `scripts/mock.mjs mcp` | lokaler MCP-Server über stdio gegen die Mock-Daten |
| `mcp:key` | `scripts/mock.mjs mcp-key` | festen Mock-KI-Schlüssel ausgeben |
| `gedcom:check` | `tsx lib/gedcom/cli.ts` | GEDCOM-Datei vorab prüfen ([gedcom.md](../fachlich/gedcom.md#eine-datei-vorab-prüfen)) |

---

## 2. Skripte (`scripts/`)

### `scripts/mock.mjs`

Plattformunabhängiger Starter für alles, was gegen die Mock-Umgebung läuft
(unter Windows funktioniert `VAR=wert befehl` in npm-Skripten nicht). Lädt
die `.env` des Projekts, **nachdem** es `MOCK_MEDIA_DIR` aus der Shell
gelesen hat — diese Variable wirkt also nur aus der Shell. Den Port bestimmt
`scripts/mock-port.mjs`.

- **Ziel bestimmen:** Die Mock-Datenbank-URL kommt aus `MOCK_DATABASE_URL`
  oder wird aus `DATABASE_URL` abgeleitet (Datenbankname plus `_mock`; eine
  vorhandene Endung `_mock`/`_test` wird vorher entfernt). Medienordner:
  `MOCK_MEDIA_DIR`, Standard `data/media-mock`.
- **Sicherungen:** Bricht mit Code 2 ab, wenn der Datenbankname nicht auf
  `_mock`/`_test` oder der Medienordner nicht auf `-mock`/`-test` endet.
- **Umgebung für Kindprozesse:** setzt `DATABASE_URL`, `MEDIA_DIR`,
  `AUTH_URL` (localhost mit Mock-Port), `AUTH_TRUST_HOST`, ein Ersatz-
  `AUTH_SECRET` (wenn keins oder der Platzhalter aus `.env.example` gesetzt
  ist), `ENABLE_DEV_LOGIN=true`, `NEXT_DIST_DIR=.next-mock`, `PORT` und ein
  bei jedem Aufruf neu erzeugtes VAPID-Schlüsselpaar (`VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` — nie die Werte aus der `.env`).
  Mit `MOCK_VAPID=auto` in der Shell bleiben die drei leer: Die App erzeugt
  und speichert ihr Paar dann selbst wie auf dem Server
  ([benachrichtigungen.md](benachrichtigungen.md#einrichtung-vapid)).
- **Befehle:**
  - `setup` — Mock-Datenbank über die Wartungsdatenbank `postgres` anlegen,
    falls sie fehlt; `prisma db push --accept-data-loss` dagegen; dann `seed`.
  - `seed` — `prisma/seed-mock.ts` ausführen.
  - `dev` — `next dev` auf dem Mock-Port; eigener Build-Ordner, läuft
    parallel zum normalen Dev-Server.
  - `build [--if-stale]` — `next build` mit der Mock-Umgebung in den eigenen
    Ordner `.next-e2e` (getrennt von `.next` und `.next-mock`; Dev-Server
    und Build stören sich nicht). Schreibt danach `e2e-build-stamp.json`
    mit dem Zeitpunkt des Build-Beginns. `--if-stale` baut nur, wenn eine
    Build-Eingabe (`app`, `components`, `lib`, `public`, `geo`,
    `middleware.ts`, `prisma/schema.prisma`, `next.config.mjs`, `package-lock.json`,
    Tailwind-/PostCSS-/TS-Konfiguration) jünger ist als dieser Stempel. Der
    Build enthält nichts Ortsabhängiges (Port, Datenbank, Medienordner und
    Anmeldung liest der Server erst beim Start).
  - `start` — `next start` auf dem Mock-Port gegen `.next-e2e`, mit der
    Mock-Umgebung und zusätzlich `E2E_PRODUCTION_DEV_LOGIN=mock-only`
    (eng begrenzte Freigabe des Dev-Logins im Produktionsmodus, siehe
    `lib/dev-login.ts` in [bibliotheken.md](bibliotheken.md)) sowie
    `RATE_LIMIT=off` (viele parallele Testläufer teilen sich wenige
    Testbenutzer; die Grenzen prüft Vitest) und `NOTIFY_AUTO=off` (kein
    Zeitplan der Geburtstags-Erinnerungen). Warnt, wenn
    die Quellen neuer sind als der Build. Die Warnung von Next.js, `next
    start` passe nicht zu `output: "standalone"`, ist hier harmlos: der
    Server läuft; nur das Image nimmt `server.js`.
  - `env` — die berechneten Werte als JSON ausgeben.
  - `mcp` — `mcp/server.ts` über `tsx` (stdio; nichts auf stdout ausgeben).
  - `mcp-key [name]` — gibt den festen Testschlüssel aus `prisma/mock-data.ts`
    aus (Standard `editor-read`), nur den Schlüssel, damit er direkt in
    `FAMILYTREE_MCP_KEY` übernommen werden kann.
- Signale (Strg+C) werden an den Kindprozess weitergereicht.

### `scripts/e2e.mjs`

Starter für Playwright in Teilen — ein Befehl für den ganzen Lauf. Erstes
Argument `all`, `read`, `write` oder `setup`; daraus wird `--project=…` und
die Variable `E2E_AREA`. Eigene Optionen: `--skip-setup` (oder
`E2E_SKIP_SETUP=1`) lässt das Setup-Projekt weg; `--dev` testet gegen den
Mock-Dev-Server statt gegen den Produktions-Build; `--rebuild` baut in jedem
Fall neu, `--no-build` nimmt den vorhandenen Build ungeprüft. Alle übrigen
Argumente gehen unverändert an `playwright test`.

**Server:** Antwortet auf `MOCK_PORT` (Standard 3100) schon ein Server, wird
er mitbenutzt und nicht beendet; das Skript erkennt an den Chunk-Namen, ob
es ein Dev-Server oder ein Build ist, und warnt, wenn das nicht zur Option
passt. Sonst ruft es `scripts/mock.mjs build --if-stale` auf (nicht bei
`--dev`/`--no-build`), startet `scripts/mock.mjs start` bzw. `dev`, wartet
auf `/login` (60 s bzw. 3 min), lässt Playwright laufen und beendet den
Server samt Kindprozessen (Windows `taskkill /T`, sonst Prozessgruppe) —
auch bei Strg+C. Setzt `E2E_SERVER=prod|dev` für die Konfiguration und
meldet am Ende die Gesamtdauer. `--list` startet keinen Server.

Besonderheit bei `all` **mit Filter** (Datei, Muster oder `-g`): Da `write` in
der Playwright-Konfiguration von `read` abhängt und Playwright Abhängigkeiten
immer vollständig ausführt, läuft der Aufruf dann in drei Schritten
nacheinander — Setup ohne Filter, gefilterte lesende Tests, gefilterte
ändernde Tests (beide mit `--pass-with-no-tests`). Bricht ein Schritt ab,
folgen die weiteren nicht. Der HTML-Bericht enthält danach nur den letzten
Schritt. Zur Erkennung eines Filters kennt das Skript, welche
Playwright-Optionen einen Wert verbrauchen.

### `scripts/mock-port.mjs`

Eine gemeinsame Stelle für den Port der Mock-Umgebung: `MOCK_PORT` aus der
Shell, sonst aus der `.env` des Projekts, sonst 3100; ein leerer Wert zählt
als nicht gesetzt, ein ungültiger bricht ab. Die `.env` wird nur gelesen,
nicht in die Umgebung übernommen. Benutzt von `mock.mjs`, `e2e.mjs`,
`hydration-rate.mjs`, `playwright.config.ts` und `e2e/support/api.ts`. Der
Aufrufer übergibt die Projektwurzel, weil Playwright die Datei nach CommonJS
übersetzt und `import.meta` dort nicht geht. Test: `tests/mock-port.test.ts`.

### `scripts/vapid-keys.mjs`

Erzeugt ein VAPID-Schlüsselpaar für die Push-Benachrichtigungen
(`web-push`, [benachrichtigungen.md](benachrichtigungen.md)) und gibt die
drei Zeilen `VAPID_PUBLIC_KEY=…`, `VAPID_PRIVATE_KEY=…`, `VAPID_SUBJECT=…`
für `.env` bzw. Stack aus. Aufruf `node scripts/vapid-keys.mjs
[mailto:…|https://…]` (ohne Argument ein Platzhalter-Kontakt). **Im
Normalbetrieb nicht nötig** — die App erzeugt und speichert ihr Paar selbst;
nur für eine bewusste Übersteuerung per Variablen. Dann einmal erzeugen und
behalten (jeder Wechsel meldet alle Geräte ab); nicht im Image.

### `scripts/bench-import-memory.ts`

Messung „Arbeitsspeicher und Blockaden beim GEDCOM-Import“, nur gegen die
Mock-Datenbank (vorher und danach `npm run mock:setup`), ohne Suchmodell.
Ablauf über dieselben Dienste wie die App: Datei A (`--persons`) Vorschau +
Übernehmen, dieselbe Datei erneut, Datei B (`--second`, andere Kennung,
Vorschläge gegen den Bestand), Volltext-Abgleich. Je Schritt Dauer, Heap,
RSS und längste Blockade (`lib/gedcom-import/probe.ts`); mit
`IMPORT_PROBE_TRACE=1` zusätzlich jeder Schrittbeginn (zeigt, wo ein Lauf
abbricht). `--dump datei.json` schreibt ein kanonisches Abbild aller
Ergebnisse (Pläne, Datensätze, Herkunft, Rohdaten, Protokoll; IDs als
stabile Namen), `--compare a.json b.json` vergleicht zwei Stände — so wird
belegt, dass eine Änderung am Import das Ergebnis nicht ändert. Knappe
Heap-Grenze: `NODE_OPTIONS=--max-old-space-size=512 npx tsx …`. Testdaten
aus `scripts/synthetic-gedcom.ts` (erfunden; Datei B ist für den
Dublettenabgleich ein Extremfall, jede Person hat Hunderte gleiche
Doppelgänger im Bestand).

**Messwerte (04.12.2026, Entwicklungsrechner, Node 26, Mock-Datenbank in
Docker):** je Lauf Zeit, Heap-Spitze, RSS-Spitze, längste Blockade der
Ereignisschleife. „vorher“ = Stand vor der Speichersenkung, „nachher“ =
mit Stücken, Pausen und Freigaben; Ergebnis-Abbild beider Stände identisch
(3 000/1 500 und 10 000/5 000 Personen).

| Lauf | Heap-Grenze | vorher | nachher |
|---|---|---|---|
| A 3 000: Vorschau | Standard | 6,3 s · 361 MB · 544 MB · 1 797 ms | 2,4 s · 385 MB · 535 MB · 77 ms |
| A 3 000: Übernehmen | Standard | 41,7 s · 271 MB · 1 239 MB · 2 257 ms | 22,3 s · 361 MB · 713 MB · 134 ms |
| A 3 000 erneut: Übernehmen | Standard | 17,2 s · 616 MB · 1 009 MB · 1 696 ms | 10,7 s · 324 MB · 634 MB · 102 ms |
| B 1 500 gegen 3 000: Vorschau | Standard | 20,0 s · 381 MB · 868 MB · 13 350 ms | 4,7 s · 346 MB · 616 MB · 229 ms |
| alle Läufe 3 000/1 500 | 512 MB | läuft, RSS bis 1 215 MB, Blockaden bis 9,9 s | läuft, Heap ≤ 282 MB, RSS ≤ 629 MB, Blockaden ≤ 255 ms |
| A 10 000: Vorschau | Standard | 13,2 s · 1 679 MB · 1 989 MB · 3 322 ms | 8,3 s · 565 MB · 816 MB · 315 ms |
| A 10 000: Übernehmen | Standard | 95,0 s · 560 MB · 3 651 MB · 3 789 ms | 71,7 s · 1 148 MB · 1 436 MB · 165 ms |
| B 5 000 gegen 10 000: Vorschau | Standard | 139,7 s · 2 028 MB · 2 841 MB · 109 360 ms | 36,3 s · 1 803 MB · 2 189 MB · 1 744 ms |
| 10 000/5 000 | 1 024 MB | bricht ab („heap out of memory“) in der Vorschau von B | läuft; Abgleich für B ausgelassen (Meldung), RSS ≤ 978 MB, Blockaden ≤ 612 ms |
| 10 000/5 000 | 512 MB | bricht ab („heap out of memory“) schon in der ersten Vorschau | läuft; Abgleich für B ausgelassen (Meldung), RSS ≤ 924 MB, Blockaden ≤ 663 ms |

Heap-Spitzen mit Standardgrenze (hier gut 4 GB) sind wenig aussagekräftig —
V8 räumt dann spät auf; maßgeblich ist, ob der Lauf mit knapper Grenze
durchkommt. Die RSS-Spitzen vorher kamen vor allem aus den riesigen
Sammel-Einfügungen (Datenbank-Engine). Verbleibende längere Blockaden:
Abgleich mit sehr großen Bäumen (alle Herkunftsangaben des Baums in einer
Abfrage, etwa 0,3–0,4 s bei 10 000 Personen) und das Sortieren von über
einer Million Kandidatenpaaren im Extremfall B.

**Betrieb:** Das Image setzt keine Heap-Grenze; Node bemisst sie selbst
nach dem Arbeitsspeicher (bei 2–4 GB etwa 0,5–1 GB). Mit den Stücken und
Pausen kommen auch 10 000 Personen mit 512 MB durch; reicht der Heap für
die Vorschläge nicht, lässt die Vorschau den Abgleich mit Meldung aus
(`pairBudget` in `lib/services/import-suggestions.ts`), statt den Prozess
zu beenden. Wer auf einem Server mit viel Speicher die Vorschläge auch für
riesige Dateien will, kann im Stack `NODE_OPTIONS=--max-old-space-size=…`
setzen — nötig ist es nicht. Jede Vorschau und jedes Übernehmen schreibt
eine Zeile `[import] Schritte …` ins Log (Dauer je Schritt, Heap, RSS,
längste Blockade).

### `scripts/backup.sh`

Löst die Datenbanksicherung im laufenden Produktivstack aus, indem es den
vorhandenen Container des Dienstes `backup-db` (gefunden über die
Compose-Labels von Projekt und Dienst) erneut startet und auf dessen
Exit-Code wartet. Stackname als erstes Argument, sonst `STACK_NAME`, sonst
`familytree`. Braucht weder Repo-Kopie noch `docker compose` auf dem Host. Die
Bilder sichert es nicht — sie sind gewöhnliche Dateien und gehören in die
Sicherung des Hosts. Wird von keinem npm-Skript aufgerufen und ist per
`.dockerignore` nicht im Image.

### `scripts/icons.mjs`

Erzeugt die Symbole der installierbaren App aus `app/icon.svg` mit `sharp`:
`public/icons/icon-192.png`, `icon-512.png`, `maskable-192.png`,
`maskable-512.png` und `app/apple-icon.png` (Einzelheiten:
[pwa.md](pwa.md#symbole-scriptsiconsmjs)). Aufruf `node scripts/icons.mjs`,
nur nach einer Änderung des Symbols; die PNGs sind eingecheckt. Läuft weder
im Build noch zur Laufzeit.

### `scripts/build-geodata.mjs`

Erzeugt die beiden mitgelieferten Geodaten-Dateien (siehe Abschnitt 6) aus
vorher von Hand heruntergeladenen Rohdaten: GeoNames-Exporte (Orte ab 1000
Einwohnern, Länderdateien für Deutschland/Österreich/Schweiz, Regionen erster
Ebene, Länderinfos, Alternativnamen europäischer Länder) und Natural-Earth-
Ländergrenzen. Aufruf mit zwei Ordnern (GeoNames, Natural Earth). Läuft weder
zur Laufzeit noch im Build und wird von keinem npm-Skript aufgerufen.

- **Auswahl:** Deutschland, Österreich, Schweiz mit allen bewohnten Orten
  (auch historische Ortsteile), übriges Europa ab 1000 Einwohnern, übrige
  Welt mit einer Einwohner-Mindestgrenze (Verwaltungssitze immer), dazu
  Regionen erster Ebene, alle Länder und eine kleine Liste historischer
  Landschaften mit ungefährer Mitte. Weitere Namen nur in lateinischer
  Schrift; Kürzel aus Großbuchstaben fallen weg (außer bei Ländern).
- **Normalisierung** muss mit `normalizeForLookup` in
  `lib/places/normalize.ts` übereinstimmen (im Skript doppelt geführt — bei
  Änderungen beide anpassen).
- **Ländergrenzen** werden vorab wie `lib/map/projection.ts` projiziert und
  vereinfacht; die Projektion steht in der Ausgabedatei mit drin.

---

## 3. Container und Auslieferung

### `Dockerfile` (Stufen)

Ein einziges Image mit App, Migrationen und Admin-Abgleich. Alle Stufen
laufen auf **Node 22 unter Debian** (`node:22-bookworm-slim`): Die sinngemäße
Suche ([suche.md](suche.md)) rechnet mit `onnxruntime-node`, dessen
Bibliotheken glibc brauchen — unter Alpine scheitert das Laden auch mit
`gcompat` (geprüft: fehlendes `ld-linux-x86-64.so.2` bzw. Symbol `fcntl64`).
Bis zur Suche lief das Image unter Alpine; Prisma erzeugt seine Engines jetzt
für `debian-openssl-3.0.x`.

1. **`deps`** — `openssl` (Prisma erkennt daran die OpenSSL-Version),
   `npm ci` mit `package.json`, Lockfile und `prisma/` (für den postinstall
   der Prisma-Engines).
2. **`model`** — lädt mit `docker/fetch-model.mjs` das Embedding-Modell der
   Suche (`Xenova/multilingual-e5-small`, q8) nach `/opt/models` und rechnet
   zur Probe ein Embedding (bricht bei falscher Dimension ab). Eigene Stufe,
   bleibt im Cache, solange die Abhängigkeiten gleich sind. Braucht beim
   Build Netz (Hugging Face), zur Laufzeit nie.
3. **`builder`** — kopiert alles, setzt einen Platzhalter-`DATABASE_URL` (nur
   für `prisma generate`), nimmt die Build-Argumente `BUILD_DATE` und
   `BUILD_SHA` als `NEXT_PUBLIC_BUILD_DATE`/`NEXT_PUBLIC_BUILD_SHA` an (für
   die Fußzeile, `lib/build-info.ts`; erst hier deklariert, damit frühere
   Stufen im Cache bleiben) und führt `prisma generate` und `npm run build`
   aus.
4. **`search-runtime`** — stellt `@huggingface/transformers` mit
   `onnxruntime-node`, `sharp` und allen transitiven Abhängigkeiten in den
   Lockfile-Versionen nach `/opt/search/node_modules` zusammen
   (`docker/prisma-cli-closure.mjs … @huggingface/transformers`, nur
   vorhandene Ordner). Next bündelt diese Pakete nicht
   (`serverExternalPackages`), das Standalone-Bundle bekommt sie so
   vollständig. Verschlankt: von `onnxruntime-node` nur die CPU-Bibliothek
   der eigenen Architektur (keine anderen Betriebssysteme, kein
   CUDA/TensorRT; prüft, dass die Bibliothek da ist), `onnxruntime-web` und
   die Browser-Builds von transformers entfallen (der Node-Build enthält, was
   er braucht).
5. **`prisma-cli`** — stellt nur das Paket `prisma` mit seinen transitiven
   Abhängigkeiten in genau den Lockfile-Versionen nach `/opt/prisma-cli`
   zusammen (Liste von `docker/prisma-cli-closure.mjs`), prüft, dass die
   Schema-Engine für `debian-openssl-3.0.x` da ist, und entfernt, was
   `migrate deploy`, `migrate resolve` und `db execute` nicht brauchen
   (Query-Engines, Vorlage für `generate`, WebAssembly-Engines, Typdateien).
6. **`runner`** — installiert `openssl`, `ca-certificates` und `wget` (für
   den Healthcheck im Stack; unter Alpine Teil von BusyBox). Laufzeit als
   Benutzer `nextjs` mit derselben Identität wie zuvor unter Alpine: uid
   1001, Hauptgruppe 65533 (`media-init` im Stack prüft genau 1001:65533),
   dazu Gruppe `nodejs` (gid 1001) für die Programmdateien. `NODE_ENV=
   production`, Telemetrie und Prisma-Update-Hinweise aus,
   `TRANSFORMERS_CACHE_DIR=/opt/models`, `TRANSFORMERS_OFFLINE=1`,
   `HF_HUB_OFFLINE=1`. Legt `/data/media` an (bewusst **kein** `VOLUME`,
   damit kein anonymes Volume entsteht) und setzt `MEDIA_DIR` darauf.
   Kopiert `public/`, das Standalone-Bundle, statische Dateien, die
   Laufzeit-Pakete der Suche (über das Bundle), das Modell, Schema und
   Migrationen, das Prisma-CLI, `docker/seed-admin.mjs`, das Startskript und
   den Prisma-Wrapper (Zeilenenden werden auf LF korrigiert). Port 3000,
   Einstieg `docker/entrypoint.sh`, Befehl `node server.js`.

`.dockerignore` hält u.a. `node_modules`, Build-Ordner, `data/`, `.env*`
(außer dem Beispiel), Markdown außer der README, `CHANGELOG.md` (die
Neuigkeiten werden beim Build eingebaut, siehe `next.config.mjs`) und der
Anwender-Hilfe (`docs/anwender/*.md`, wird zur Laufzeit gelesen), `tests/`, `e2e/`, die
Test-Konfigurationen (`vitest.config.ts`, `playwright.config.ts`),
Testergebnisse, Compose-Dateien, `scripts/backup.sh`, `stack.env*` und
`.mcp.json` aus dem Build-Kontext. Nichts davon braucht Build oder
Laufzeit (kein App-Code importiert aus `tests/`).

### `docker/entrypoint.sh`

Startskript des App-Containers:

1. auf die Datenbank warten (über `prisma db execute`, höchstens
   `DB_WAIT_SECONDS`, Standard 60 s),
2. `prisma migrate deploy` — Ausgabe live ins Log; bekannte Fehlerbilder
   werden erklärt: Tabellen ohne Migrationshistorie (P3005, Baselining
   nötig — Anleitung in `docs/dev-history.md`) und als fehlgeschlagen vermerkte Migration (P3009/P3018),
3. `INITIAL_ADMIN_EMAIL` per `docker/seed-admin.mjs` als Administrator
   sicherstellen,
4. per `exec` den eigentlichen Befehl starten (Signale kommen direkt bei Node
   an).

Schlägt 1–3 fehl, beendet sich der Container mit Code 1 — die App startet
nie auf halb migriertem Schema. `RUN_MIGRATIONS=false` überspringt 1–3 (nur
zur Fehlersuche).

### `docker/prisma.sh`

Wird im Image als `/usr/local/bin/prisma` installiert (für das Startskript
und Handgriffe im Container). Setzt `PRISMA_QUERY_ENGINE_LIBRARY` auf die
Query-Engine aus dem Standalone-Bundle (`libquery_engine-debian-openssl-3.0.x.so.node`;
das CLI hat keine eigene), arbeitet
aus `/opt/prisma-cli` (damit die `package.json` der App nicht gelesen wird)
und hängt bei `migrate …`/`db …` das Schema des Images an, falls kein
`--schema` angegeben ist.

### `docker/prisma-cli-closure.mjs`

Nur für den Image-Build: liest `package-lock.json`, löst die Abhängigkeiten
eines Pakets (Standard `prisma`, sonst das zweite Argument, z.B.
`@huggingface/transformers` für die Stufe `search-runtime`) inklusive
optionaler nach der Node-Auflösung im Lockfile auf und gibt die benötigten
Ordner der obersten Ebene aus. Fehlt eine Pflicht-Abhängigkeit im Lockfile,
bricht es ab. Optionale Pakete anderer Plattformen stehen in der Liste, fehlen
aber auf der Platte — die Stufe `search-runtime` kopiert nur vorhandene.

### `docker/fetch-model.mjs`

Nur für den Image-Build (Stufe `model`): lädt `Xenova/multilingual-e5-small`
(q8) über `@huggingface/transformers` nach `TRANSFORMERS_CACHE_DIR` und
rechnet zur Probe ein Embedding; Exit 1 ohne Ordner oder bei einer anderen
Dimension als 384.

### `docker/seed-admin.mjs`

Läuft beim Containerstart (reines JavaScript, kein `tsx` im Image). Legt den
Benutzer aus `INITIAL_ADMIN_EMAIL` (kleingeschrieben) als Administrator mit
Status „eingeladen“ an bzw. hebt einen vorhandenen auf Administrator.
Idempotent; ohne Variable tut es nichts.

### `docker/schema-diff-check.mjs`

Entwicklungswerkzeug (nicht im Image): liest ein Migrations-SQL von stdin,
entfernt Kommentare (auch bei CRLF), teilt in Anweisungen und meldet alle, die
nicht rein ergänzend sind. Als ergänzend gelten neue Tabellen/Typen/
Sequenzen/Erweiterungen/Schemata/Indizes, neue Enum-Werte sowie `ALTER
TABLE` nur mit `ADD …`, `SET DEFAULT` oder `DROP NOT NULL`. Exit 0 =
ergänzend (oder leer), Exit 3 = beanstandete Anweisungen auf stdout. Nach
AGENTS.md Pflichtprüfung vor jedem Release.

### `docker-compose.yml` (Produktivstack)

Für Portainer als Git-Stack; bindet keine Dateien aus dem Repository ein. Alle
dauerhaften Daten liegen als Bind-Mounts unter `DATA_ROOT`. Dienste:

- **`db`** — Postgres 17 (Alpine) mit fester Locale `C.UTF-8`, kein Port nach
  außen, Healthcheck mit `pg_isready`.
- **`media-init`** — Einmal-Job als root: legt `DATA_ROOT/media` an,
  übereignet alles, was nicht uid 1001 gehört, und macht einen Schreibtest
  mit genau der Identität der App; scheitert er (z.B. ACLs), startet die App
  nicht.
- **`backup-db`** — Einmal-Job nach gesunder Datenbank: `pg_dump` (mit
  `--clean --if-exists`) gepackt nach `DATA_ROOT/backups`, löscht Dumps älter
  als `BACKUP_KEEP_DAYS`. Läuft bei jedem Stack-Start **vor** der App, also
  vor jeder Migration.
- **`app`** — das Image aus der Registry (`IMAGE_REPO`/`IMAGE_TAG`), startet
  erst nach gesunder Datenbank, erfolgreichem `media-init` und `backup-db`.
  Port nur an `APP_BIND` (Standard localhost) und `APP_PORT`. Healthcheck auf
  `/api/health` mit großzügiger Startphase (Migrationen). Dev-Login fest aus.
  `CSP_MODE` wird durchgereicht (Standard `enforce`; Not-Schalter der
  Content-Security-Policy, wirkt ohne neues Image), ebenso die Werte der
  Push-Benachrichtigungen (`PUSH_NOTIFICATIONS`, `VAPID_*`,
  `NOTIFY_TIMEZONE`, `NOTIFY_HOUR`, `PUSH_ALLOWED_HOSTS`; leer = Standard:
  Push an mit selbst erzeugtem Schlüsselpaar).
- **`proxy`** (optional, Profil `caddy`) — eigener Reverse-Proxy mit inline
  erzeugter Caddy-Konfiguration (`CADDY_*`), Standard „tls internal“.

Logs aller Dienste sind auf rotierende JSON-Dateien begrenzt.

### `docker-compose.dev.yml`

Nur Postgres 17 für die lokale Entwicklung, Port 5432 auf dem Rechner, Daten
unter `data/dev-postgres`. Die App läuft daneben mit `npm run dev` bzw.
`npm run dev:mock`. Benutzer, Passwort und Datenbankname sind feste
Entwicklungswerte und passen zum Standard in `scripts/mock.mjs` und
`vitest.config.ts`.

### `docker-compose.build.yml`

Ergänzung zur Produktivdatei: baut das App-Image lokal (Ziel `runner`) statt
es zu laden — zum Ausprobieren des Produktivstacks auf dem eigenen Rechner
(mit eigener Env-Datei und eigenem Projektnamen). Nicht für Portainer.

### `.github/workflows/images.yml`

Workflow „Images“, ausgelöst durch Push auf `main`, Tags `v*` oder von Hand.
Läufe auf demselben Ref brechen ältere ab.

1. **`checks`** — `npm ci`, `prisma generate`, Typecheck, Lint,
   Migrationsprüfung, `npm run mock:setup`, Vitest samt Datenbanktests. Die Datenbank ist ein
   Dienst des Jobs (`postgres:17-alpine` wie im Stack), leer bei jedem Lauf
   und danach weg; ihre Zugangsdaten sind die festen Entwicklungswerte aus
   `docker-compose.dev.yml`. `TEST_FORBID_SKIP=1` lässt den Lauf scheitern,
   sobald ein Test übersprungen wird; `TEST_SKIP_TIMING=1` nimmt die
   Zeitgrenzen aus (beides Abschnitt 8). Playwright läuft hier **nicht**.
   **Migrationsprüfung:** Die Mock-Datenbank entsteht per `db push`, sagt also
   nichts über die Migrationen. Deshalb wendet ein eigener Schritt sie vorher
   mit `prisma migrate deploy` auf die leere Datenbank
   `familytree_migrationen` an und vergleicht diese per `prisma migrate diff
   --exit-code` mit `schema.prisma`; Fehler wie Abweichung brechen den Job ab.
   Verglichen wird die echte Datenbank, nicht der Migrationsordner — das
   braucht keine Schattendatenbank. Grenzen: Die Datenbank ist leer
   (Migrationen, die erst an vorhandenen Daten scheitern, fallen nicht auf),
   und ob eine Migration rein ergänzend ist, prüft weiter nur
   `docker/schema-diff-check.mjs` von Hand.
2. **`images`** — baut das Ziel `runner` für linux/amd64 mit Build-Datum
   (deutsche Zeit) und Kurz-Commit als Build-Argumente und legt es in der
   GitHub Container Registry ab. Tags: `latest` (Standardbranch),
   `sha-<kurz>`, bei Versions-Tags `<version>` und `<major>.<minor>`.
3. **`promote`** — nur auf `main`: setzt den Branch `deploy` auf genau diesen
   Commit (Force-Push). Portainer beobachtet `deploy` und sieht neue
   Compose-Dateien so erst, wenn das passende Image fertig ist.

Die Jobs hängen aneinander (`needs`): Scheitert `checks`, entsteht kein Image
und `deploy` bleibt stehen — die laufende App ist nicht betroffen
([fehlersuche.md](../betrieb/fehlersuche.md#der-workflow-images-ist-rot)).

Rechte werden je Job minimal vergeben. Auf dem Arbeitsbranch läuft der
Workflow nicht — die Prüfungen dort sind Handarbeit (AGENTS.md, Abschnitt 3).

### `next.config.mjs`

- `distDir` aus `NEXT_DIST_DIR` (Mock-Dev-Server: `.next-mock`, E2E-Build:
  `.next-e2e`), sonst `.next`. `tsconfig.json` nennt die `types`-Ordner
  aller drei, sonst trüge `next build` sie selbst nach.
- `output: "standalone"` für ein kleines Image.
- `env.APP_BUILD_ID`: beim Bauen fest eingesetzte Kennung (Umgebungsvariable
  `APP_BUILD_ID` oder eine Zufallskennung) — Rückfall für die Version des
  Service Workers, wenn das Image keine Build-Angabe hat ([pwa.md](pwa.md)).
- `poweredByHeader: false` und `headers()` für jede Antwort:
  `X-Frame-Options: DENY` (nicht in fremde Seiten einbetten),
  `Referrer-Policy: same-origin` (externe Links bekommen keine Adresse der
  App samt Kennungen), `X-Content-Type-Options: nosniff`. Für `/api/…`
  zusätzlich die feste Content-Security-Policy `API_POLICY` (gleich der in
  `lib/csp.ts`; enthält `sandbox`, weil diese Kopfzeile die gleichnamige
  der Bildroute ersetzt). Die Richtlinie der Seiten setzt `middleware.ts`
  (Abschnitt „middleware.ts“ unten). `headers()` wird beim Build
  ausgewertet — Laufzeit-Schalter gehören deshalb in die Middleware. Tests:
  `tests/request-guard.test.ts`, `tests/csp.test.ts`.
- `serverExternalPackages`: `sharp` sowie `@huggingface/transformers` und
  `onnxruntime-node` (Modell der Suche, native Bibliothek) werden nicht
  gebündelt; im Image legt die Stufe `search-runtime` sie vollständig neben
  das Standalone-Bundle.
- `outputFileTracingIncludes`: `geo/gazetteer.tsv.gz` für alle API-Routen
  (`/api/**` — Admin-Seite, Vorschlag am Ortsfeld, automatische Zuordnung
  nach dem Speichern und nach Importen, MCP), `/admin/places` und die
  Ortsseiten `/places/**`, damit die
  Datei im Standalone-Bundle landet (dort einmal unter `geo/`).
- Ebenso `docs/anwender/*.md` für `/hilfe`, `/hilfe/**` und `/api/help/**`
  (Anwender-Hilfe, `lib/help/content.ts`).
- `webpack`: Regel `resourceQuery: /raw/` → `asset/source` — `import … from
  "…?raw"` liefert den Dateiinhalt als Text. Damit ist `CHANGELOG.md`
  (`lib/release-notes-data.ts`) zur Build-Zeit in den Server-Code eingebaut
  und braucht keinen Eintrag in `outputFileTracingIncludes`; im Dev-Server
  wirkt eine Änderung sofort. Gilt nur für Webpack (Turbopack ist nicht im
  Einsatz).

### `instrumentation.ts`

Läuft einmal beim Start des Next-Servers, nur in der Node-Laufzeit (nicht
beim Build, nicht in der Edge-Laufzeit): startet den Suchindex im
Hintergrund (`startSearchIndexer`, [suche.md](suche.md#abgleich-libsearchsyncts-und-zeitplan-libsearchschedulets))
und den Zeitplan der Geburtstags-Erinnerungen per Push
(`startNotificationScheduler`, außer mit `PUSH_NOTIFICATIONS=off` oder
`NOTIFY_AUTO=off`, [benachrichtigungen.md](benachrichtigungen.md)); dazu
stündlich liegen gebliebene hochgeladene Sicherungen löschen
(`startUploadSweeper`, [dienste.md](dienste.md#libservicesexchange-uploadts)).
Blockiert den Start nicht. Die Importe stehen in einem Block, der nur in der
Node-Laufzeit gilt: Der Entwicklungsserver übersetzt die Datei auch für die
Edge-Laufzeit und lässt nur so die Node-Module dort weg (sonst Fehler 500
auf jeder Seite).

### `middleware.ts`

Content-Security-Policy der Seiten (Regeln in `lib/csp.ts`, Begründung je
Direktive in [docs/sicherheit.md](../sicherheit.md#content-security-policy)).
Je Anfrage eine neue Nonce; die Richtlinie geht auf die Antwort (für den
Browser) und auf die Anfrage (Next.js liest daraus die Nonce und setzt sie
an seine Skripte). Läuft in der Node.js-Laufzeit, damit `CSP_MODE` zur
Laufzeit gilt. Der `matcher` lässt `/api` (eigene Richtlinie; große Uploads
nicht durch die Körpergrenze der Middleware), `_next/static`,
`_next/image`, die Icons, `geo/` und Vorabladen über `next/link` aus. Eine
vom Client mitgeschickte CSP-Kopfzeile wird verworfen. Alle Seiten sind
ohnehin dynamisch (Wurzel-Layout liest die Sitzung); die Nonce kostet
deshalb kein statisches Rendern. Tests: `tests/csp.test.ts`,
`e2e/read/csp.spec.ts`.

---

## 4. Mock-Umgebung

Eigene Datenbank (Name endet auf `_mock`/`_test`) und eigener Medienordner
(endet auf `-mock`/`-test`) auf demselben Postgres; die normale Datenbank und
`data/media` bleiben unberührt. Für parallele Worktrees: je Worktree eigene
`MOCK_DATABASE_URL` und eigener `MOCK_PORT` in der `.env` — beides trägt
`paket-einrichten` ein ([paket-skills.md](paket-skills.md)).

### `prisma/mock-data.ts`

Reiner, deterministischer Generator ohne Datenbank und Netz (fester
Startwert, feste „Gegenwart“): gleiche Eingabe, gleiche Daten bis zu den IDs
(`mock-p-…`, `mock-r-…`, `mock-family-…` usw.). Liefert Familien, Personen
über sechs Generationen in vier miteinander verheirateten Familien,
Beziehungen, Lebensereignisse, weitere Namen, Quellen und Belege,
Platzhalterbild-Beschreibungen, Benutzer mit Rollen und Familienrechten, feste
KI-Testschlüssel (`MOCK_API_TOKEN_KEYS`, gültig nur in der Mock-Datenbank) und
`landmarks` — die IDs der gezielt eingebauten Sonderfälle (Scheidung mit
Wiederheirat, Halb-, Stief-, Adoptiv- und Pflegeverhältnisse, Datenlücken,
ungenaue Daten, mögliche Dubletten, Personen ohne Familie, eigene Person des
Bearbeiters usw.). Unit-Tests (über `tests/helpers.ts`) und E2E-Tests (über
`e2e/support/mock.ts`) lesen IDs und Namen von hier, statt sie
abzuschreiben. Inhalt im Einzelnen:
[docs/entwicklung/mock-daten.md](../entwicklung/mock-daten.md).

### `prisma/seed-mock.ts`

Schreibt das Ergebnis des Generators in die Mock-Datenbank. Verweigert (Code
2) jede Datenbank und jeden Medienordner ohne Mock-/Test-Endung. Ablauf:
alle App-Tabellen per `TRUNCATE … CASCADE` leeren (auch Importläufe,
Herkunft, Rohdaten, Sitzungen, Orte; kollidiert das mit einer Abfrage eines
schon laufenden Servers — „deadlock detected“, etwa beim Start des
E2E-Laufs —, wird es bis zu fünfmal wiederholt), dann Familien, Benutzer, KI-Schlüssel
(nur als Hash), Familienrechte, Personen, Familienzugehörigkeit,
Beziehungen, eigene Personen der Benutzer, Ereignisse, weitere Namen anlegen
(alle Benutzer mit dem neuesten Release aus `CHANGELOG.md` als gesehen,
damit „Was ist neu?“ keinem Test im Weg steht);
Ortstexte automatisch über das mitgelieferte Ortsverzeichnis zuordnen;
Medienordner leeren, Platzhalterbilder (SVG → PNG mit `sharp`) über die
normale Bildverarbeitung speichern und an Personen bzw. Beziehungen hängen;
zuletzt Quellen (Scan nur, wenn das Bild angelegt wurde) und Belege. Gibt eine
Zusammenfassung samt Benutzertabelle aus.

### `prisma/seed.ts`

Seed für die **normale** Datenbank (`npm run db:seed`): legt
`INITIAL_ADMIN_EMAIL` als Administrator an bzw. hebt ihn an. Nur mit
`SEED_DEMO=true` und leerer Personentabelle zusätzlich eine kleine
Demofamilie über drei Generationen (sieben Personen, zwei Ehen,
Eltern-Kind-Beziehungen), ohne Familienzuordnung. Ohne Variable bzw. mit
vorhandenen Personen wird nur gemeldet, was übersprungen wurde.

---

## 5. Konfiguration der Testläufer

### `vitest.config.ts`

Lädt die `.env` und leitet daraus die Mock-Datenbank-URL ab (gleiche Regel
wie `scripts/mock.mjs`, `MOCK_DATABASE_URL` hat Vorrang). Setzt für alle Tests
`DATABASE_URL` auf diese Mock-Datenbank, `MEDIA_DIR` auf `data/media-test` und
`NODE_ENV=test` — nie die normale Datenbank — und `PLACE_AUTO_ASSIGN=off`
(die Zuordnung neuer Ortstexte im Hintergrund liefe sonst nach Testende
gegen schon aufgeräumte Daten weiter; `tests/places-ai.db.test.ts` schaltet
sie für sich ein), `SEARCH_INDEX_AUTO=off` und `SEARCH_EMBEDDINGS=off` (kein
Abgleich des Suchindex im Hintergrund, kein echtes Modell — die Such-Tests
rufen den Abgleich selbst auf und setzen Ersatz-Embeddings). JSX wie bei Next ohne
eigenen React-Import (`esbuild.jsx`), damit Tests Komponenten rendern können. Umgebung Node, Alias `@` auf das
Projekt, nur `tests/**/*.test.ts` und die Tests der
[Paket-Skills](paket-skills.md) (`.claude/skills/**/*.test.ts`), Zeitgrenzen 30 s, **Dateien nacheinander**
(die Datenbank-Tests teilen sich eine Datenbank und zählen).

### `playwright.config.ts`

- Testordner `e2e/`, Ergebnisse `test-results/`, HTML-Bericht
  `playwright-report/`, Reporter „list“ plus HTML.
- Zeitgrenzen: Test 60 s, `expect` 10 s, Aktion 15 s, Navigation 45 s;
  keine Wiederholungen; Trace und Screenshot nur bei Fehlern.
- Locale `de-DE`, Zeitzone Europe/Berlin; Basis-URL localhost mit
  `MOCK_PORT` (Shell vor `.env`, Standard 3100; `scripts/mock-port.mjs`).
- Server-Art aus `E2E_SERVER` (von `scripts/e2e.mjs`): `prod` (Standard,
  Produktions-Build) oder `dev` (Dev-Server).
- Worker (gilt für `read`): 6 gegen den Build, 4 gegen den Dev-Server, in
  CI 2; `--workers` übersteuert. `forbidOnly` in CI.
- **Projekte:**
  - `setup` — nur `e2e/global.setup.ts`, Zeitgrenze 10 min.
  - `read` — `e2e/read/`, voll parallel, Desktop-Chrome; hängt an `setup`
    (entfällt mit `E2E_SKIP_SETUP=1`).
  - `write` — `e2e/write/`, Dateien parallel, Tests einer Datei nacheinander;
    Obergrenze je Projekt 2 Worker (mehr war nicht schneller, aber
    anfälliger für Zählungen mit fremden „E2E …“-Datensätzen);
    `E2E_WRITE_WORKERS` übersteuert (`--workers` hebt sie nicht an); hängt an
    `read`, bei `E2E_AREA=write` nur an `setup`.
- **Web-Server:** nur für direkte Aufrufe (`playwright test`,
  `test:e2e:ui`) — `node scripts/mock.mjs start` (Build muss vorhanden sein)
  bzw. bei `E2E_SERVER=dev` `node scripts/mock.mjs dev`; bereit, wenn
  `/login` antwortet, Start bis 3 min; ein laufender Server wird mitbenutzt
  und nicht beendet. Über `scripts/e2e.mjs` steht der Server schon, bevor
  Playwright startet.

---

## 6. Geodaten

### `geo/gazetteer.tsv.gz`

Gepacktes, tabulatorgetrenntes Ortsverzeichnis (Orte, Regionen erster Ebene,
historische Landschaften, Länder mit Koordinaten, Ländercode, weiteren
Namen), erzeugt von `scripts/build-geodata.mjs`. Nur der Server liest es:
`lib/places/gazetteer-file.ts` lädt es beim ersten Bedarf (gut 100 MB im
Speicher) und gibt es nach zehn Minuten ohne Benutzung wieder frei;
`lib/places/gazetteer.ts` enthält Datenstruktur und Suche, `lib/places/match.ts`
die automatische Zuordnung. Benutzt von `lib/services/places.ts` (Admin-Seite
„Orte zuordnen“, `/api/places/…`, Vorschlag am Ortsfeld, Zuordnung nach dem
Speichern und nach Importen, MCP) und von `prisma/seed-mock.ts`; die Karte
selbst liest nur die fertigen Koordinaten aus der Tabelle `Place`. Keine
Anfrage nach außen. Über `next.config.mjs` ins Standalone-Image gebracht.

### `public/geo/countries.json`

Ländergrenzen (Natural Earth), bereits projiziert und vereinfacht, mit der
Projektionsangabe. Statisch ausgeliefert und im Browser von
`components/MapExplorer.tsx` geladen (einmal je Seite zwischengespeichert);
die Projektion muss zu `lib/map/projection.ts` passen.

---

## 7. Umgebungsvariablen

Werte stehen in `.env.example` (lokal) bzw. `stack.env.example`
(Produktivstack); hier nur der Zweck. „implizit“ = von einer Bibliothek
selbst gelesen, nicht im eigenen Code.

### App (lokal und Produktion)

| Variable | Zweck | gelesen in |
|---|---|---|
| `DATABASE_URL` | Postgres-Verbindung | Prisma (implizit), `mcp/server.ts`, Mock-/Test-Werkzeuge |
| `AUTH_SECRET` | Schlüssel für Sitzungen; zugleich Grundlage der Verschlüsselung des gespeicherten VAPID-Schlüssels (ändern → neues Push-Schlüsselpaar, Geräte schalten neu ein) | Auth.js (implizit), `lib/crypto/secret-box.ts`; Mock-Ersatzwert in `scripts/mock.mjs` |
| `AUTH_URL` | öffentliche Adresse der App (Callbacks, Cookies, Link in der Anmelde-Mail) | Auth.js (implizit); `mcp/http.ts` als erlaubte Herkunft; `lib/email-login.ts` (`publicBaseUrl`) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASSWORD` / `SMTP_FROM` | Versand der Anmeldelinks über das eigene Postfach; nur vollständig (Host, Benutzer, Passwort, Absender) gibt es den E-Mail-Link. Port Standard 587, `SMTP_SECURE` Standard „an bei 465“. Geheimnisse — nur als Umgebungsvariablen, nie unter „Einstellungen“ | `lib/email-login.ts`, `lib/email-login-mail.ts`, `lib/auth.ts`, Login-Seite, `/admin/users` |
| `AUTH_TRUST_HOST` | Host-Kopf hinter Proxy vertrauen | Auth.js (implizit) |
| `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` | OAuth GitHub | `lib/auth.ts`, Login-Seite |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | OAuth Google | `lib/auth.ts`, Login-Seite |
| `ENABLE_DEV_LOGIN` | Anmeldung nur per E-Mail (lehnt bei `NODE_ENV=production` ab; einzige Ausnahme siehe `E2E_PRODUCTION_DEV_LOGIN`) | `lib/auth.ts`, `lib/dev-login.ts`, Login-Seite |
| `INITIAL_ADMIN_EMAIL` | erster Administrator | `prisma/seed.ts`, `docker/seed-admin.mjs`, `docker/entrypoint.sh` |
| `MEDIA_DIR` | Ordner der Bilddateien (zur Laufzeit gelesen, Standard `data/media`) | `lib/storage.ts`, `prisma/seed-mock.ts`, Tests |
| `MAX_UPLOAD_BYTES` | größte Bilddatei (Standard 15 MiB) | `lib/services/media-links.ts`, `lib/services/gedcom-photos.ts`, `mcp/http.ts` |
| `MCP_CONNECTOR_URL` | öffentliche Adresse des MCP-Gateways, nur für die Anleitung auf `/ai-access` — **Rückfall:** ein Wert unter „Einstellungen“ (`/admin/settings`, Schlüssel `mcpConnectorUrl`) hat Vorrang; nur http(s), sonst ignoriert | `lib/settings/registry.ts`, `lib/services/settings.ts` (`getSetting`) |
| `MCP_ALLOWED_ORIGINS` | weitere erlaubte `Origin`-Werte für `/api/mcp` (kommagetrennt) | `mcp/http.ts` — nur lokal (`.env.example`, auskommentiert); der Stack reicht sie bewusst nicht durch |
| `NODE_ENV` | Produktion/Entwicklung (Dev-Login, Prisma-Logging, Client-Singleton) | `lib/dev-login.ts`, `lib/prisma.ts` |
| `PLACE_AUTO_ASSIGN` | `off` schaltet die automatische Zuordnung neuer Ortstexte nach dem Speichern/Import ab (Standard an; `vitest.config.ts` setzt `off`) | `lib/services/places.ts` |
| `SEARCH_EMBEDDINGS` | `off` = Modell der sinngemäßen Suche nie laden, nur Volltext (in der App Standard an; `docker-compose.yml` reicht es durch und setzt für den Server Standard `off` — Entscheidung des Eigentümers zum ersten Ausrollen wegen des Arbeitsspeichers, Einschalten mit `SEARCH_EMBEDDINGS=on` im Stack) | `lib/search/embedder.ts` |
| `SEARCH_MIN_SIMILARITY` | Mindest-Ähnlichkeit sinngemäßer Treffer (Standard 0,80, 0 = aus, Komma oder Punkt; leer = Standard) | `lib/search/search.ts` |
| `SEARCH_EMBED_THREADS` | Rechen-Threads des Modells (1–32; leer oder ungültig = Standard **1**, schont eine kleine NAS; mehr = Index schneller fertig, belegt mehr Kerne); `docker-compose.yml` reicht es leer durch ([suche.md](suche.md#drosseln-und-zurückhalten)) | `lib/search/embedder.ts` (`embedThreads`) |
| `SEARCH_INDEX_AUTO` | `off` = kein automatischer Abgleich des Suchindex (nach Änderungen, beim Start, Wächter); Vitest setzt `off` | `lib/search/schedule.ts` |
| `PUSH_NOTIFICATIONS` | `off` (auch `false`, `0`, `aus`) schaltet Push insgesamt ab (Seite zeigt „abgeschaltet“, kein Schlüssel, kein Zeitplan); leer = an | `lib/notifications/vapid.ts` (`pushSwitchedOff`) |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | **Optional.** Ohne sie erzeugt die App ihr Schlüsselpaar selbst und speichert es verschlüsselt (`AppSetting` `push.vapid`). Gesetzt (beide Schlüssel gültig, base64url) übersteuern sie das gespeicherte Paar; nur einer oder ungültig → ignoriert (Warnung). `VAPID_SUBJECT` (`mailto:…`/`https://…`) allein setzt nur den Kontakt, sonst `AUTH_URL` (https) bzw. Platzhalter. Wechsel des Paars meldet alle Geräte ab. `docker-compose.yml` reicht sie durch; die Mock-Umgebung setzt eigene (außer `MOCK_VAPID=auto`) ([benachrichtigungen.md](benachrichtigungen.md#einrichtung-vapid)) | `lib/notifications/vapid.ts` (`resolvePushConfig`) |
| `MOCK_VAPID` | nur Shell, `scripts/mock.mjs`: `auto` = keine VAPID-Variablen setzen (Verhalten wie auf dem Server) | `scripts/mock.mjs` |
| `NOTIFY_TIMEZONE` / `NOTIFY_HOUR` | Zeitzone (Standard `Europe/Berlin`) und Stunde 0–23 (Standard 8) des täglichen Versands; Ungültiges oder leer = Standard | `lib/notifications/birthdays.ts` (`notifyTiming`) |
| `NOTIFY_AUTO` | `off` = kein Zeitplan der Geburtstags-Erinnerungen; `scripts/mock.mjs start` setzt `off` für die E2E-Tests | `lib/notifications/schedule.ts` |
| `TRANSFORMERS_CACHE_DIR` | Ordner des Modells (Image: `/opt/models`, eingebacken; lokal Standard `./data/models`, beim ersten Bedarf aus dem Netz) | `lib/search/embedder.ts`, `docker/fetch-model.mjs` |
| `TRANSFORMERS_OFFLINE` / `HF_HUB_OFFLINE` | `1` = nie aus dem Netz laden (im Image gesetzt) | `lib/search/embedder.ts` bzw. Bibliothek |
| `NEXT_PUBLIC_BUILD_DATE` / `NEXT_PUBLIC_BUILD_SHA` | Build-Angabe in der Fußzeile, beim Build fest eingesetzt | `lib/build-info.ts` |
| `NEXT_DIST_DIR` | eigener Build-Ordner (Mock-Dev-Server `.next-mock`, E2E-Build `.next-e2e`) | `next.config.mjs` |
| `PORT` / `HOSTNAME` | Port und Bind-Adresse des Servers | Next.js (implizit); im Image gesetzt |
| `SEED_DEMO` | Demofamilie beim `db:seed` | `prisma/seed.ts` |
| `CSP_MODE` | Not-Schalter der Content-Security-Policy der Seiten: `enforce` (Standard, auch bei unbekanntem Wert), `report-only` (nur Meldungen in der Browser-Konsole), `off`; zur Laufzeit gelesen, `docker-compose.yml` reicht ihn durch, `stack.env.example` auskommentiert ([Fehlersuche](../betrieb/fehlersuche.md#content-security-policy)) | `lib/csp.ts` (`cspMode`), `middleware.ts` |

### Containerstart und Stack

| Variable | Zweck |
|---|---|
| `RUN_MIGRATIONS` | `false` überspringt Datenbankwarten, Migrationen und Admin (`docker/entrypoint.sh`) |
| `DB_WAIT_SECONDS` | Wartezeit auf die Datenbank in Sekunden (`docker/entrypoint.sh`, Standard 60; `docker-compose.yml` reicht sie durch, `stack.env.example` auskommentiert) |
| `PRISMA_QUERY_ENGINE_LIBRARY` | Pfad der Query-Engine für das CLI im Image (`docker/prisma.sh`) |
| `DATA_ROOT` | Wurzel aller Bind-Mounts (Pflicht) |
| `POSTGRES_PASSWORD` / `POSTGRES_USER` / `POSTGRES_DB` | Zugang der Datenbank; daraus baut Compose `DATABASE_URL` |
| `PUBLIC_URL` | Adresse im Browser; wird zu `AUTH_URL` |
| `APP_BIND` / `APP_PORT` | Bind-Adresse und Port der App nach außen |
| `IMAGE_REPO` / `IMAGE_TAG` | welches Image geladen wird |
| `BACKUP_KEEP_DAYS` | Aufbewahrung der Dumps |
| `COMPOSE_PROFILES` | `caddy` schaltet den eigenen Proxy zu |
| `CADDY_SITE`, `CADDY_TLS`, `CADDY_HTTP_PORT`, `CADDY_HTTPS_PORT`, `CADDY_BIND`, `CADDY_MAX_BODY` | Einstellungen des optionalen Caddy |
| `STACK_NAME` | Stackname für `scripts/backup.sh` — Shell-Variable auf der NAS, kein Stack-Wert (in `stack.env.example` auskommentiert erklärt) |
| `BUILD_DATE` / `BUILD_SHA` | Build-Argumente des Images (von der Action gesetzt) |

### Mock, MCP-Entwicklung und Tests

| Variable | Zweck |
|---|---|
| `MOCK_DATABASE_URL` | Mock-Datenbank ausdrücklich setzen (`scripts/mock.mjs`, `vitest.config.ts`) |
| `MOCK_MEDIA_DIR` | Mock-Medienordner (nur aus der Shell wirksam) |
| `MOCK_PORT` | Port des Mock-Servers (Shell vor `.env`, Standard 3100; gelesen in `scripts/mock-port.mjs`) |
| `MCP_USER_EMAIL` | Benutzer, als der der stdio-MCP-Server handelt (Pflicht) |
| `MCP_ALLOW_WRITE` | `true` schaltet im stdio-Server Schreibwerkzeuge frei (zusätzlich KI-Recht nötig) |
| `MCP_KEY_NAME` | intern: Übergabe des Schlüsselnamens an den `mcp-key`-Unterprozess |
| `FAMILYTREE_MCP_KEY` | Schlüssel für den Eintrag in `.mcp.json` (Claude Code); im App-Code nicht gelesen |
| `E2E_SKIP_SETUP` | `1` = Setup-Projekt weglassen |
| `E2E_SERVER` | von `scripts/e2e.mjs` gesetzt: `prod` (Standard) oder `dev`; wählt Web-Server, Worker und Vorwärmen |
| `E2E_WRITE_WORKERS` | Obergrenze der Worker für das Projekt `write` (Standard 2) übersteuern, für Messungen |
| `E2E_PRODUCTION_DEV_LOGIN` | nur `scripts/mock.mjs start` setzt `mock-only`: Dev-Login im Produktions-Build — wirkt nur zusammen mit Datenbank `…_mock`/`…_test` und Medienordner `…-mock`/`…-test` (`lib/dev-login.ts`); im Stack nie gesetzt |
| `RATE_LIMIT` | `off` schaltet die Anfragegrenzen ab (`lib/rate-limit.ts`); nur `scripts/mock.mjs start` setzt es für den E2E-Build, im Stack nie. Die Drosselung der Anmelde-Mails (`lib/email-login.ts`) bleibt trotzdem an |
| `MAIL_TEST_OUTBOX` | `scripts/mock.mjs` setzt `mock-only` (Dev und E2E): Anmelde-Mails landen als JSON in `<Mock-Medienordner>/mail-outbox` statt im Versand — wirkt nur zusammen mit Datenbank `…_mock`/`…_test` und Medienordner `…-mock`/`…-test` (`lib/email-login.ts`); `scripts/mock.mjs` leert dazu `SMTP_HOST`/`SMTP_USER`/`SMTP_PASSWORD`; im Stack nie gesetzt |
| `E2E_AREA` | von `scripts/e2e.mjs` gesetzt; `write` hängt dann nur am Setup |
| `CI` | Playwright: 2 Worker, `forbidOnly` |
| `MERGE_SCREENS` | Ordner für Bildschirmfotos in `e2e/write/merge.spec.ts`, `merge-comfort.spec.ts` und `connect.spec.ts` |
| `TEST_FORBID_SKIP` | `1` = Vitest scheitert, sobald ein Test übersprungen wird (`tests/no-skip-reporter.ts`); gesetzt im Workflow „Images“, lokal nicht |
| `TEST_SKIP_TIMING` | `1` = Zeitgrenzen in Tests entfallen, der Lauf nennt sie am Ende (`tests/timing.ts`, `tests/timing-reporter.ts`); gesetzt im Workflow „Images“, lokal nicht |
| `GEDCOM_PERF` / `GEDCOM_PERF_N` | große GEDCOM-Leistungsmessung in `tests/gedcom-performance.test.ts` |

---

## 8. Unit- und Dienst-Tests (`tests/`, Vitest)

Start: `npm test` (oder `npm run test:watch`). Zwei Arten:

- **Reine Tests** (`*.test.ts` ohne `.db`) brauchen keine Datenbank und
  laufen auch in CI.
- **Datenbank-Tests** (`*.db.test.ts`) laufen gegen die Mock-Datenbank
  (vorher `npm run mock:setup`). Jede Datei prüft zu Beginn über
  `mockDbSkipReason` (`tests/db-ready.ts`, Zeitgrenze 5 s, optional eine
  Zusatzprüfung wie „es gibt Quellen“), ob die Mock-Datenbank erreichbar und
  befüllt ist, und überspringt sich sonst mit Hinweis — im Image-Bau
  scheitert der Lauf dann (`no-skip-reporter.ts`). Lesende Tests verlassen sich auf die
  deterministischen Mock-Daten; schreibende legen eigene, erfundene
  Datensätze an und räumen sie (samt Audit, Paketen, Importdateien) wieder
  ab. Dateien laufen nacheinander. Im Image-Bau gibt es keine `.env`:
  Braucht ein Test eine Variable daraus (z.B. `AUTH_SECRET`), setzt er
  selbst einen Ersatzwert.

### Hilfsdateien

- **`no-skip-reporter.ts`** — Vitest-Reporter, den `vitest.config.ts` nur mit
  `TEST_FORBID_SKIP=1` einhängt: nennt am Ende jede Datei mit übersprungenen
  Tests und setzt den Exit-Code auf 1. Er zählt am Ergebnis statt in
  `db-ready.ts`, damit auch Dateien mit eigener Datenbankprüfung und jedes
  künftige `it.skip` auffallen. Test: `no-skip-reporter.test.ts`.
- **`timing.ts`** — `expectTiming(Bezeichnung, Wert, Grenze)`: die eine Stelle
  für Erwartungen, die von der Rechnerleistung abhängen. Ohne Schalter eine
  gewöhnliche Erwartung; mit `TEST_SKIP_TIMING=1` vermerkt sie Messwert und
  Grenze nur am Test, der sonst normal weiterläuft. Weil nichts übersprungen
  wird, braucht `no-skip-reporter.ts` keine Ausnahme und meldet jedes
  `it.skip` weiterhin. Liste der Zeittests:
  [tests.md](../entwicklung/tests.md#zeittests). Test: `timing.test.ts`.
- **`timing-reporter.ts`** — Vitest-Reporter, den `vitest.config.ts` nur mit
  `TEST_SKIP_TIMING=1` einhängt: nennt am Ende die ausgenommenen Zeittests mit
  Messwert, Grenze und Hinweis auf Überschreitungen; ändert den Exit-Code
  nicht.
- **`helpers.ts`** — liefert die Mock-Daten (einmal erzeugt) sowie daraus die
  Baumdaten in der Form der Baumansicht (Admin-Sicht) und die Kanten für die
  Graph-Algorithmen.
- **`advisory-lock.ts`** — `whileBlocked(lock, blocked, meanwhile)`: echte
  Nebenläufigkeit ohne feste Wartezeiten; hält eine Transaktionssperre, bis
  der zweite Aufruf darauf wartet, und ändert dann den Bestand dazwischen.
  `duringImport(person, import, aufruf)` hält einen Import mitten im Schreiben
  an (gesperrte Zeile einer Person, die er ändert) und startet dann den Aufruf.
- **`tree-metrics.ts`** — Kennzahlen der Linien im Stammbaum (Kreuzungen,
  Linien durch Kästen, Überlagerungen, täuschende Stellen, Breite,
  Rechenzeit; gemessen mit `lib/line-check.ts`), Ruhe des Bildes
  (`measureCalm`: Länge aller waagerechten Stücke, die meisten nebeneinander,
  Weg vom Kind zu den Eltern, Leerraum, Höhe; `measureLineage` dasselbe für die
  farbigen Ahnenlinien) und erzeugte Bestände mit festem Startwert, ohne
  Datenbank: `distantMarriages` (Heiraten zwischen entfernten Zweigen) und
  `grownStock` (rund 2165 Personen und 3700 Beziehungen wie in einem über Jahre
  gewachsenen Baum, mit Undatierten, zweiten Ehen, unverbundenen Familien und
  einer Bezugsperson).
- **`large-stock.ts`** — `createLargeStock(präfix, personen)`: großer
  erzeugter Bestand (eigene Familie, Beziehungen, Ereignisse, Quellen, Bilder,
  Herkunft) in Sammelanweisungen, mit Zahlen je Art und `remove()`.
- **`merge-fixtures.ts`** — erzeugt kleine, sich überschneidende
  GEDCOM-Bäume mit erfundenen Namen und je Aufruf eigener Projekt-/Datensatz-
  Kennung und eigenem Familiennamen, damit sich Läufe nicht vermischen
  (benutzt von Zusammenführen-, Importe-verbinden-, Importquellen- und
  Personen-Dubletten-Tests).
- **`fixtures/linking-generator.ts`** — deterministische erfundene
  „Wahrheit“ und daraus mehrere verrauschte, sich überschneidende Importe mit
  Fallen, für die Genauigkeitsmessung von „Importe verbinden“.
- **`fixtures/gedcom/`** — erfundene GEDCOM-Beispieldateien (minimal 5.5.1,
  MyHeritage-Stil, GEDCOM 7, Grenzfälle) sowie `generate.ts` (große
  synthetische Datei erzeugen) und `measure.ts` (Leistungsmessung, kein
  Test).

### Reine Tests

- **`ai-access.test.ts`** — Schlüsselformat und Hash, wirksame KI-Stufe,
  Eingabeschemas und die festen Mock-Schlüssel.
- **`ancestor-rings.test.ts`** — Ansicht „Ringe“: Platzvergabe (volle
  Belegung, Lücken, Seitenregel bei unbekanntem/gleichem Geschlecht,
  Ahnenschwund, Zyklus, nicht sichtbarer Vorfahr), Geometrie, Text nie
  kopfüber, Beschriftungsplan und Kürzen, Verwandtschaftsstufe,
  Zusammenfassung, Adressparameter.
- **`biography.test.ts`** — „Lebenslauf“: Daten, Orte und Alter im
  Fließtext, Sätze für Mann/Frau/unbekannt, lebend/verstorben, ungenaue
  Daten, fehlende Teile, mehrere Ehen, Geschwisterstellung nur bei sicherer
  Grundlage, nicht sichtbare Angehörige, sehr wenig Daten, gleiche Eingabe →
  gleicher Text.
- **`build-info.test.ts`** — Build-Angabe der Fußzeile, Rückfall „Build
  lokal“, ohne Anmeldung kein Commit.
- **`change-time.test.ts`** — Zeitpunkte je Zeitzone, nur der Tag, Sommerzeit.
- **`changelog.test.ts`** — Feldänderungen und Paket-Titel des Changelogs.
- **`mock-port.test.ts`** — Port der Mock-Umgebung: Shell vor `.env` vor
  3100, leerer Wert, ungültiger Wert.
- **`pwa.test.ts`** — Web-Manifest, Symbole und Offline-Seite; Service
  Worker in einer nachgebildeten Worker-Umgebung: speichert nur die
  Offline-Seite, nie Seiten/API/Bilder, alte Caches beim Versionswechsel
  weg, `/api`, `/_next`, Range, POST und fremde Herkunft unberührt
  ([pwa.md](pwa.md)).
- **`pwa-push.test.ts`** — Push-Handler des Service Workers: Mitteilung
  zeigen, nur Ziele dieser App, Fenster fokussieren/navigieren/öffnen,
  erneuertes Abo an- und abmelden.
- **`notifications-birthdays.test.ts`** — Geburtstags-Erinnerungen: 7 Tage
  vorher und am Tag, Jahreswechsel, 29. Februar, Lebende, Sichtbarkeit,
  Zeitzone/Sommerzeit/Versandstunde, Text und Zusammenfassung
  ([benachrichtigungen.md](benachrichtigungen.md)).
- **`notifications-push.test.ts`** — Aufruf von `web-push` (gemockt, samt
  Prisma), 410 löscht, Zeitplan abschaltbar (`NOTIFY_AUTO`,
  `PUSH_NOTIFICATIONS`), Gerätenamen.
- **`push-vapid.test.ts`** — Verschlüsselung `lib/crypto/secret-box.ts`
  (Rundlauf, unlesbar bei anderem Geheimnis/Zweck/Veränderung, ohne
  Geheimnis), erzeugtes VAPID-Paar, Schlüsselprüfung, Variablen
  ganz/teilweise/gar nicht, Kontakt-Ableitung, Aus-Schalter
  ([benachrichtigungen.md](benachrichtigungen.md#tests)).
- **`consistency.test.ts`** — Plausibilitätsprüfung, auch mit ungenauen
  Daten.
- **`dates.test.ts`** — Einlesen ungenauer Daten, Anzeige und Rundlauf,
  Vergleich.
- **`descendant-rings.test.ts`** — „Ringe“, Richtung „Nachfahren“:
  Gewichtung nach Teilbaum, kinderlose Kinder, Reihenfolge, Gruppen nach
  Partnerschaft mit Lücke, Mindestbreite, Mehrfach-Nachkomme, Zyklus, nicht
  sichtbarer Nachkomme, Obergrenze, Adoption, Begriffe, Zusammenfassung,
  Richtung in der Adresse, `arcLabelPlan` gleich `ringLabelPlan`.
- **`exchange-file.test.ts`** — Sicherung in Stücken lesen: JSON bei jeder
  Stückelung wie `JSON.parse`, abgeschnitten, umsortiert; ZIP aus JSZip und aus
  der App, ZIP64, beschädigt, „Zip-Bombe“, Pfade außerhalb von `media/`; keine
  Zwischendateien nach Fehlern.
- **`download.test.ts`** — Downloads in Stücken: Inhalt, Fehler vor und
  mitten im Strom, Abbruch durch den Browser, HEAD; ZIP lesbar (Umlaute,
  Ordner, über 65 535 Dateien), fehlende Bilder mit `HINWEIS.txt`.
- **`duplicates.test.ts`** — Bewertung und Paarbildung der
  Dublettenerkennung, Vorfahren/Nachkommen-Regel.
- **`export-lineage.test.ts`** — GEDCOM-Exportauswahl „Ab einer Person“:
  nur Vorfahren, je Kästchen und kombiniert, Halbgeschwister, Kreise,
  gesperrte Personen beenden die Linie, Adoptiveltern, Generationen,
  Parameter und Dateiname.
- **`focus.test.ts`** — Ausschnitt, Layout und Startperson der
  Fokus-Ansicht, Platzhalter für fremde Familien.
- **`gedcom-dates.test.ts`** — GEDCOM-Datumsformen (genormt, nachsichtig,
  ungültig als Text) lesen und schreiben.
- **`gedcom-diagnostics.test.ts`** — Diagnose, Dokumentvergleich und das
  Prüfprogramm `gedcom:check`.
- **`gedcom-interpret.test.ts`** — Deutung von MyHeritage-Export,
  Grenzfall-Datei, GEDCOM 7 und Familienstand.
- **`gedcom-mapping.test.ts`** — Abbildung des GEDCOM-Zwischenmodells auf den
  Massenimport (Namen, Daten, Ereignisse, Familien, Quellen, Fotos,
  Rohdaten).
- **`gedcom-parser.test.ts`** — Zeilenenden, Zeichensätze, Fortsetzungs-
  zeilen und Defekte aus der Praxis.
- **`gedcom-performance.test.ts`** — Laufzeit mit kleiner Datei im normalen
  Lauf; große Messung nur mit `GEDCOM_PERF`.
- **`gedcom-writer.test.ts`** — Rundreise lesen → schreiben → lesen, Kopf und
  Format, Familien.
- **`genealogy.test.ts`** — Datumsbereiche, Ereignisregeln (auch
  GEDCOM-Kürzel als Bezeichnung), Plausibilität
  mit Ereignissen, Ehestand unbekannt, Import-Hilfen.
- **`graph.test.ts`** — Vorfahren/Nachfahren, kürzester Weg, Zyklen- und
  Geschwisterprüfung, auch auf den Mock-Daten.
- **`health.test.ts`** — `/api/health` mit Datenbank-Attrappe, auch bei nicht
  beschreibbarem Medienordner; Zwischenspeicher des Ergebnisses.
- **`gedcom-html.test.ts`** — HTML-Fragmente in Text: Verhalten und Laufzeit
  bei bösartig gebauten Eingaben (ReDoS).
- **`request-guard.test.ts`** — Herkunftsprüfung schreibender Anfragen und
  Größengrenzen des Anfragekörpers.
- **`rate-limit.test.ts`** — Anfragegrenzen: Zeitfenster, Zuordnung der
  Pfade, KI-Schlüssel, Abschalten.
- **`confirm-dialog.test.ts`** — keine Rückfragen des Browsers
  (`window.confirm`, `confirm(` ohne `useConfirm`) und keine Meldungen über
  `alert(` in `app/` und `components/`.
- **`csp.test.ts`** — Content-Security-Policy: jede Direktive der Seiten
  (Produktion, Dev-Server, http/https, Report-Only), Ziele der
  OAuth-Anmeldung in `form-action` (abgeglichen mit den Anbietern von
  Auth.js), Nonce, `CSP_MODE`, Middleware (Kopfzeilen auf Antwort und
  Anfrage, fremde Richtlinie verworfen, `matcher`), `API_POLICY` gleich in
  `lib/csp.ts` und `next.config.mjs`.
- **`email-login.test.ts`** — Anmeldung per E-Mail-Link: Einrichtung (SMTP
  nur vollständig, Test-Briefkasten nur mit allen drei Bedingungen), nur
  Eingeladene bekommen Mail, gleiche Mindestdauer, Drosselung auch bei
  `RATE_LIMIT=off`, Route und Mailtext; der Ablauf mit der eingebauten
  Auth.js-Version (Token gehasht, einmalig, abgelaufen, ersetzt, kein neues
  Konto, nachträglich gesperrt).
- **`import-linking.test.ts`** — Genauigkeit und Trefferquote von „Importe
  verbinden“ gegen erfundene Wahrheit („sicher“ muss fehlerfrei sein).
- **`import-equality.test.ts`** — Regeln für exakt gleiche Untereinträge
  (`lib/import-equality.ts`): Ort per Ortskennung bzw. Text, nur ein Ort
  zugeordnet, andere Datumsschärfe, Zweitangabe, value/notes, Quellen,
  Belege (PARTNERSHIP = OTHER an der Partnerschaft); GEDCOM-Abbildung legt
  Beschreibung immer in notes und Familien-Belege als PARTNERSHIP ab.
- **`import-xref-check.test.ts`** — kann der Eintrag unter derselben Nummer
  dieselbe Person sein (Heirat, Schreibweise, Geschwister, Berichtigungen)?
  Schwelle der Warnung „falscher Baum“.
- **`import-suggestions.test.ts`** — Vorschläge beim GEDCOM-Import: derselbe
  Abgleich mit `focus` (letzter Import = Datei, übrige = Bestand), Treffer
  je Klasse („sicher“ und „sehr wahrscheinlich“ fehlerfrei), `focus` nie
  lockerer, Laufzeit 2 000 gegen gut 12 000, Abweichungen.
- **`kinship.test.ts`** — Verwandtschaftsbegriffe und Wegbeschreibung.
- **`kinship-chain.test.ts`** — Verbindungen als Personenketten
  (`lib/kinship-chain.ts`) und Sicht der Seite „Wie sind wir verwandt?“:
  beide Blickrichtungen, mehrere Verbindungen, Ahnenschwund, streng nur über
  sichtbare Personen (Verbindung nur über gesperrte = keine, sichtbarer
  Umweg), Übereinstimmung mit der Bezugsperson für jedes Paar, keine
  Verbindung, Abgleich mit `findBloodRelation`, 12 000 Personen.
- **`layout.test.ts`** — Generationen- und Zeitstrahl-Layout, auch mit
  Hochzeiten.
- **`birth-estimate.test.ts`** — geschätzte Geburtsjahre (Reihenfolge der
  Anhaltspunkte, „vor“/„nach“, Verwandte, Grenzen, Ringschlüsse).
- **`tree-lines.test.ts`** — Linien in Fokus, ganzem Baum und Zeitstrahl:
  durch keine Karte und keine Hochzeit, nichts aufeinander, Obergrenzen der
  Kreuzungen (nur senken, nie anheben), Doppelkarten, widersprüchliche Daten,
  geschätzte Lage und Band „Ohne Datum“ im Zeitstrahl.
  Für jede Familienauswahl (mit und ohne Ehen) und jede Fokusperson in jeder
  Tiefe der Mock-Daten: nie mehr Kreuzungen als mit dem früheren Verfahren
  (`order: "former"`) und keine Stelle, die eine falsche Abstammung vortäuscht
  (`misleadingSpots`), etwa ein Treffpunkt unter der Linie eines Dritten.
- **`tree-order.test.ts`** — Reihenfolge der Kästen (`lib/layer-order.ts`):
  Entwirren, mehrere Vorschläge, getrennte Gruppen, Beständigkeit; Lage der
  Kästen (`lib/layer-place.ts`); große Bestände mit Obergrenzen für Kreuzungen,
  Linienlänge, Bündel und Ahnenlinien (nur senken, nie anheben). Die Kennzahlen
  aller Ansichten für den Vergleich zweier Stände gibt
  `TREE_METRICS=1 npx vitest run tests/tree-order.test.ts` als Tabelle aus.
- **`life-status.test.ts`** — zentrale Regel lebend/verstorben
  (`lib/life-status.ts`): Häkchen allein, jede einzelne Sterbeangabe,
  „vermutlich verstorben“ nach Geburt, Verstorbene ohne Sterbedatum, ihre
  Datenlücke (genau eine, niemand fällt heraus); dazu
  die Auswirkung auf Geburtstage, Lebensjahre „1925 – ?“, Statistik,
  Rekorde, Lebenslauf und Widersprüche.
- **`map.test.ts`** — Lebend- und Ortsregel der Karte, Auswertung eines
  Jahres, Zeitreise (Spanne des Reglers, Alter, wer lebte, Gruppen und
  Sortierung, In diesem Jahr, Hochzeiten), Projektion, Laufzeit bei vielen
  Personen.
- **`mcp-tools-contract.test.ts`** — Namen, Reihenfolge, Beschreibungen und
  Schemata aller MCP-Werkzeuge als Prüfwerte (unverändert nach Umbauten).
- **`mcp-format.test.ts`** — Formatierungshilfen der MCP-Antworten.
- **`media-links.test.ts`** — base64-Eingang, Abruf per Adresse mit
  SSRF-Schutz (ohne echtes Netz) und die Belegbild-Regel.
- **`merge-rules.test.ts`** — Regeln des Zusammenführens (Datumsverfeinerung,
  Hauptangaben, Beziehungen).
- **`merge-safety.test.ts`** — „Importe verbinden“ ohne falsche Sicherheit, kleine
  feste Fälle: Verwandte mit anderem Nachnamen nie „sicher“, Begründungen
  zählen nach Kennung (Ortsname „Kindelbrück“), „kein Duplikat“ über Dritte.
- **`form-state.test.ts`** — gemeinsame Regeln der Bearbeitungsformulare:
  geänderte Felder, ausgeblendete Felder, Übertragen auf einen neueren Stand,
  Vergleichswert und Anzeige.
- **`group-by.test.ts`** — gemeinsame Gruppenbildung: Reihenfolge, Zeilen ohne
  Schlüssel, eigener Wert je Zeile, Zahlen als Schlüssel.
- **`person-name.test.ts`** — Anzeigenamen: fehlende Teile, Geburtsname
  (immer bzw. nur abweichend), Zusätze, Platzhalter verborgener Personen.
- **`person-form.test.ts`** — Personenformular: geänderte Felder, API-Felder,
  Übertragen auf einen neueren Stand, Anzeige der Werte.
- **`places.test.ts`** — Normalisierung, Zerlegen von Ortstexten und
  Zuordnung, mit kleinem Verzeichnis und mit dem mitgelieferten
  `geo/gazetteer.tsv.gz`.
- **`places-ai.db.test.ts`** — Vorschlag am Ortsfeld (Dienst und Route
  `/api/places/suggest` mit nachgebildeter Anmeldung, Rechte, früherer Name,
  mehrdeutig, Antwortzeit), Zuordnung nach dem Speichern und nach Importen
  (MANUAL/KI bleiben, Paket, Fehler ohne Folgen), MCP-Werkzeuge
  `suggest_place`/`list_places`/`assign_place` über den HTTP-Endpunkt (Rechte,
  Stapel, eigener Ort, Protokoll), Bestätigen auf der Admin-Seite. Schaltet
  `PLACE_AUTO_ASSIGN` für sich ein.
- **`reference.test.ts`** — Verwandtschaft aller Personen zur Bezugsperson
  (gegen die Einzelabfrage), Ahnenlinien, Linienfarben, Leistung.
- **`release-notes.test.ts`** — Neuigkeiten: Parser von `CHANGELOG.md`,
  Kennungen und Reihenfolge, Auswahl „seit zuletzt gesehen“; die echte
  Datei ist fehlerfrei, gleich dem eingebauten Text und ohne
  Commit-Kennungen oder Technikbegriffe.
- **`rings-print.test.ts`** — Druckansicht der Ringe (`lib/rings-print.ts`):
  Blattmaße A4–A0 hoch/quer, `@page`, Adresse hin und zurück, Titel und
  Dateiname, Umbruch, Aufteilung des Blatts je Format (nichts über den
  Rand, Legende neben bzw. unter dem Kreis), Schrift nach Blattmaß (auf
  großem Papier mehr ganze Namen), Druckfarben gleich `globals.css`,
  Kontrast ≥ 4,5, Muster für Graustufen.
- **`roots.test.ts`** — „Wurzeln“: Anteile der Vorfahren (volle Belegung,
  endende Linien, fehlender Elternteil, Ahnenschwund, Zyklus, nicht
  sichtbarer Vorfahr, mehr als zwei Eltern), Zusammenfassen zu „Sonstige“,
  Prozent-Rundung, Ort → Land/Region.
- **`safe-fetch.test.ts`** — öffentliche Adressen, sicherer Abruf
  (Weiterleitungen, Größe, Typ, Zeit) und Nebenläufigkeitsgrenze.
- **`scope.test.ts`** — Sicht- und Bearbeitungsrechte je Person/Beziehung,
  Familienfilter.
- **`history.test.ts`** — Zeitgeschichte, reine Logik: mitgelieferte Liste
  (eindeutige Kennungen, von ≤ bis, plausible Spanne, keine leeren Texte,
  Stichproben), Zusammenführen und Ausblenden, Auswahl je Jahr/Spanne mit
  Rändern, Rangfolge, Bahnen, Lebenszeit (ungenaue und fehlende Daten,
  Lebende, Tod ohne Datum), Eingabeprüfung, Cookie.
- **`history-areas.test.ts`** — Zeitgeschichte mit Geltungsbereich (reine
  Logik, `lib/history/areas.ts`): Schlüssel, Gruppen auflösen und
  zusammenfassen, Passung Ort/Land/überall/passt nicht (auch Kern- und
  weiterer Bereich, nur Land bekannt), Ort zur Zeit des Ereignisses
  (Station davor, Zeitraum mit Umzug, keine Station vorher, ohne
  Stationen), Reihenfolge im Lebenslauf (passendes vorn, unpassendes unter
  „weitere“, ungeprüfte KI-Einträge, ohne Ort wie bisher), Zeitreise, Eingabe;
  dazu die mitgelieferte Liste gegen das Ortsverzeichnis (jeder Schlüssel
  bekannt).
- **`history-origin.test.ts`** — Zeitgeschichte „von KI“ (reine Logik,
  `lib/history/origin.ts`): unbestätigt, Herkunft nach einer Änderung der
  KI, Bestätigen beim Speichern von Hand, Vermerk in der Anzeigeliste,
  Begründung und Adresse, Titelähnlichkeit, Jahre, Region, Hinweistext.
- **`search.test.ts`** — Suche, rein ([suche.md](suche.md#tests)):
  Vergleichsform, Suchwörter/tsquery, Ausschnitt mit Hervorhebung, RRF,
  Zerlegung, Dokumente, Speicherform der Vektoren, Schwelle, Schalter.
- **`settings.test.ts`** — Verzeichnis der Einstellungen (eindeutige
  Kennungen, keine Namen, die nach Geheimnissen klingen), Prüfung von
  http(s)-Adressen, Rückfall auf die Umgebungsvariable.
- **`source-classify.test.ts`** — Einordnung importierter Quellen und Anzeige
  älterer Importe.
- **`research-progress.test.ts`** — Forschungs-Fortschritt
  (`lib/research-progress.ts`): Tiefe 4…10, Zählung je Generation und Linie,
  Ahnenschwund (je Platz, verschiedene Personen einmal), nicht freigegebener
  Vorfahr samt Plätzen dahinter (keine Kennung, keine Vorschläge),
  Qualitätspunkte (genau/ungenau/fehlt, Lebende ohne Sterbepunkte),
  fremder Stammbaum ist kein Beleg, vermutlich verstorben (auch über ein
  Kind), Vorschläge (Elternteil, Linie, abgeschnittene Plätze, gesperrter
  Elternteil neutral), Reihenfolge der Vorschläge.
- **`records.test.ts`** — Seite „Rekorde“ (`lib/records.ts`): Datumsregeln
  (vollendete Jahre, „etwa“, zu weite Spannen), lebend/verstorben,
  Rangfolge mit Gleichstand und Obergrenze, Datenfehler (Alter über 110,
  Eltern- und Heiratsalter, Zukunft), Partnerschaftsdauer (Tod, Scheidung,
  besteht noch, Offenes), Kinder/Paare, Nachkommen und Linie nur über
  sichtbare Personen, Kreise, Vornamen je Jahrhundert, nicht sichtbare
  Personen, Familienfilter, Leistung bei 12 000 Personen (Zeit im Verhältnis
  zu einem Achtel der Daten im selben Lauf statt fester Sekunde; erkennt
  quadratischen Aufwand, nicht eine gleichmäßige Verlangsamung).
- **`statistics.test.ts`** — Seite „Statistik“: Datumsregeln (Jahr und
  Alter bei ungenauen Daten), Namensregeln (Geburtsname vor Ehename, erster
  Vorname, Platzhalter), Kennzahlen, Sichtbarkeit (gesperrte Personen und
  ihre Kinder/Partner zählen nicht), Geburtsorte, Geburten je Zeitraum,
  Lebensalter mit kleiner Grundlage, Kinderzahl, Heiratsalter,
  Geburtsmonate, `groupAreaSlices`.
- **`favorites.test.ts`** — `nextBirthdays` (`lib/today.ts`): Reihenfolge
  und Grenze, nur Lebende mit sicherem Tagesdatum, 29. Februar, kein
  „0 Jahre“.
- **`today.test.ts`** — Startseite „Heute in der Familie“ (`lib/today.ts`):
  Tag nach Europe/Berlin statt UTC, strenges `?datum=`, 29. Februar,
  nur tagesgenaue sichere Daten (auch keine Zweitangaben, keine
  Dauerereignisse), lebend/vermutlich verstorben, Sätze, runde Jahrestage
  und Jubiläen, geschiedene Ehen, nicht sichtbare Personen und Partner,
  Geburtstags-Fenster 0–14 (Grenze Tag 14/15, nur Lebende, Jahreswechsel,
  29. Februar, Reihenfolge am selben Tag), Tageskarte ohne Geburtstage
  Lebender und mit Lebenden zuerst, „Weitere Geburtstage“ 15–30 ohne
  Doppelte, nächster Jahrestag.
- **`storage.test.ts`** — Schlüsselprüfung gegen Pfad-Ausbrüche, atomares
  Schreiben, Lesen, Löschen, Ordnerprüfung (in eigenem Temp-Ordner).
- **`validation.test.ts`** — Datumsprüfungen, Beziehungsregeln,
  Zod-Schemata, ungenaue Daten.

### Datenbank-Tests

- **`ai-access.db.test.ts`** — KI-Rechte, Schlüssel, Prüfung pro Aufruf und
  Audit über den KI-Kanal.
- **`ancestor-rings.db.test.ts`** — „Ringe“: Plätze und Begriffe, gesperrte
  Großeltern nur als „nicht freigegeben“ ohne Kennungen oder Namen dahinter,
  Tiefe 3…7, unsichtbare Mitte, Startperson (nur lesend).
- **`biography.db.test.ts`** — „Lebenslauf“: Text einer reich erfassten
  Person; Betrachter nur der Familie A: kein Name und keine Kennung einer
  nicht sichtbaren Person, gesperrte Eltern weder genannt noch für die
  Geschwisterstellung gezählt (nur lesend).
- **`changelog.db.test.ts`** — Pakete, Momentaufnahmen, Verlauf je Person mit
  Rechten und Maskierung, Admin-Übersicht, Bündeln über den KI-Zugang.
- **`changelog-subject.db.test.ts`** — Verlauf zu gelöschten und
  aufgegangenen Personen: gespeicherte Familien im Eintrag, Bearbeiter mit
  und ohne passende Familie, Administrator, ohne Familie, Altbestand,
  später gelöschte Familie, aufgegangene Person.
- **`descendant-rings.db.test.ts`** — „Ringe“, Richtung „Nachfahren“:
  Kinder, Begriffe, Bögen in den Bögen der Eltern, Zählung und Legenden,
  Adoptivkind ja, Stief- und Pflegekind nein, gesperrter Nachkomme nur als
  „nicht freigegeben“ ohne Kennung oder Namen von ihm und seiner Tochter,
  Tiefe 3…7, Obergrenze, unsichtbare Mitte, Startperson (nur lesend).
- **`focus.db.test.ts`** — Fokus-Ausschnitt mit Sichtbarkeit und Rückfall auf
  die Startperson; Taufe und Beerdigung als Anhaltspunkte (legt dafür kurz
  Ereignisse an).
- **`graph-data.db.test.ts`** — `loadGraph`: Angaben wie gespeichert,
  Reihenfolge, Sichtbarkeit, höchstens fünf Abfragen, keine Notiztexte (nur
  lesend).
- **`export-large.db.test.ts`** — Bestand über der Grenze von 32 767 Werten
  je Anweisung (6 600 erzeugte Personen mit 19 800 Ereignissen): Export
  vollständig (alles, eingeschränkter Benutzer, Familienauswahl, „Ab einer
  Person“, GEDCOM), Personenliste seitenweise, Familienzeitleiste,
  Statistik, Dublettenbausteine; dazu, was Prisma selbst aufteilt und was
  nicht.
- **`export-stream.db.test.ts`** — Änderungen während eines Exports: Gelöschtes
  und auf nicht Freigegebenes Umgehängtes fehlt samt allem, was darauf
  verweist; GEDCOM bricht ab, wenn eine Person verschwindet; Zeiger in
  Rohdaten nur auf Exportiertes.
- **`export-unchanged.db.test.ts`** — Sicherung (JSON), GEDCOM-Export und Familienzeitleiste
  liefern dasselbe wie vor dem Umbau für große Bestände: Prüfwerte an 3000
  erzeugten Personen mit Paaren und an den Mock-Daten (unabhängig von der
  Reihenfolge der Beziehungen); längste Zeit am Stück. Nach gewollten
  Änderungen an Format oder Mock-Daten die Prüfwerte nachziehen.
- **`family-timeline.db.test.ts`** — Familienzeitleiste: jede Seite Eintrag
  für Eintrag gleich der früheren Fassung, die alles im Speicher baute
  (`family-timeline-reference.ts`), mit Jahresfilter, als Administrator und
  Betrachter; an den Mock-Daten und 3000 erzeugten Personen mit gleichen
  Tagen und Namen, ungenauen Daten, Umlauten und verborgenen Beteiligten.
  Ändert sich die Zeitleiste gewollt, die Vergleichsfassung nachziehen.
- **`gedcom-export-selection.db.test.ts`** — GEDCOM-Export mit
  Familienauswahl: nur Gewähltes, keine hängenden Verweise, gültiges
  GEDCOM, Rechte.
- **`gedcom-export-person.db.test.ts`** — GEDCOM-Export „Ab einer Person“:
  genau die erwarteten Personen je Kästchen, Beziehungen nur zwischen ihnen,
  keine hängenden Verweise oder verwaisten Familien, Rundreise, gesperrte
  Vorfahren beenden die Linie, ZIP nur mit Bildern Exportierter, Rechte
  (nur lesend).
- **`gedcom-import.db.test.ts`** — Vorschau, Import, Wiederholungsimporte in
  allen Varianten, zwei Bäume, doppeltes Absenden, Rechte, Vorschläge.
- **`genealogy.db.test.ts`** — Ereignisse, Namen, Orte, Ehestand unbekannt
  und Massenimport.
- **`relationship-race.db.test.ts`** — Beziehungen gleichzeitig anlegen bzw.
  ändern: nie drei leibliche Eltern, kein Zyklus (auch ohne gemeinsame
  Person), nicht Partner und Elternteil zugleich; Zusammenführen und Anlegen
  warten aufeinander; viele Aufrufe ohne Deadlock.
- **`import-race.db.test.ts`** — GEDCOM- und JSON-Import gegen gleichzeitige
  Eingaben: nie drei leibliche Eltern, kein Zyklus, Abbruch bzw. Auslassen nach
  dem Warten, inzwischen zusammengeführte Personen; dazu die Beziehungsregeln
  des JSON-Imports und geänderte Arten ohne Gleichzeitigkeit.
- **`exchange-upload.db.test.ts`** — große Sicherung: hochladen in Stücken
  (Wiederholung, Lücke, fremder Benutzer), Rundlauf von 2 400 erzeugten
  Personen mit Bildern (löschen, einspielen, alles wie vorher), Fehler mitten
  im Schreiben ohne Reste, Aufräumen liegen gebliebener Dateien.
- **`import-linking.db.test.ts`** — zwei Importe derselben Familie abgleichen,
  zusammenführen, Fortsetzen nach Unterbrechung.
- **`merge-edges.db.test.ts`** — Zyklusprüfung beim Zusammenführen: derselbe
  Plan mit den Kanten der eigenen Linien wie mit allen, je Paar nie der ganze
  Bestand, ein erst durch das vorige Paar entstehender Zyklus sperrt.
- **`merge-safety.db.test.ts`** — sicheres Zusammenführen: exakt Gleiches nach
  den Regeln des Imports wird ein Eintrag, Ähnliches bleibt getrennt;
  inhaltsgleiche Quellen bleiben zwei samt Belegen; keine Notiz und keine
  Webadresse geht verloren; „kein Duplikat“ sperrt einzeln, gesammelt, über Dritte und bei „Importe verbinden“; ein
  veralteter Lauf wird abgelehnt.
- **`import-dubletten.db.test.ts`** — Zweiter Import an vorhandenen
  Personen: exakt Gleiches (Ereignis, Quelle, Belege) wiederverwendet mit
  beiden Herkünften und Zähler `reused`; andere Schreibweisen (Ortstext
  mit gleicher Ortskennung, Zeilentext statt Notiz, Beleg an der Familie);
  getrennt bei nur einseitiger Ortszuordnung, anderer Datumsschärfe,
  gleichem Titel in anderer Familie; Vorschau mit umnummeriertem Ereignis;
  Rundreise eigener Export → (fremdes Programm) → Import; Admin-Aktion
  „Doppelte Einträge zusammenlegen“ (Vorschau, nur Angekreuztes, Bilder,
  Herkunft, Änderungsgeschichte; umgehängte Belege gelten beim erneuten
  Import nicht als geändert; zwischen Berechnung und Schreiben Geändertes
  bleibt, wird ausgelassen und genannt).
- **`import-falscher-baum.db.test.ts`** — Dateien ohne feste Kennung in den
  falschen Baum bzw. neu nummeriert: niemand wird überschrieben, Warnung und
  Sperre, danach erkennt jede Datei ihre eigenen Personen; richtiger Baum mit
  echten Änderungen ohne Fehlalarm; Zweifelsfälle: ohne Entscheidung nichts
  importiert, dieselbe/andere/gemischt, Entscheidungen zu falschen Paaren
  abgelehnt, Neuberechnung beim Ausführen.
- **`import-nacharbeiten.db.test.ts`** — Abbruch nach dem Schreiben der Daten
  (vor, zwischen und nach Löschungen und Fotos): erneutes Ausführen holt nach,
  nichts doppelt, richtige Zahlen; gleichzeitig, Verlauf, inzwischen wieder
  Importiertes bleibt.
- **`import-suggestions.db.test.ts`** — Vorschläge beim GEDCOM-Import gegen
  einen anderen Import, Standard „neu anlegen“, Verknüpfen (anreichern,
  Zweitangabe, Herkunft, Änderungsgeschichte im Paket, gleiche Ereignisse
  nicht doppelt, Rohdaten beider Importe gültig), erneuter Import still,
  Nachprüfung (nicht vorgeschlagen, doppeltes Ziel, geändertes Ziel,
  fehlendes Recht, unsichtbares Ziel), Rollback bei Fehler in der
  Transaktion.
- **`import-sources.db.test.ts`** — Einordnung importierter Quellen, Links,
  doppelte Belege, Korrektur beim erneuten Import.
- **`map.db.test.ts`** — Datenschutz der Kartendaten (auch Zeitreise:
  Hochzeiten, „Wer lebte“, „In diesem Jahr“ für einen eingeschränkten
  Betrachter), Linien, Admin-Rechte und Protokoll der Ortszuordnung.
- **`mcp-http.db.test.ts`** — MCP-Endpunkt `/api/mcp` über den HTTP-Client
  des SDK (Route direkt aufgerufen, ohne Server) sowie Form der `.mcp.json`.
- **`mcp.db.test.ts`** — stdio-MCP-Server als Kindprozess: Lesewerkzeuge,
  Verbergen für Betrachter, Schreibwerkzeuge samt Audit, Weigerung gegen
  Nicht-Mock-Datenbanken.
- **`media-cleanup.db.test.ts`** — Löschen von Person/Beziehung räumt nur
  nicht mehr benutzte Bilder ab (Dateiablage als Attrappe).
- **`media-links.db.test.ts`** — Bilder an Ereignissen, Belegen und Quellen:
  Rechte, Regeln, Audit, MCP-Werkzeuge, Export.
- **`media-upload.db.test.ts`** — einmalige Upload-Adressen über den KI-Zugang:
  Werkzeug und Route wie von Next.js aufgerufen, Rechte, Grenzen, Einmaligkeit
  ([mcp.md](mcp.md)).
- **`sicherheit.db.test.ts`** — Befunde der Sicherheitsprüfung
  ([../sicherheit.md](../sicherheit.md)): Löschregel für Quellen-Scans auch
  beim Lösen, verborgene Personen beim Anlegen von Beziehungen, keine
  Bildverluste über den KI-Zugang, `add_media` prüft Ziele vor dem Abruf,
  keine internen Fehlermeldungen an KI-Clients.
- **`api-guard.db.test.ts`** — `route()` wie von Next.js aufgerufen (Anmeldung
  als Attrappe): fremde Herkunft, 413, 429, Kopfzeilen; `/api/tree` ohne
  Familie; Bildauslieferung nur als Bild.
- **`merge.db.test.ts`** — Zusammenführen ohne stillen Datenverlust,
  Blockaden, erneuter Import danach, Export.
- **`merge-followups.db.test.ts`** — Folgedubletten (Klassen wie die Liste,
  gleichnamige Geschwister „unklar“, Rechte, „kein Duplikat“, gemeinsam nur
  „sicher“) und „Erst die Eltern, dann dieses Paar“ (nur vorgeschlagene
  Paare, kein schwacher Treffer, bei jedem Hindernis ändert sich nichts).
- **`kinship-view.db.test.ts`** — „Wie sind wir verwandt?“ je Rolle:
  Cousine nur über gesperrte Personen ergibt für den Bearbeiter keine
  Verbindung (wie seine Personenseite, ohne Kennung und Namen der
  Gesperrten), der Administrator sieht sie; Seite und Personenseite stimmen
  für die eigene Person überein; nicht sichtbare Auswahl gilt als nicht gefunden, angeheiratet, keine
  Verbindung, dieselbe Person.
- **`favorites.db.test.ts`** — Favoriten: nur Sichtbares markieren, je
  Benutzer eigene, Sicht verloren (nichts preisgeben, Zeile bleibt), Filter
  der Personenliste, Mitwandern beim Zusammenführen ohne Duplikat,
  „Geburtstage deiner Favoriten“ an festem Tag (mit eigenem Testbenutzer).
- **`person-redirect.db.test.ts`** — alte Kennung als Umleitung: Anlegen,
  Kette, Sichtbarkeit, gelöschtes Ziel, Rückfüllung aus dem Audit (einzeln,
  gesammelt, Kette, „Importe verbinden“, unbrauchbare Einträge), KI-Zugang.
- **`person-duplicates.db.test.ts`** — mögliche Dubletten einer Person mit
  Rechten (nichts, auch keine Anzahl, ohne Bearbeitungsrecht an beiden).
- **`reference.db.test.ts`** — „Das bin ich“, Auflösung der Bezugsperson,
  keine Durchsickerung, Mitwandern beim Zusammenführen.
- **`release-notes.db.test.ts`** — Lesemarke der Neuigkeiten nur am
  eigenen Benutzer, unbekannte Kennungen abgelehnt, Mock-Benutzer haben das
  neueste Release gesehen.
- **`research.db.test.ts`** — Verwandtschaft, Zeitleisten, Plausibilität,
  erweiterte Suche (nur lesend).
- **`rings-view.db.test.ts`** — Mitte und Daten der Ringe für Baumseite und
  Druck (`loadRingsView`): gleiche Daten wie der Dienst, gesperrte oder
  unbekannte angefragte Person „nicht gefunden“ ohne Ausweichen, Kandidaten,
  Startperson, gesperrte Vorfahren ohne Kennung und Namen (nur lesend).
- **`roots.db.test.ts`** — „Wurzeln“ je Rolle: gesperrte Großeltern nur als
  „nicht freigegeben“, keine Kennungen oder Gebiete aus gesperrten Linien,
  Stufe Region, Eingabeprüfung, Person ohne Eltern (nur lesend).
- **`services.db.test.ts`** — die zentralen Dienste (Lesen mit Rechten,
  Anlegen/Ändern/Löschen eigener Personen).
- **`person-form.db.test.ts`** — zwei Bearbeiter an derselben Person:
  verschiedene Felder, dasselbe Feld, Datum als ein Feld, Datumsregel gegen
  ein neues Datum, „verstorben“, zwei gleichzeitige Speicherungen, ohne
  Stand-Kennung (KI-Zugang), Antwort der Route.
- **`entry-forms.db.test.ts`** — zwei Bearbeiter an demselben Ereignis,
  derselben Beziehung, derselben Quelle, demselben weiteren Namen oder
  demselben Beleg: nur Geändertes wird geschrieben, dasselbe Feld, gleiche
  Eingabe, zwei gleichzeitige Speicherungen, ohne Stand-Kennung (KI-Zugang),
  Antwort der Route, inzwischen gelöscht; Datum mit Wortlaut, ausgeblendete
  Felder einer Beziehung, GEDCOM-Kürzel als Bezeichnung, Art einer Quelle.
- **`history.db.test.ts`** — Zeitgeschichte: anlegen, ändern, löschen,
  mitgelieferte aus- und einblenden mit Wirkung auf die Anzeigeliste,
  Prüfung, nur Administratoren (lesen alle), Protokoll samt Anzeige in der
  Änderungsübersicht; Routen `/api/history-events…` (Fehlercodes, 403 für
  Nicht-Admins und fremde Herkunft). Räumt beide Tabellen vorher und
  nachher leer.
- **`history-ai.db.test.ts`** — Zeitgeschichte über MCP (HTTP-Endpunkt):
  Server-Hinweis, Leseschlüssel nur `list_history_events` mit Filtern,
  Nicht-Administrator abgelehnt, Anlegen mit Pflicht-Begründung (Herkunft,
  Protokoll mit Kanal, Schlüssel und Paket), Dubletten, Ändern (wieder
  unbestätigt, „von KI geändert“), kein Werkzeug zum Bestätigen, Löschen,
  Ausblenden; Bestätigen über Dienst und Route `confirm`; Geltungsbereich
  (`list_history_areas`, `areas` anlegen/ändern, ungültige Schlüssel). Räumt
  beide Tabellen, ihr Protokoll und die eigenen Pakete ab.
- **`history-areas.db.test.ts`** — Zeitgeschichte mit Geltungsbereich:
  Ortstexte → Gebiet, Lebenslauf für Administrator und eingeschränkten
  Benutzer (Heiratsort mit gesperrter Partnerin zählt nicht), Zeitstrahl
  „andere Gegend“ nur aus sichtbaren Orten, Bereich anlegen/ändern über
  Dienst und Route, Route `areas` nur für Administratoren. Legt erfundene
  Personen, Ortstexte und Zuordnungen an und räumt sie ab.
- **`search.db.test.ts`** — Suche gegen die Mock-DB mit Ersatz-Embeddings:
  Rechte dreier Rollen und ohne Familie (auch sinngemäß und über MCP
  `search_notes`), Umlaute/Präfix, deutscher Ereignisname statt
  GEDCOM-Kürzel, Filter, Schwelle, nur Volltext ohne
  Modell, Abgleich (geändert/geleert/gelöscht, kein Doppel), Familienentzug
  und Trägerwechsel ohne neuen Abgleich, Stand nur für Admins. Legt
  „test-suche-…“-Datensätze an und räumt sie ab.
- **`notifications.db.test.ts`** — Push-Benachrichtigungen (Versand
  ersetzt): Geräte an-/abmelden und übernehmen, nur eigene, Cascade;
  Kandidaten nur sichtbar, nur aktive Benutzer mit Abo; Lauf mit
  Versandprotokoll, kein Doppelversand (auch zwei Läufe zugleich), 410/404
  löscht, Freigabe und Nachholen nach gescheiterter Zustellung; API mit
  Variablen, ohne Variablen (gespeichertes Paar) und abgeschaltet. Legt
  „vitest-push-…“-Personen und Abos unter
  `https://push.example.test/vitest-…` an und räumt sie ab.
- **`push-vapid.db.test.ts`** — gespeichertes VAPID-Paar: einmal erzeugt
  (auch bei gleichzeitigen Aufrufen), versiegelt, nicht im Log/in der
  Verwaltung/im Protokoll; Vorrang der Variablen, teilweise gesetzte
  ignoriert; Schlüsselwechsel löscht Abos genau einmal; anderes
  `AUTH_SECRET` → neues Paar; ohne `AUTH_SECRET`, abgeschaltet,
  Datenbankfehler. Löscht `push.vapid`/`push.vapid.active` und beim
  Schlüsselwechsel alle Push-Abos der Mock-Datenbank.
- **`settings.db.test.ts`** — Einstellungen: Vorrang App vor Umgebung,
  Rückfall nach dem Entfernen, ungültige gespeicherte Werte, Prüfung, nur
  Administratoren, Protokoll vorher → nachher samt Anzeige in der
  Änderungsübersicht; Routen `/api/settings…` (Fehlercodes, 403 für
  Nicht-Admins und fremde Herkunft).
- **`research-progress.db.test.ts`** — Forschungs-Fortschritt: Admin ohne
  eigene Person (keine Ausgangsperson) bzw. mit gewählter Person (Plätze wie
  die Ringe, Vorschläge nur zu gezeigten Personen), Tiefe begrenzt,
  Bearbeiter mit eigener Person (gesperrte Großeltern mütterlicherseits nur
  „nicht freigegeben“, keine Kennung und kein Name von ihnen oder ihren
  Vorfahren, kein falscher Vorschlag „Eltern fehlen“), nicht sichtbare bzw.
  unbekannte Person in der Adresse, Benutzer ohne Familie (nur lesend).
- **`records.db.test.ts`** — Rekorde je Rolle: Personenzahl wie die
  Statistik, eingeschränkte Benutzer sehen weniger, genannt werden nur
  sichtbare Personen (auch als Kind, Partner, Linienende), Familienfilter
  (Admin mit Familie A = Betrachter; fremde Familie = „Alle“), Benutzer ohne
  Familie (nur lesend).
- **`statistics.db.test.ts`** — Statistik je Rolle (Zahlen wie
  `getStatistics`, auch lebend/verstorben/vermutlich verstorben; eingeschränkte Benutzer sehen weniger), keine Kennungen
  und keine Namen aus gesperrten Familien, Familienfilter (fremde Familie =
  „Alle“), Stufe Region, Benutzer ohne Familie (nur lesend).
- **`today.db.test.ts`** — Startseite je Rolle an einem festen Tag: Ergebnis
  von `getToday` gleich der reinen Rechnung über den Mock-Datensatz
  (Admin alle, Betrachter/Bearbeiter nur ihre Familien), ohne Familie
  leer, ohne Tag gilt heute nach Europe/Berlin (nur lesend).
- **`sources.db.test.ts`** — Quellen, Belege und ungenaue Daten.

---

## 9. End-to-End-Tests (`e2e/`, Playwright)

Bedienen die App in Chromium gegen den Produktions-Build der Mock-Umgebung
(Standard; mit `--dev` gegen den Mock-Dev-Server); sprechen nur mit der
App (Browser und HTTP-API), nie direkt mit Datenbank oder Medienordner.
Voraussetzungen: Postgres läuft, Mock-Datenbank einmal angelegt, einmalig
`npx playwright install chromium`. Start und Optionen siehe Abschnitt 1 und
`scripts/e2e.mjs`; Anmeldezustände liegen in `e2e/.auth/` (von Git
ausgenommen).

### `e2e/global.setup.ts` (Projekt `setup`)

Nacheinander: Mock-Daten neu aufbauen (`scripts/mock.mjs seed`), je Rolle
(Admin, Bearbeiter, Betrachter, ohne Familie) per Dev-Login anmelden (Ziel:
Startseite `/`, `waitForStartPage`) und den Zustand speichern, dann — nur gegen den Dev-Server (`E2E_SERVER=dev`) — als
Admin die wichtigsten Seiten und API-Routen einmal aufrufen, damit er sie
vorab übersetzt; gegen den Build entfällt dieser Schritt. Der gesperrte
Benutzer bekommt keinen gespeicherten Zustand.

### Hilfen (`e2e/support/`)

- **`fixtures.ts`** — erweitertes `test`: eine automatische Wache, die jeden
  Test an unerwarteten Konsolen- oder Seitenfehlern scheitern lässt (mit eng
  gefassten Ausnahmen und pro Test erlaubten Meldungen; ein
  Hydration-Fehler React #418 ist immer ein Testfehler, siehe
  Abschnitt 10). Darin der **CSP-Wächter**: Ein Init-Skript meldet jedes
  `securitypolicyviolation`-Ereignis als Konsolenfehler, und jede
  Konsolenmeldung zur Content-Security-Policy (auch „[Report Only]“) zählt
  als Testfehler — ein `allow` des Tests hebt das nicht auf. So prüft jeder
  Lauf die Richtlinie auf allen besuchten Seiten mit. `loginAs` für weitere
  Rollen in eigenen Kontexten; dazu Dev-Login (Feld „Dev-Login:
  E-Mail-Adresse“ — „E-Mail-Adresse“ allein ist das Feld des
  E-Mail-Links); eine Rückfrage des Browsers (`window.confirm`) zählt als
  Testfehler. Außerdem
  Barrierefreiheitsprüfung mit axe (WCAG 2.1 A/AA, begründete Ausnahmen),
  Prüfung auf waagerechte Scrollleiste, Warten auf Baum und Hydration,
  Muster für erwartete HTTP-Fehler.
- **`api.ts`** — Adresse des Mock-Servers (`BASE_URL`), API-Kontext je Rolle, eindeutige Zusätze für Testnamen,
  Anlegen/Löschen von Personen, Beziehungen und Quellen, ein von Hand
  gebautes kleines PNG, verlängerte Zeitgrenze für Importe.
- **`confirm.ts`** — Rückfragen im eigenen Dialog: `acceptConfirm` (mit dem
  benannten Knopf bestätigen, vorher Texte prüfen), `cancelConfirm`,
  `confirmBox` und `shootConfirm` (Telefon und Rechner, hell und dunkel:
  Überlauf, 44 px, axe, Bilder).
- **`mock.ts`** — derselbe Mock-Datensatz wie im Seed, Sonderfall-IDs,
  Familien, Benutzer je Rolle sowie die Listen sichtbarer bzw. verbotener
  Namen je Familienrecht.
- **`data-page.ts`** — `openFold`: eingeklappten Bereich der Seite „Daten“
  öffnen (`gedcom-format`, `import-raw`, `duplicate-cleanup`,
  `backup-import`, alle im Abschnitt „Für Fachleute“).
- **`nav.ts`** — Hauptnavigation finden und das Untermenü „Verwaltung“
  aufklappen (wiederholt, bis die Hydration greift).
- **`person.ts`** — `openPersonManage`: den eingeklappten Block
  „Verwaltung“ der Personenseite aufklappen (Beziehungen, Familien,
  Löschen), bevor ein Test darin klickt.

### Lesende Tests (`e2e/read/`, parallel)

- **`auth.spec.ts`** — Anmeldung über den Dev-Login ohne gespeicherten
  Zustand.
- **`biography.spec.ts`** — Abschnitt „Lebenslauf“ der Personenseite: Lage
  nach dem Kopf, Namen als Links, „Text kopieren“ (Zwischenablage), Hinweis
  mit Kontexthilfe; Betrachter ohne Namen gesperrter Verwandter im
  Seitenquelltext; 390 px ohne Querscrollen, axe.
- **`confirm-dialog.spec.ts`** — Dialog für Rückfragen: Fokus auf
  „Abbrechen“, bleibt im Fenster und kehrt zurück; Enter, Escape, Hintergrund
  und „Zurück“ brechen ab; fünf Rückfragen auf Telefon und Rechner, hell und
  dunkel, mit axe. Ändernde Anfragen sind gesperrt.
- **`help-window.spec.ts`** — Kontexthilfe im Fenster: Inhalt gleich der
  Hilfeseite (sechs Stellen), Tastatur und Fokus, alle Wege zum Schließen,
  „Zurück“ und Verlauf, Rollposition, Eingaben bleiben, Weiterblättern,
  Strg-/mittlerer Klick, ohne JavaScript, Laden und Fehler, über einem anderen
  Fenster und im Vollbild, Telefon/Rechner hell/dunkel mit axe.
- **`csp.spec.ts`** — Content-Security-Policy: Seite mit Nonce, jedes
  Skript trägt sie, jede Antwort eine neue; feste Richtlinie der API; ein
  eingeschleuster Inline-Handler wird blockiert und gemeldet (prüft den
  CSP-Wächter selbst).
- **`dates.spec.ts`** — ungenaue Daten erscheinen auf Personenseite, Liste
  und Baumkarte gleich.
- **`duplicate-banner.spec.ts`** — Dubletten-Hinweis nur für Berechtigte,
  „Vergleichen“ führt zum richtigen Paar.
- **`export.spec.ts`** — Export-Downloads über die Daten-Seite je Rolle.
- **`data-page.spec.ts`** — Seite „Daten“: Gliederung und Überschriften,
  alle Bedienelemente erreichbar (Importverlauf vorgetäuscht), Einklappen per
  Tastatur, Zielgrößen, Barrierefreiheit hell und dunkel, Ansicht je Rolle;
  Rohdaten je Import (Name, Verweis aus dem Verlauf, Entfernen mit Rückfrage);
  Aufgeklapptes bleibt nach Neuladen und „Zurück“ offen, ohne Cookies kein
  Fehler.
- **`gedcom-export-dialog.spec.ts`** — GEDCOM-Export-Dialog mit
  Familienauswahl, Tastatur, Telefon und Rechten.
- **`history.spec.ts`** — Zeitgeschichte an den drei Anzeigestellen:
  Marken am Zeitstrahl (Anzeige bei Überfahren und Antippen, Escape,
  Legende, nur im Zeitstrahl), Zeile der Zeitreise (Jahr mit Zeitraum am
  Rand, Jahr ohne Ereignis, Marken), Zeile im Lebenslauf (Inhalt aus der
  mitgelieferten Liste nachgerechnet, nicht im Text, nicht kopiert),
  regionaler Bezug an zwei Personen aus verschiedenen Gegenden (Ost: Mauerfall
  vorn mit Region, Anwerbung unter „Andere Gegenden“; Bayern: umgekehrt);
  Schalter samt Cookie über alle drei Stellen; 390 px mit Tippflächen,
  axe hell und dunkel. Erwartet die mitgelieferte Liste ohne eigene oder
  ausgeblendete Einträge.
- **`map-fullscreen.spec.ts`** — Karte im Vollbild (Knopf, Escape, Adresse
  und Verlauf, eingeklappte Liste, Lebensweg, Telefon) und Abspielen (Ende,
  Neustart vorn, Tempo, Anhalten durch Regler, Eingabe und Hintergrund-Tab,
  kein Verlaufseintrag und keine Anfrage je Jahr, Ansage, „Bewegung
  reduzieren“). Das Tempo prüft gemessene Abstände der Jahreswechsel nur
  nach unten bzw. gegeneinander, nie feste Wartezeiten.
- **`map.spec.ts`** — Karte „Wurzeln nach Jahr“ je Rolle und auf dem Telefon,
  Zeitreise (Regler per Tastatur und Eingabe, Jahr in der Adresse, Liste,
  Abspielen/Pause/Weiter, „Bewegung reduzieren“, Tippflächen); „Andere
  Person …“ wechselt die Bezugsperson auch für den Baum, altes Lesezeichen
  `?person=` als einmalige Ansicht; Rechenzeit in der Fußzeile nur für
  Administratoren.
- **`mcp-http.spec.ts`** — `/api/mcp` nur über HTTP mit den festen
  Testschlüsseln (401/403/200, Werkzeuglisten, Sitzungs-Cookie meldet nicht
  an).
- **`mobile.spec.ts`** — Telefonbreite: kein waagerechtes Scrollen,
  erreichbare Navigation, ausreichend große Schrift in Eingabefeldern;
  Fußzeile am unteren Rand einer kurzen Seite (Bestätigungsseite
  `/login/email` — die Anmeldeseite ist mit E-Mail-Link und Dev-Login länger
  als ein Telefon).
- **`neuigkeiten.spec.ts`** — Link „Neuigkeiten“ in der Fußzeile, Seite mit
  allen Releases, kein Fenster für Mock-Benutzer, ohne Anmeldung weder Link
  noch Seite; `PUT /api/me/release-seen` (401, 400 bei unbekannter Kennung
  und fremden Feldern).
- **`kinship.spec.ts`** — „Wie sind wir verwandt?“: Einstieg von
  Personenseite und Recherche, Auswahl über die Suche, Sätze in beide
  Richtungen, Zeichnung mit verlinkten Karten, Verbindung nur über
  gesperrte Personen: derselbe Hinweis wie auf der Personenseite, keine
  Zeichnung, nichts Gesperrtes im Seitenquelltext, Kontexthilfe; Tauschen,
  nicht sichtbare Auswahl, dieselbe Person, keine Verbindung, Administrator
  sieht die Verbindung, 390 px und axe hell/dunkel.
- **`navigation.spec.ts`** — Navigation und Untermenü „Verwaltung“ je Rolle
  und Breite.
- **`pwa.spec.ts`** — installierbare App ([pwa.md](pwa.md)): Manifest,
  Symbole, `/sw.js` und Offline-Seite ohne Anmeldung; Worker steuert die
  Seiten, im Cache nur die Offline-Seite (auch nach dem Abmelden einer
  eigenen Sitzung); offline die Offline-Seite; Installationshinweis
  (nachgestelltes `beforeinstallprompt`, „Nicht mehr zeigen“, iPhone);
  installierte App auf dem Telefon mit sicheren Bereichen über das
  DevTools-Protokoll (nur Chromium; `display-mode` per `matchMedia`
  nachgestellt). Alle anderen Specs laufen mit aktivem Service Worker
  (Playwright-Standard) — er fasst nur Seitenaufrufe an.
- **`notifications.spec.ts`** — Seite „Benachrichtigungen“
  ([benachrichtigungen.md](benachrichtigungen.md)): Menü, Kontexthilfe,
  Zustände aus / iPhone im Browser / blockiert / nicht unterstützt;
  Push-Nachricht über das DevTools-Protokoll
  (`ServiceWorker.deliverPushMessage`, nur Chromium) → Mitteilung mit
  Titel, Text und Ziel.
- **`people-list.spec.ts`** — Personenliste: Suche, Familienfilter,
  Sortierung, Seiten, Zählung; Seite jenseits des Endes behält den Ortsfilter.
- **`permissions.spec.ts`** — keine Information über fremde Familien, weder
  im Text noch im ausgelieferten HTML, über direkte Adressen oder die API.
- **`person-aside.spec.ts`** — linke Spalte der Personenseite: Zeile
  „Familie“ bei 1440 × 800 ohne Scrollen sichtbar, Sprung per Tastatur zu
  Partner und Kindern, Knöpfe nicht darunter verdeckt; auf dem Telefon nicht
  haftend.
- **`person-families.spec.ts`** — letzte bearbeitbare Familie lässt sich
  nicht abwählen (nichts wird gespeichert).
- **`quality.spec.ts`** — Barrierefreiheit (axe) und Telefonbreite quer über
  die Seiten.
- **`reference.spec.ts`** — Bezugsperson und Ahnenlinien, keine
  Durchsickerung, Telefon; eine Bezugsperson für alles: im Baum gewählt →
  Mitte, Karte, Lebensweg, Fortschritt, Ringe und Druckseite zeigen
  dieselbe, „zurück zu mir“ überall; ohne eigene Person im Baum wählen.
- **`research.spec.ts`** — Recherche-Seite als Admin und Betrachter.
- **`rings.spec.ts`** — Ansicht „Ringe“ der Baumseite: wählbar, Flächen mit
  Namen und Verwandtschaftsstufe, „Nicht freigegeben“ ohne Angaben und ohne
  alles dahinter, Auswahl mit „Zur Person“ und „In die Mitte“, Tiefe,
  Färbung, Tastatur, Quelltext ohne fremde Namen/Kennungen, „Person nicht
  gefunden“, 390 px mit Tippflächen und Vollbild, axe. Richtung
  „Nachfahren“: Umschalter hin und zurück, Flächen und Begriffe, Auswahl,
  „In die Mitte“ mit Richtung, Färbung, Tiefe, Tastatur, gesperrter
  Nachkomme samt Quelltext, dunkel auf 390 px.
- **`rings-print.spec.ts`** — Druckansicht der Ringe: Knopf „Drucken“ mit
  denselben Einstellungen, Seite ohne Navigation und Fußzeile, Einstellungen
  ändern Vorschau und Adresse, Druck-Medienemulation (Einstellzeile weg,
  Blatt weiß, auch im dunklen Schema), PDF mit genau einer Seite im
  gewählten Format, SVG-Download unter der CSP, Betrachter mit „nicht
  freigegeben“ ohne fremde Namen und Kennungen, gesperrte Mitte, nicht
  angemeldet, 390 px, axe.
- **`roots.spec.ts`** — Abschnitt „Wurzeln“ der Personenseite: Legende und
  Prozente, „Nicht freigegeben“, Umschalten Land/Region und Generation,
  kein Abschnitt ohne Eltern, Schnittstelle (400/404, keine Kennungen),
  390 px ohne Querscrollen, axe.
- **`suche.spec.ts`** — Suche mit echtem Modell (lokal `data/models`):
  stößt als Admin den Abgleich an und wartet, bis alles eingebettet ist;
  Menüpunkt, leerer Zustand, wörtlicher Treffer mit Hervorhebung und Link,
  Filter „Quellen“, sinngemäßer Treffer ohne gemeinsames Wort, Rechte für
  Betrachter, Benutzer ohne Familie und Admin, Karte „Suchindex“.
- **`sources-list.spec.ts`** — Quellenliste: eine Seite jenseits des Endes
  zeigt die letzte Seite mit Einträgen.
- **`progress.spec.ts`** — Seite „Forschungs-Fortschritt“: Einstiege von
  Recherche und Startseite, Hinweis ohne Bezugsperson, Balken mit Zahlen
  je Generation und Linie, Vorschläge verlinken auf Personenseiten, Tiefe
  wählbar (Adresse), Bezugsperson über die Leiste wählen und „aufheben“,
  altes Lesezeichen `?person=` als einmalige Ansicht, eingeschränkter Benutzer (eigene Person,
  „nicht freigegeben“, keine fremden Namen), 390 px hell/dunkel ohne
  Querscrollen mit Tippflächen ≥ 44 px, axe.
- **`records.spec.ts`** — Seite „Rekorde“: Einstieg von der Startseite,
  alle Karten mit Zählsatz und Grundlage, Bestwerte mit verlinkten
  Personen, Hilfe-Link, Verweise Statistik ↔ Rekorde mit Familie, Filter in
  der Adresse, Betrachter sieht nur sichtbare Personen (keine fremden
  Namen, fremde Familie gibt nichts frei), ohne Familie nur Hinweis, 390 px
  hell/dunkel ohne Querscrollen mit 44-px-Tippflächen, axe; die verlinkten
  Personenseiten werden nicht vorab geladen.
- **`statistics.spec.ts`** — Seite „Statistik“: alle Karten mit Grundlage,
  Hilfe-Link, Umschalter Land/Region und Familienfilter in der Adresse,
  Betrachter sieht kleinere Zahlen (fremde Familie in der Adresse gibt
  nichts frei), ohne Familie nur Hinweis, 390 px hell/dunkel ohne
  Querscrollen, axe.
- **`timestamps.spec.ts`** — letzte Anmeldung in der Benutzerverwaltung in zwei
  fremden Zeitzonen, ohne Hydration-Fehler.
- **`today.spec.ts`** — Startseite „Heute in der Familie“, unabhängig vom
  echten Datum (Tag per `?datum=`, Erwartung mit `lib/today.ts` über den
  Mock-Datensatz): Karte „Geburtstage“ zuerst (Reihenfolge der Karten,
  Tag markiert, nicht doppelt in der Tageskarte, Rest unter „Weitere
  Geburtstage“, leeres Fenster mit Satz), Sätze, verlinkte Personen, runde
  Einträge, „Weitere … anzeigen“, Tag blättern und zurück zu heute, Einstieg und Logo,
  Betrachter ohne fremde Namen, leerer Tag mit nächstem Jahrestag, ohne
  Familie nur Hinweis, 390 px hell/dunkel mit Tippflächen, axe.
- **`tree-focus.spec.ts`** — Fokus-Ansicht ab fester Person, Startperson;
  der Fokus wird nicht gemerkt (kein Cookie `tree-focus`).
- **`tree-whole.spec.ts`** — Gesamtansichten Generationen und Zeitstrahl,
  darin geschätzte Lage und Band „Ohne Datum“.

### Ändernde Tests (`e2e/write/`, Dateien parallel, Tests einer Datei seriell)

Alle Dateien laufen im Modus `serial`; eigene Datensätze heißen „E2E …“ und
werden am Ende entfernt (Audit-Einträge, Pakete und Importläufe bleiben bis
zum nächsten Setup).

- **`admin.spec.ts`** — Benutzer einladen, Rolle ändern, sperren, Familie
  anlegen, Sichtbarkeit beim Eingeladenen prüfen.
- **`ai-access.spec.ts`** — KI-Recht vergeben/entziehen, Schlüssel anlegen
  (einmal sichtbar), Herabsetzen, Widerrufen.
- **`attached-media.spec.ts`** — Bilder an Ereignissen, Quellen und Belegen
  hochladen, verknüpfen, entfernen; Betrachter- und Telefonsicht.
- **`changelog.spec.ts`** — Änderungsabschnitt der Personenseite (auch
  Feldwerte zu einer inzwischen gelöschten Person je nach Familie) und
  Admin-Übersicht mit einem KI-Paket.
- **`connect.spec.ts`** — „Importe verbinden“ als Admin bis zum Folge-
  Abgleich; Bearbeiter sieht die Seite nicht.
- **`deceased.spec.ts`** — Häkchen „verstorben“ im Personenformular:
  ohne Datum und Ort anhaken → „1925 – ? · verstorben“ und „Datum und Ort
  unbekannt“; mit Sterbeort bzw. -datum angehakt und gesperrt; ohne
  Sterbeangabe wieder abwählbar.
- **`dates.spec.ts`** — ungenaue Daten über das Formular eingeben, prüfen,
  anzeigen, zurück ins Formular.
- **`email-login.spec.ts`** — Anmeldung per E-Mail-Link über den
  Test-Briefkasten (`<Mock-Medienordner>/mail-outbox`) mit eigens
  eingeladenen Benutzern und je Test eigener Absender-Adresse
  (X-Forwarded-For): anfordern, Mailtext, Vorab-Abruf verbraucht nichts,
  `GET /api/auth/callback/nodemailer` leitet nur auf die Bestätigung,
  „Jetzt anmelden“, zweiter Versuch → „gilt nicht mehr“; unbekannt/gesperrt
  gleiche Antwort ohne Mail; Drosselung (3 je Adresse); unvollständiger
  Link; Telefon im dunklen Farbschema mit axe.
- **`duplicate-banner.spec.ts`** — Dubletten-Hinweis mit eigenen Datensätzen,
  Begrenzung, „kein Duplikat“.
- **`favorites.spec.ts`** — Favoriten des Betrachters: Stern auf der
  Personenseite und in der Liste, Filter „Nur Favoriten“, nur eigene
  (Bearbeiter sieht sie nicht), Stern an der Baumkarte und in der Legende,
  „Geburtstage deiner Favoriten“ an einem Geburtstag, Schnittstelle (404
  für Gesperrtes, 400 für fremde Felder), Tippfläche bei 390 px, axe;
  entfernt seine Favoriten am Anfang und am Ende.
- **`gedcom-import.spec.ts`** — GEDCOM-Import und -Export über die Oberfläche
  mit im Test erzeugten Dateien, Wiederholungsimport, Rechte, kein Abruf nach
  außen ohne Foto-Haken.
- **`genealogy.spec.ts`** — Ereignisse, weitere Namen, Orte, Ehestand auf der
  Personenseite.
- **`import-falscher-baum.spec.ts`** — Vorschau mit falsch gewähltem Baum:
  Warnung mit Beispielen, Ausführen gesperrt bis zur Bestätigung (auch 409 vom
  Server), anderer Baum hebt sie auf; Zweifelsfälle entscheiden (Sperre,
  Sprung, Tastatur, „Alle als andere Person“, Ausführen, lange Liste);
  390 und 1440 px, axe.
- **`import-nacharbeiten.spec.ts`** — unterbrochener Import im Verlauf:
  offene Löschungen, „Nacharbeiten fortsetzen“, Ergebnis; 390 und 1440 px, axe.
- **`import-sources.spec.ts`** — Online-Stammbaum-Quellen mit Anbieter und
  Beleg-Link.
- **`import-suggestions.spec.ts`** — Vorschläge beim GEDCOM-Import gegen
  einen früheren Import: Zusammenhang je Klasse, Standard „Neu anlegen“,
  „Alle sicheren auswählen“ und Abwahl, Nachprüfung mit 409 (nichts
  importiert, Auswahl zurückgesetzt), danach verknüpft; 390 px, dunkel, axe.
- **`import.spec.ts`** — Import geänderter Exporte (JSON, ZIP mit Bild) und
  des alten Formats, beschränkt auf eigene Datensätze; große Datei in Stücken
  mit einem verlorenen Stück, Verwerfen beim Wechsel der Datei.
- **`media.spec.ts`** — Bild hochladen, Porträt, ZIP-Export, Löschen und
  Wiederherstellen per Import.
- **`merge-comfort.spec.ts`** — Dialog „Zusammenführen …“, alte Kennung
  (308 für Seite, Stammbaum und API, auch über eine Kette; 409 beim
  Schreiben; 404 bei nicht sichtbarer Zielperson), Folgedubletten mit
  gemeinsamer Vorschau, „Erst die Eltern, dann dieses Paar“.
- **`merge.spec.ts`** — Dubletten zusammenführen als Bearbeiter, „kein
  Duplikat“, sichere Paare, Blockade, Betrachter ohne Zugriff.
- **`person-lifecycle.spec.ts`** — Person anlegen, bearbeiten, Beziehungen,
  Familien, löschen; als Administrator im Personenwähler angelegte Person
  landet in der Familie der Ausgangsperson.
- **`person-conflict.spec.ts`** — zwischen Laden und Speichern des Formulars
  ändert jemand anderes die Person: verschiedene Felder ohne Rückfrage,
  dieselben Felder mit Meldung und Entscheidung je Feld, erneute Änderung.
- **`entry-conflict.spec.ts`** — dasselbe für Ereignis, Beziehung, Quelle,
  weiteren Namen und Beleg: verschiedene Felder, dasselbe Feld mit Entscheidung
  per Tastatur, Speichern ohne Änderung (kein Aufruf), inzwischen gelöscht;
  Bilder des Konfliktkastens (390/1440 px, hell und dunkel) mit axe. Dazu
  Wechsel der Beziehungsart während einer Änderung am Scheidungsdatum.
- **`places.spec.ts`** — Orte zuordnen (nicht zuordenbar, zurücksetzen,
  automatisch, aus Verzeichnis, von Hand, Protokoll), Ortsauswahl im
  Personenformular (auch: nicht übernommen, Meldung auf der Personenseite);
  stellt den Ausgangszustand wieder her.
- **`notifications.spec.ts`** — Benachrichtigungen als Bearbeiter:
  einschalten (Browser-Abo nachgebildet, Erlaubnis echt erteilt), Gerät in
  der Liste „(dieses Gerät)“, Schalter nach Neuladen, Testmitteilung an die
  nicht erreichbare Adresse → Meldung und Fehlerzähler, ausschalten;
  Entfernen aus der Liste schaltet das Gerät aus. Entfernt alle Geräte des
  Bearbeiters vor und nach jedem Test.
- **`settings.spec.ts`** — Einstellungen: Menüpunkt, Ausgangszustand, axe
  hell/dunkel, Adresse des KI-Connectors anlegen (Prüfung am Feld), auf
  „KI-Zugang“ sichtbar, ändern (auch in der Änderungsübersicht), 390 px,
  entfernen stellt den Rückfall her; Betrachter/Bearbeiter ohne Menüpunkt,
  Seite und API. Entfernt den Eintrag vor und nach der Datei.
- **`history.spec.ts`** — Zeitgeschichte verwalten: Menüpunkt,
  Ausgangszustand, axe hell/dunkel, eigenes Ereignis anlegen (Prüfung am
  Feld) und in der Zeitreise sehen, ändern (auch in der
  Änderungsübersicht), mitgelieferten Eintrag aus- und einblenden (Wirkung
  auf die Karte), 390 px, löschen; Betrachter/Bearbeiter ohne Menüpunkt,
  Seite und API. Löscht „E2E …“-Einträge und blendet Ausgeblendetes vor und
  nach der Datei wieder ein.
  Am Ende der Block „Einträge der KI“: legt über
  `/api/mcp` (Schreibschlüssel des Administrators) zwei Einträge an, prüft
  die Verwaltung („von KI“, „ungeprüft“, Begründung, Quelle, Filter „Nur
  unbestätigte“, axe hell/dunkel, 390 px), den Vermerk „von KI, ungeprüft“
  an Zeitstrahl, Zeitreise und Lebenslauf (als Betrachter), Bestätigen
  einzeln und „Alle sichtbaren bestätigen“ mit Rückfrage, danach kein
  Vermerk mehr. Bewusst in derselben (seriellen) Datei, weil „löschen“
  eine leere Liste erwartet. Eigene Titel „KI-Test …“ ohne „E2E“ (die
  Karten oben werden per `hasText: "E2E "` gezählt, und Playwright ignoriert
  dabei das Leerzeichen am Rand); räumt vor und nach dem Block auf.
- **`history.spec.ts`, Block „Geltungsbereich“** (am Ende derselben seriellen Datei, weil die Änderungsübersicht nach Position prüft) — in der Verwaltung Land und
  Region wählen, Schnellwahl, entfernen, „Gilt für“ der mitgelieferten;
  Zeitreise (passendes vorn, anderes eingeklappt) und Lebenslauf (passendes
  vorn mit Region, anderes unter „Andere Gegenden“); zurück auf „Überall“;
  390 px dunkel mit Tippflächen und axe. Eigene Einträge „Gebietstest …“
  (ohne „E2E“, weil die Karten oben per Text „E2E“ gezählt werden), vor und
  nach dem Block gelöscht.
- **`reference.spec.ts`** — „Das bin ich“ setzen und aufheben, selbst und
  durch den Admin.
- **`sources.spec.ts`** — Quelle anlegen, zitieren, Beleg ändern/entfernen,
  Scan-Auswahl, Quelle löschen.
- **`whats-new.spec.ts`** — Fenster „Was ist neu?“ mit einem eigenen
  eingeladenen Benutzer (die Mock-Benutzer bleiben unberührt): nach der
  Einladung keins, nach zurückgesetzter Lesemarke mit den Releases seither,
  Fokus, axe, Escape speichert, höchstens drei plus Hinweis, „Alle
  Neuigkeiten“, Telefonbreite.

---

## 10. Bekannte Flakes und Stolperfallen

- **Hydration-Fehler (React #418) beim Laden — behoben.** Früher
  scheiterte in wenigen Prozent der Seitenaufrufe die Hydration (`/people`,
  `/sources`, `/map`, `/tree`, `/login` …), obwohl der Server dasselbe HTML
  lieferte; auf Seiten mit `loading.tsx` folgten Seitenfehler „Cannot read
  properties of null (reading 'parentNode')“. Ursache ist ein Fehler im
  React, das Next.js 15.5 mitbringt (facebook/react#35210): Kommen Teile
  einer Seite als später gesendete RSC-Daten, hält die Hydration an einem
  Element an und setzt später dort wieder auf — dabei stand der Zeiger auf
  das nächste DOM-Element schon eine Ebene tiefer. Behoben in React 19.3
  (#35494); bis dahin spielt der Webpack-Loader
  `lib/next-patches/react-hydration-replay-fix.cjs` (Regel in
  `next.config.mjs`, nur die Client-Dateien von
  `next/dist/compiled/react-dom`) dieselbe Korrektur zurück. Passt die
  Stelle nach einer Next-Aktualisierung nicht mehr, bricht der Build mit
  klarer Meldung ab; enthält React die Korrektur selbst, bleibt die Datei
  unverändert und `tests/react-hydration-replay-fix.test.ts` meldet, dass
  Loader, Regel und Test entfallen können.
  Messen: `scripts/hydration-rate.mjs` lädt Seiten gegen einen laufenden
  `mock:start` in mehreren Tabs und zählt #418; `--gap=50` streckt das
  Streaming über einen Zwischenserver und löst den Wettlauf gezielt aus
  (ohne Korrektur 13 von 240 Aufrufen, mit Korrektur 0 von 720). Die Wache
  in `fixtures.ts` wertet #418 seither immer als Testfehler.
- **Nur mit `--dev`: Dev-Server unter Last** — er wächst auf mehrere GB,
  verwirft übersetzte Seiten, und die erste Übersetzung einer Route reißt
  Zeitgrenzen. Dann vor einem Gesamtlauf neu starten, zwischen read und
  write neu starten, und während des Laufs nichts ändern (sonst übersetzt
  er neu). Der Produktions-Build (Standard) hat beides nicht: nichts wird
  nachübersetzt, der Server bleibt klein, zwischen read und write ist kein
  Neustart nötig, und Dateiänderungen während des Laufs wirken erst nach
  dem nächsten Build.
- **Klick auf einen Link, Adresse wechselt erst nach vielen Sekunden** —
  Next.js lädt jeden sichtbaren `<Link>` vorab. Auf Seiten mit Dutzenden
  Links stehen diese Anfragen bei ausgelastetem Server vor den Skripten der
  angeklickten Seite (der Browser öffnet nur sechs Verbindungen), und die
  Adresse wechselt erst, wenn alles geladen ist. So scheiterte
  `records.spec.ts` nach dem Klick auf einen Namen; die Personen-Links der
  Rekorde und der Startseite haben deshalb `prefetch={false}`. Im Trace erkennbar an vielen
  Anfragen mit Kopfzeile `next-router-prefetch` nach dem Klick.
- **`getNotifications()` nicht in einer Warteschleife abfragen** — fällt eine
  Abfrage in die Anzeige der Mitteilung, verschwindet diese in Chromium. Auf
  das Ende von `showNotification` im Worker warten, dann einmal abfragen
  (`e2e/read/notifications.spec.ts`).
- **Veralteter Build** — `scripts/e2e.mjs` baut neu, wenn Quellen jünger
  sind; läuft auf dem Port aber schon ein Server, wird der mitbenutzt, auch
  wenn er einen älteren Stand zeigt. Nach Änderungen also einen von Hand
  gestarteten `mock:start` beenden.
- **Mehr als 2 Worker für `write`** sind nicht schneller (die längste Datei
  bestimmt die Dauer) und treffen öfter auf fremde „E2E …“-Datensätze in
  Zählungen; `serial`-Dateien überspringen nach einem Fehler den Rest der
  Datei.
- **Lesende Tests nach ändernden** brauchen ein neues Setup (Zählungen).
  Beim Sharding nur einmal Setup, dann jeden Teil mit `--skip-setup`.
- **Sperre nach Fehlversuchen** am MCP-Endpunkt: `mcp-http.spec` schickt
  abgelehnte Anfragen mit zufälliger `X-Forwarded-For`-Adresse, damit
  wiederholte Läufe gegen denselben Server nicht gesperrt werden.
- **Worktrees mit eigener Mock-Datenbank** — `tests/mcp.db.test.ts` liest den
  Namen der Mock-Datenbank aus der Testumgebung (`vitest.config.ts`) und
  läuft deshalb auch mit `MOCK_DATABASE_URL=…/familytree_<paket>_mock`.
- **Vitest kurz nach den ändernden E2E-Tests** — `e2e/write/history.spec.ts`
  lässt ein mit `begin_change_set` geöffnetes KI-Paket zurück; innerhalb des
  Bündelungsfensters hängt sich `tests/places-ai.db.test.ts` daran an und
  scheitert am Pakettitel. Abhilfe: vorher `npm run mock:setup`.
- **Windows** — `prisma generate` scheitert mit EPERM, solange ein
  Dev-Server die Engine geladen hat. Nach `npm install` mit neueren
  npm-Versionen einmal `npx prisma generate` ausführen.
- **`npx prisma db push` ohne Mock-Skript** trifft die normale
  Dev-Datenbank (`DATABASE_URL`), nicht die Mock-Datenbank.
- **Abgebrochene Läufe** können „E2E …“-Datensätze zurücklassen; das nächste
  Setup baut die Mock-Daten ohnehin neu auf.
