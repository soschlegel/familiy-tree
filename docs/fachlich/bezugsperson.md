# Bezugsperson

Jeder Benutzer kann sich eine Person zuordnen („das bin ich“): auf der
Personenseite mit **„Das bin ich“** (nur für Personen, die er sehen darf),
oder ein Administrator tut es in der Benutzerverwaltung („Person:
zuordnen“). Gespeichert in `User.personId` (Migration
`20261122000001_bezugsperson`, `ON DELETE SET NULL`; beim Zusammenführen
wandert der Verweis auf die bleibende Person).

Es gibt **eine einzige Bezugsperson**, und sie gilt überall gleich: im Baum
(Fokus, Generationen, Zeitstrahl, Ringe, Druckseite), auf der Karte (samt
Lebensweg), im Forschungs-Fortschritt und auf den Personenseiten.
Daneben lässt sich **eine andere Person** als Bezugsperson wählen — etwa im
Gespräch mit dem Sohn, um alles aus seiner Sicht zu zeigen, oder ganz ohne
eigene Person:

- **Leiste „Bezugsperson“** oben auf Baum, Karte und Fortschritt
  ([ReferenceBar](../komponenten/oberflaeche-komponenten.md#componentsreferencebartsx)):
  „Bezugsperson: <Name> (ich)“ bzw. „Sicht von: <Name> · zurück zu mir“ (ohne
  eigene Person „aufheben“), ohne Bezugsperson „Bezugsperson: keine“, dazu
  **„Andere Person …“** (ohne Bezugsperson „Person wählen …“) mit Suchfeld.
  Die Wahl wird gemerkt und gilt sofort überall; im Baum rückt die neue
  Bezugsperson in die Mitte. Wer seine eigene Person wählt, ist wieder bei
  sich.
- **„Baum aus dieser Sicht“** auf einer Personenseite bzw. `/tree?bezug=<id>`
  (auch `/people/<id>?bezug=<id>`) — gleichwertig zur Wahl in der Leiste.

Der Browser merkt die Wahl im Cookie `tree-bezug` (ein Jahr; auf einem
anderen Gerät gilt wieder die eigene Person). „zurück zu mir“ löscht es und
setzt damit überall zurück, `?bezug=ich` ebenso. Vorrang: Adresse vor Cookie
vor eigener Person.

**Einmalige Ansicht per Adresse:** Karte, Lebensweg und Fortschritt
verstehen weiter `?person=<id>` — für alte Lesezeichen und für „Lebensweg
auf der Karte“ auf der Personenseite (der Lebensweg *dieser* Person, nicht
der Bezugsperson). Das ändert die Bezugsperson nicht; die Leiste sagt
stattdessen „Nur hier: <Name> · als Bezugsperson übernehmen · zurück zur
Bezugsperson“. Betriebsart- und Tiefenwechsel behalten die einmalige
Person, „Andere Person …“ und „als Bezugsperson übernehmen“ setzen die
Bezugsperson und entfernen `person` aus der Adresse. Eine unbekannte oder
gesperrte `?person=` wird still durch die Bezugsperson ersetzt — dann gibt
es auch keinen Hinweis „Nur hier“ (Regel `oneOffPerson` in
[lib/reference.ts](../../lib/reference.ts)).

Früher hatten Karte und Fortschritt eine eigene „Ausgangsperson“ und der Baum
merkte sich die zuletzt fokussierte Person (Cookie `tree-focus`); beides
entfällt — siehe [Fokus-Ansicht](fokus-ansicht.md).

- **Baum** (Fokus, Generationen, Zeitstrahl; die Ringe benennen die
  Verwandtschaft zur Person in ihrer Mitte) — unter jeder Karte der Verwandtschaftsgrad
  zur Bezugsperson („Urgroßvater väterlicherseits“, „Cousine 1. Grades,
  eine Generation darüber“, „Schwägerin“, „angeheirateter Onkel …“), auch für
  Screenreader. Die Bezugsperson selbst ist gestrichelt umrandet und trägt
  „Bezugsperson“ bzw. „ich · Bezugsperson“. Ohne `focus` steht sie im
  Mittelpunkt (Fokus-Ansicht, Ringe, Druckseite; der ganze Baum ist auf sie
  zentriert).
- **Linien** (Schalter in der Werkzeugleiste, im Cookie `tree-lines` gemerkt)
  — Vorfahren nach den vier Großeltern getönt, wie bei MyHeritage: väterlich
  Blau (Vater des Vaters, „VV“) und Grün („VM“), mütterlich Rot („MV“) und
  Gelb („MM“). Nie nur Farbe: jede Karte trägt zusätzlich Streifen und
  Kurzzeichen, die Legende nennt die vier Großeltern. Vater und Mutter
  gehören zu beiden Linien ihrer Seite, Vorfahren mit Ahnenschwund zu
  mehreren; alle anderen bleiben neutral. Auch die **Verbindungen** der
  Ahnenketten sind farbig (`edgeLine` in [lib/reference.ts](../../lib/reference.ts)):
  eine Eltern-Kind-Linie bekommt die Farbe, wenn Eltern- und Kindseite genau
  eine Linie gemeinsam haben; Verbindungen zu Vater/Mutter/Bezugsperson
  (mehrere Linien) und zu Seitenverwandten bleiben grau, das Strichmuster der
  Elternschaftsart bleibt. Farben als CSS-Variablen (`--line-ff` …) in
  [app/globals.css](../../app/globals.css), je eigene Werte für das dunkle
  Farbschema.
- **Personenseite** — „Für dich (…) ist X: Großonkel väterlicherseits“, dazu
  „Das bin ich“, „Baum aus dieser Sicht“ und „Wie sind wir verwandt?“
  (Seite `/kinship` mit dieser Person und der Bezugsperson; sie rechnet
  ebenso streng nur über sichtbare Personen und sagt für jedes Paar
  dasselbe wie Baumkarte und Personenseite, siehe
  [dienste.md](../komponenten/dienste.md#libserviceskinship-viewts)).

**Berechnung** ([lib/reference.ts](../../lib/reference.ts)): ein Durchgang von der
Bezugsperson aus statt einer Abfrage je Paar — erst ihre Vorfahren
(`ancestorDistances`), dann von allen Vorfahren gleichzeitig abwärts,
geordnet nach (Abstand gesamt, Abstand hinauf); das ergibt für jede Person
den nächsten gemeinsamen Vorfahren wie `findBloodRelation`, samt Halb-,
Adoptiv- und väterlicher-/mütterlicherseits. Wer nicht blutsverwandt ist,
bekommt den Begriff des kürzesten Wegs über Eltern- und Partnerkanten
(`describePath`, dieselben Wege wie `shortestPath`); passt kein Begriff,
bleibt die Karte ohne Angabe. `tests/reference.test.ts` vergleicht das
Ergebnis für alle Paare der Mock-Daten und erzeugter Bäume mit
`kinshipInGraph`. Linien: Vater/Mutter (leiblich vor adoptiv, je
Geschlecht), deren Eltern als die vier Großeltern, und deren Vorfahren.
Gemessen: rund 1 ms auf den Mock-Daten, rund 50 ms für 10 000 erzeugte
Personen mit 23 000 Kanten.

**Datenschutz**: gerechnet wird nur auf dem Graphen der Personen, die der
Benutzer sehen darf (Kanten zwischen zwei sichtbaren Personen,
`visibleIndex` in [lib/services/reference.ts](../../lib/services/reference.ts)).
Gesperrte Platzhalter bekommen keine Angabe und keine Linie, kein Weg führt
über sie (ein sichtbarer Urgroßvater hinter einem gesperrten Großvater bleibt
ohne Bezeichnung), eine gesperrte Person kann nicht Bezugsperson sein
(unbekannt und gesperrt sehen gleich aus), und die Legende nennt nur
sichtbare Großeltern („nicht erfasst“ sonst). Dieselbe Regel gilt für die
Seite „Wie sind wir verwandt?“. Das ist strenger als die MCP-Abfrage
`get_kinship` (unverändert), die Wege durch Platzhalter zulässt. Das Suchfeld
„Andere Person …“ findet nur sichtbare Personen (`/api/persons`), und der
Server prüft die gemerkte Kennung bei jedem Aufruf erneut
(`resolveReference`): wer die Sicht auf die gewählte Person verliert, sieht
wieder die eigene Person.
