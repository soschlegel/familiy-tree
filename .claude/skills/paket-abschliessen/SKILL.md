---
name: paket-abschliessen
description: Fertiges oder verworfenes Paket aufräumen — Prozesse, Worktree, Branch paket/<paket> und Datenbanken <praefix>_<paket>_* entfernen (Präfix aus .claude/skills/projekt.json).
---

# Paket abschließen

Werte in spitzen Klammern stehen in `.claude/skills/projekt.json` (Felder
im README der Skills-Vorlage): `<praefix>` (Datenbanken),
`<integrationsbranch>` (Ziel der Paketbranches), `<worktreeOrdner>`.

Aus dem Hauptrepo oder einem anderen Worktree aufrufen (nie aus dem zu
entfernenden):

```powershell
node .claude/skills/paket-abschliessen/abschliessen.mjs <paket> --trocken
node .claude/skills/paket-abschliessen/abschliessen.mjs <paket> [--verwerfen]
```

Immer erst `--trocken`: zeigt Prozesse, Worktree, Branch und Datenbanken,
ohne etwas zu ändern. Danach ohne `--trocken`:

1. beendet Prozesse, deren Kommandozeile den Worktree-Pfad nennt — nur
   diese, keine ganzen Prozessbäume; nie das Skript selbst und seine
   aufrufende Shell,
2. löscht die Datenbanken des Pakets (`<praefix>_<paket>_*`, je Suffix aus
   `<datenbank.suffixe>`),
3. entfernt den Worktree `<worktreeOrdner>` (auch ein übrig gebliebenes
   Verzeichnis),
4. löscht den lokalen Branch `paket/<paket>`.

Sicherungen: bricht ab bei Commits, die weder in `<integrationsbranch>` noch
in `origin/<integrationsbranch>` (falls vorhanden) stecken, oder bei nicht
eingecheckten Änderungen — außer mit `--verwerfen` (nur auf ausdrückliche
Ansage: die Arbeit ist dann weg). Nie angefasst werden die
Postgres-Systemdatenbanken, `<geschuetzt.datenbanken>`, alles mit einem Teil
aus `<geschuetzt.namensteile>`, das Hauptrepo und andere Branches als
`paket/<paket>`.

Hat das Hauptrepo nicht eingecheckte Änderungen, meldet die Zeile
„Hauptrepo prüfen“ eine `WARNUNG` mit den Dateien (kein Abbruch) — bei
Paketarbeit meist ein Versehen, vor dem Aufräumen klären.

Ausgabe: Plan, dann je Schritt eine Zeile `ok`/`WARNUNG`/`FEHLER`; Details in
`.agent-run.log` des aufrufenden Worktrees. Nach einem Squash-Merge meldet
das Skript die Commits als „nicht in `<integrationsbranch>`“ — prüfen, dann
`--verwerfen`.
