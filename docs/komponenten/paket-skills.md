# Paket-Skills (`.claude/skills/`)

Vier Skripte für die Arbeit in eigenen Git-Worktrees (AGENTS.md, Abschnitt 2),
die KI-Sitzungen als Skills nutzen und die sich ebenso von Hand aufrufen
lassen. Anleitung mit Beispielen:
[docs/entwicklung/pakete.md](../entwicklung/pakete.md). Sie gehören nicht zur
App und nicht ins Image (`.dockerignore`).

## Herkunft: unveränderte Kopie einer Vorlage

Alles unter `.claude/skills/` außer `projekt.json` ist eine **unveränderte
Kopie der gemeinsamen Skills-Vorlage** (eigenes Git-Repository
`skills-vorlage` neben diesem); `VORLAGE_VERSION` nennt die übernommene
Version. Projektwerte stehen nur in `projekt.json`.

- Fehler und Wünsche an den Skripten zuerst in der Vorlage lösen — allgemein,
  als Feld der `projekt.json`, nie als Stammbaum-Konstante im Skript —, dann
  `node <vorlage>/abgleich.mjs <worktree> --uebernehmen`.
- Vor jedem Commit an `.claude/skills/` muss `node <vorlage>/abgleich.mjs
  <worktree>` „keine Abweichung“ melden.
- Die Felder der `projekt.json` erklärt das README der Vorlage. Unbekannte
  oder falsche Felder brechen jeden Skill mit einer Meldung ab.

## Die Skills

| Skill | Zweck | Wichtig |
|---|---|---|
| `paket-einrichten` | Worktree `familiy-tree-<paket>` neben dem Hauptrepo, Branch `paket/<paket>`, eigene `.env`, `npm ci`, `prisma generate`, Datenbank `familytree_<paket>_mock`, `scripts/mock.mjs setup`, Chromium | zweigt von `origin/optimierung` ab (lokal neuere Commits fehlen dann); die `.env` ist die des Hauptrepos mit eigenem `MOCK_DATABASE_URL` und `MOCK_PORT` |
| `paket-pruefen` | `prisma validate`, Typecheck, Lint, Vitest nacheinander, je Schritt eine Zeile | kein Playwright; übersprungene Tests ergeben eine `WARNUNG` |
| `ansehen` | startet `scripts/mock.mjs dev`, meldet sich über den Dev-Login als `admin@example.test` an, fotografiert Seiten in 390, 900, 1440, 1920 und 2560 px (`--breiten` für andere) nach `.agent-bilder/` | meldet seitlichen Überlauf, CSP-Verstöße, Konsolenfehler; beendet den Server auch bei Fehlern |
| `paket-abschliessen` | Prozesse, Worktree, Branch und Datenbanken eines Pakets entfernen | immer erst `--trocken`; bricht bei nicht zusammengeführter Arbeit ab, `--verwerfen` übergeht das |

**Derzeit:** `ansehen` braucht einen laufenden Dev-Server; der antwortet
wegen `instrumentation.ts` mit Fehler 500 (Ursache und Abhilfe:
[UEBERGABE](../../UEBERGABE.md), „Bekannte Fallen dieser Umgebung“). Der Skill
meldet dann nach vier Minuten `FEHLER`.

Gemeinsame Teile in `_gemeinsam/`: `logik.mjs`, `konfiguration.mjs` und
`meldungen.mjs` (rein), `ablauf.mjs` (Prozesse, Git, Datenbank). Ausführliches
steht nach jedem Lauf in `.agent-run.log` des aufrufenden Worktrees.

## Werte des Stammbaums (`projekt.json`)

- **Datenbank:** nur das Suffix `mock` — eine zweite Datenbank braucht ein
  Paket nicht, `DATABASE_URL` zeigt weiter auf die normale Dev-Datenbank. Das
  Projekt hat kein `pg`; die Skills nehmen dann `@prisma/client` und brauchen
  dafür im aufrufenden Checkout oder im Hauptrepo ein `prisma generate`.
- **Nie gelöscht werden** `familytree`, `familytree_mock`, `familytree_test`
  und alles, was nicht `familytree_<paket>_…` heißt.
- **Ports:** Hauptrepo 3100, Pakete ab 3110 in Zehnerschritten bis 3190,
  gelesen aus `MOCK_PORT` der `.env` (`scripts/mock-port.mjs`). `ansehen`
  gibt dem Server den Port zusätzlich als Variable mit, damit ein `MOCK_PORT`
  aus der Shell ihn nicht verschiebt. Einen Port, den ein Worktree nur in der
  Shell gesetzt hat, sieht `paket-einrichten` nur, solange dort ein Server
  läuft.
- **`AUTH_SECRET`:** leer oder „bitte-ersetzen“ wird je Paket durch ein
  zufälliges ersetzt.

## Tests

`.claude/skills/**/*.test.ts` laufen mit `npm test` mit (reine Tests ohne
Datenbank); einer davon prüft die `projekt.json`. ESLint prüft den Ordner
mit; `tsc` nicht, weil seine Muster Ordner mit Punkt am Anfang auslassen.
