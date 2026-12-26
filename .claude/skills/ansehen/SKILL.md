---
name: ansehen
description: Seiten des aktuellen Worktrees (oder Hauptrepos) angemeldet in mehreren Breiten fotografieren und seitlichen Überlauf, CSP-Verstöße sowie Konsolenfehler melden, um Oberflächen-Änderungen zu prüfen.
---

# Seiten ansehen

Werte in spitzen Klammern stehen in `.claude/skills/projekt.json` (Felder
im README der Skills-Vorlage), z. B. `<ansehen.anmeldung.seite>` = Feld
`anmeldung.seite` im Abschnitt `ansehen`.

Im Worktree oder im Hauptrepo aufrufen (braucht `.env`, laufende
Datenbank und `node_modules`):

```powershell
node .claude/skills/ansehen/ansehen.mjs / /einstellungen [--dunkel] [--streng] [--als <name>] [--breiten 1920,2560]
```

- Pfade beginnen mit `/`; Abfrageteil erlaubt (`/suche?q=test`).
- `--dunkel`: Bilder im Dunkelmodus (System-Einstellung dunkel).
- `--streng`: CSP-Verstöße und Konsolenfehler sind `FEHLER` (Exit 1)
  statt `WARNUNG`.
- `--als <name>`: statt der Entwicklungs-Anmeldung die weitere Anmeldung
  `<ansehen.anmeldungen.NAME>` (etwa eine zweite Rolle wie Mieter oder
  Kunde). Bildnamen tragen dann den Namen: `start_390_<name>.png`.
- `--breiten <liste>`: Fensterbreiten in px für diesen Lauf statt
  `<ansehen.breiten>` (ohne beides 390, 900 und 1440).

Ablauf: Server mit `<ansehen.server>` auf dem Port der `.env` (erste
vorhandene Variable aus `<ports.variablen>`, sonst `<ports.hauptrepo>`),
Warten auf `<ansehen.gesundheit>`, auf `<ansehen.anmeldung.seite>` den Knopf
`<ansehen.anmeldung.knopf>` klicken (vorher, falls konfiguriert, das Feld
`<ansehen.anmeldung.feld>` füllen), je Seite ein Bild je Breite
(ganze Seite) nach `.agent-bilder/` (ignoriert), dann wird der Server
samt Kindprozessen beendet — auch bei Fehlern. Erster Start übersetzt die
Seiten, 1–3 Minuten sind normal.

Mit `--als <name>` gilt statt `<ansehen.anmeldung>` der Eintrag
`<ansehen.anmeldungen.NAME>` (optionaler Abschnitt in `projekt.json`):

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `seite` | ja | Anmeldeseite, beginnt mit `/` |
| `knopf` | ja | Beschriftung des Knopfs; genaue Übereinstimmung geht vor Teiltreffer |
| `felder` | nein | Liste `{ "beschriftung", "wert" }` oder `{ "beschriftung", "wertAusEnv" }`, je genau eines; `wert` nur für Zugangsdaten der Entwicklung |
| `vorbereitung` | nein | Befehl (`node` oder `npm` wie `<ansehen.server>`), läuft vor dem Serverstart mit derselben Umgebung (`.env`, `<ansehen.serverEnv>`); etwa ein Skript, das das Konto für die Entwicklung anlegt oder sein Passwort zurücksetzt. Exit ≠ 0 bricht ab |
| `hinweis` | nein | erscheint in Fehlermeldungen zur Anmeldung |

Der Name ist klein (`[a-z][a-z0-9-]*`, höchstens 20 Zeichen). Abgelehnt
gilt die Anmeldung bei Umleitung mit `?fehler`/`?error` oder einer
Fehlermeldung (`role="alert"`) im Formular; deren Text steht in der Meldung.

Ausgabe: je Schritt bzw. Seite eine Zeile `ok`/`WARNUNG`/`FEHLER`, am Ende
die Liste der Bilddateien. Die Bilder mit dem Read-Werkzeug ansehen. Ist der
Inhalt einer Seite breiter als das Fenster (`scrollWidth`), wird ihre Zeile zur
`WARNUNG` „läuft seitlich über“ mit den betroffenen Breiten; landet der
Aufruf auf einer anderen Seite, zur `WARNUNG` „umgeleitet auf …“ (so etwa die
Anmeldeseite, die man angemeldet nicht zu sehen bekommt). Nach
jeder Seite eine Zeile `Browser <pfad>` mit der Zahl der CSP-Verstöße
(Ereignis `securitypolicyviolation`) und Konsolenfehler (`console.error`,
Seitenfehler) über alle Breiten: `ok` ohne, sonst `WARNUNG` (mit
`--streng` `FEHLER`). Die einzelnen Meldungen stehen in `.agent-run.log`
(Suche nach `--- Browser`).

Fehler:

- „Ungültiger Seitenpfad C:/…“ — Git Bash hat `/` in einen Windows-Pfad
  übersetzt: aus PowerShell aufrufen oder `MSYS_NO_PATHCONV=1` voranstellen.
- „Port belegt“ — ein Server dieses Worktrees läuft noch (beenden).
- „Chromium fehlt“ — einmal `npx playwright install chromium`.
- „Kein Knopf …“ — die Entwicklungs-Anmeldung ist nicht aktiv; Hinweis
  `<ansehen.anmeldung.hinweis>` steht in der Meldung.
- „Keine Anmeldung „…“ in projekt.json“ — `--als` nennt einen Namen, den
  es unter `<ansehen.anmeldungen>` nicht gibt (die vorhandenen stehen dabei).
- „Vorbereitung … FEHLER“ — Ausgabe des Vorbereitungsschritts in
  `.agent-run.log`.
- HTTP ≥ 400 oder Umleitung zur Anmeldeseite meldet die Seite als `FEHLER`,
  das Bild entsteht trotzdem. Server-Ausgabe steht in `.agent-run.log`.
