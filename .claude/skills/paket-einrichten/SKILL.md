---
name: paket-einrichten
description: Neues Paket anlegen — Worktree, Branch paket/<paket>, eigene .env, eigene Datenbanken, Port, Abhängigkeiten, Migrationen (Projektwerte aus .claude/skills/projekt.json).
---

# Paket einrichten

Werte in spitzen Klammern stehen in `.claude/skills/projekt.json` (Felder
im README der Skills-Vorlage): `<praefix>` (Datenbanken),
`<integrationsbranch>` (Basis der Paketbranches), `<worktreeOrdner>`
(Ordnername neben dem Hauptrepo, `{repo}` = Name des Hauptrepo-Ordners).

Aus dem Hauptrepo oder einem beliebigen Worktree aufrufen:

```powershell
node .claude/skills/paket-einrichten/einrichten.mjs <paket> [--port N]
```

- `<paket>`: `^[a-z][a-z0-9]{1,20}$`, nicht in `<reservierteNamen>` und
  ohne Teil aus `<geschuetzt.namensteile>`.
- `--port`: sonst der erste freie Port ab `<ports.erster>` in Schritten von
  `<ports.schritt>` (auch nicht in der `.env` eines anderen Worktrees
  vergeben; mit `<ports.versatz>` müssen auch Port + Versatz frei sein).

Ablauf: `git fetch` (ohne Netz nur `WARNUNG`), Worktree
`..\<worktreeOrdner>` mit Branch `paket/<paket>` von
`origin/<integrationsbranch>` bzw. dem lokalen `<integrationsbranch>`, falls
es den auf `origin` nicht gibt. `.env` aus der des Hauptrepos; die Variablen
aus `<env>` werden gesetzt (eigene Datenbanken, Port usw.), ein leeres oder
Platzhalter-Geheimnis (`<geheimnis>`) wird ersetzt. Dann `npm ci
--prefer-offline`, die Schritte `<einrichten.vorDatenbanken>`, je Suffix aus
`<datenbank.suffixe>` eine Datenbank `<praefix>_<paket>_<suffix>` im
Container `<datenbank.container>` anlegen, `<einrichten.jeDatenbank>` je
Datenbank (z. B. Migrationen), `<einrichten.nachDatenbanken>` (z. B.
Startdaten), auf Wunsch Chromium für Playwright laden (für `ansehen`). Dauer
1–3 Minuten — im Hintergrund starten.

Ausgabe: je Schritt eine Zeile `ok`/`WARNUNG`/`FEHLER` mit Dauer, am Ende
Pfad, Branch, Datenbanken, Port. Alles Ausführliche steht in
`.agent-run.log` des aufrufenden Worktrees.

Datenbanken legt das Skript mit `pg` an, sonst mit `@prisma/client` — eines
davon muss im `node_modules` des aufrufenden Checkouts oder des Hauptrepos
liegen (Prisma mit erzeugtem Client, `prisma generate`).

Fehler:

- Bei „Vorbedingungen“ ist nichts angelegt (Worktree, Branch, Datenbank
  oder Port schon vergeben, Datenbank nicht erreichbar) — Ursache beheben
  oder anderen Namen bzw. `--port` wählen.
- Später: Ausschnitt und Log lesen, dann mit
  `paket-abschliessen <paket> --verwerfen` aufräumen und neu einrichten.
