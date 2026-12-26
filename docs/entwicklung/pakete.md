# Arbeiten in Paketen (Worktrees)

Jedes Paket bekommt einen eigenen Git-Worktree, einen Branch
`paket/<paket>`, eine eigene Mock-Datenbank und einen eigenen Port. Das
erledigen die Paket-Skills; technische Beschreibung:
[paket-skills.md](../komponenten/paket-skills.md), Einzelheiten je Skill in
`.claude/skills/<skill>/SKILL.md`.

Voraussetzungen: Postgres läuft (`docker compose -f docker-compose.dev.yml up
-d`), das Hauptrepo hat eine `.env` und nach `npm ci` ein `npx prisma
generate`.

```powershell
# aus dem Hauptrepo oder einem anderen Worktree
node .claude/skills/paket-einrichten/einrichten.mjs <paket> [--port 3130]

# im Worktree des Pakets
node .claude/skills/paket-pruefen/pruefen.mjs [--nur tests/xyz.test.ts]
node .claude/skills/ansehen/ansehen.mjs / /people [--dunkel] [--breiten 390,1920]

# wieder aus dem Hauptrepo, nach dem Zusammenführen
node .claude/skills/paket-abschliessen/abschliessen.mjs <paket> --trocken
node .claude/skills/paket-abschliessen/abschliessen.mjs <paket>
```

- Paketnamen sind klein und ohne Trenner (`bildupload`, nicht `bild-upload`).
- `paket-einrichten` schreibt `MOCK_DATABASE_URL` und `MOCK_PORT` in die
  `.env` des Worktrees; `npm run dev:mock`, `npm run test:e2e` und `ansehen`
  nehmen sie von dort. Ein `$env:MOCK_PORT` in der Shell geht vor.
- Der Branch zweigt von `origin/optimierung` ab. Hat das lokale
  `optimierung` neuere, noch nicht gepushte Commits, im neuen Worktree
  `git merge optimierung` nachholen.
- `ansehen` in Git Bash mit `MSYS_NO_PATHCONV=1` aufrufen, sonst wird aus
  `/` ein Windows-Pfad. `/login` leitet angemeldet auf die Startseite um; der
  Skill meldet das als `WARNUNG`.
- Die Bilder von `ansehen` liegen in `.agent-bilder/`, das Protokoll aller
  Skills in `.agent-run.log` (beides nicht im Git).
