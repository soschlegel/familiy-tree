# Neuigkeiten

Was sich im Stammbaum für Anwender geändert hat — die neueste Version
zuerst. Die App zeigt diese Einträge unter „Neuigkeiten“ (Link in der
Fußzeile) und nach einer neuen Version einmal im Fenster „Was ist neu?“.

<!--
Regeln für neue Einträge (AGENTS.md, Abschnitt 3 „Ausrollen“):
- Jedes Release nach main bekommt hier einen neuen Eintrag ganz oben, im
  selben Stand wie die Änderung.
- Überschrift genau so: "## JJJJ-MM-TT.N — Kurztitel". JJJJ-MM-TT ist der
  Tag des Ausrollens, N die laufende Nummer an diesem Tag (1, 2, …).
  Keine Commit-Kennungen.
- Darunter Stichpunkte ("- …") in Anwendersprache: Was kann ich jetzt, was
  hat sich geändert? Keine Technikbegriffe, keine echten Namen, Orte oder
  Daten. Ein Stichpunkt darf über mehrere, eingerückte Zeilen gehen.
- Einzige Auszeichnung: **fett** in Stichpunkten.
- Geprüft von tests/release-notes.test.ts (lib/release-notes.ts).
-->

## 2026-12-29.3 — Ruhigerer Stammbaum, Karte im Vollbild, große Sicherungen

- **Der Stammbaum ist viel ruhiger.** Verwandte stehen näher beieinander, die Linien sind kürzer und kreuzen sich deutlich seltener — auch wenn weit entfernte Zweige untereinander geheiratet haben. Viele Personen stehen dadurch an einer anderen Stelle als bisher.
- Die farbigen Linien deiner Großeltern laufen nicht mehr quer durchs ganze Bild.
- Im Zeitstrahl laufen die Linien um Personen und Hochzeiten herum statt mitten hindurch.
- Personen ohne Geburtsdatum stehen im Zeitstrahl jetzt ungefähr dort, wo sie hingehören, gekennzeichnet mit „Lage geschätzt“. Nur wer sich gar nicht einordnen lässt, steht unten im Bereich „Ohne Datum“.
- **Karte im Vollbild:** Der neue Knopf „Vollbild“ oben rechts auf der Karte zeigt sie bildschirmfüllend, auch beim Lebensweg. Beenden mit demselben Knopf, der Zurück-Taste des Handys oder Esc.
- Das gewählte Jahr steht jetzt groß auf der Karte.
- „Abspielen“ läuft ruhiger, damit du jedes Jahr lesen kannst: 1, 2 oder 5 Jahre je Sekunde, wählbar unter „Tempo“.
- **Sicherungen und GEDCOM-Dateien** lassen sich auch bei sehr großen Stammbäumen mit vielen Bildern herunterladen. Der Browser zeigt dabei keine Restzeit mehr an. Meldet er einen abgebrochenen Download, lade die Datei bitte neu herunter.
- Auch sehr große Sicherungen lassen sich wieder einspielen. Beim Hochladen siehst du, wie weit es ist; ist die Datei beschädigt oder unvollständig, sagt die App das deutlich.
- Fragt ein KI-Assistent nach der Zeitleiste einer großen Familie, kommt die Antwort noch einmal deutlich schneller.

## 2026-12-29.2 — Schnellerer Export bei großen Stammbäumen

- Der GEDCOM-Export ist bei großen Stammbäumen deutlich schneller, und die
  App bleibt währenddessen für alle anderen bedienbar. Bisher konnte ein
  Export sie für viele Sekunden anhalten.
- Auch beim Herunterladen einer Sicherung reagiert die App weiter.
- Fragt ein KI-Assistent nach der Zeitleiste einer großen Familie, kommt die
  Antwort in wenigen Sekunden statt nach Minuten.

## 2026-12-29.1 — Hilfe an Ort und Stelle, sichereres Bearbeiten

- Die Hilfe kommt zu dir: Ein Klick auf das **?** öffnet die passende
  Erklärung in einem Fenster über der Seite. Was du gerade eingegeben hast,
  bleibt stehen. Verweise blättern im Fenster weiter, „Zurück“ führt zur
  vorigen Erklärung.
- Bearbeiten zwei gleichzeitig denselben Eintrag, geht auch bei Ereignissen,
  Beziehungen, Quellen, weiteren Namen und Belegen nichts mehr still
  verloren. Gespeichert wird nur, was du selbst geändert hast; habt ihr
  dasselbe Feld geändert, fragt das Formular nach.
- Wurde ein Eintrag gelöscht, während du ihn bearbeitet hast, sagt das
  Formular das und zeigt deine Eingaben noch an.
- Sicherung und GEDCOM-Export gelingen jetzt auch bei sehr großen
  Stammbäumen. Bisher konnten sie ab etwa elftausend Personen mit einem
  Fehler abbrechen.
- Während ein Import läuft, wartet das Anlegen einer Beziehung, bis er
  fertig ist. So entstehen auch dann nie mehr als zwei leibliche Eltern.
- Vor dem GEDCOM-Import warnt die Rückfrage, wenn die Datei etwas ersetzt,
  das in der App geändert wurde. Ein fehlender Name für die neue Familie
  wird gleich am Feld gemeldet.
- Konnte beim Speichern einer Person ein gewählter Ort nicht übernommen
  werden, steht das danach oben auf der Personenseite.

## 2026-12-28.1 — Sichererer Import, aufgeräumte Oberfläche

- Beim erneuten Einspielen einer GEDCOM-Datei wird niemand mehr versehentlich
  überschrieben: Passt eine Person der Datei nicht zu der, die in der App
  unter derselben Nummer steht, fragt die Vorschau nach. Du wählst
  **Dieselbe Person** oder **Andere Person**; vorher lässt sich der Import
  nicht ausführen. Passen viele nicht, warnt die Vorschau, dass die Datei
  vermutlich nicht zum gewählten Baum gehört.
- Wird ein Import nach dem Einspielen unterbrochen, steht im Importverlauf,
  was noch offen ist, mit dem Knopf **Nacharbeiten fortsetzen**.
- **Doppelte Einträge zusammenlegen** lässt aus, was sich inzwischen geändert
  hat, und nennt es danach.
- Die Seite **Daten** ist neu gegliedert: „Sichern und weitergeben“, „Daten
  einspielen“, „Aufräumen“ und am Ende „Für Fachleute“ mit allem, was selten
  nötig ist. Was du dort aufklappst, bleibt beim nächsten Besuch offen.
- Auf dem Telefon siehst du Baum und Karte sofort: Suche, Filter und weitere
  Knöpfe stehen hinter **Mehr**.
- Die Karte öffnet auf der Gegend, in der die meisten Personen lebten, der
  Zeitstrahl dort, wo die meisten Personen stehen.
- Auf der Personenseite zeigt die linke Spalte unten eine Zeile **Familie**
  mit der Zahl der Partner und Kinder; ein Klick springt dorthin.
- Das Menü zeigt auch auf Unterseiten, in welchem Bereich du bist.
- Rückfragen sehen überall gleich aus und nennen die Aktion auf dem Knopf,
  zum Beispiel „Löschen“ statt „OK“. Ein Warnzeichen steht dort, wo etwas
  endgültig ist.
- Einheitlicheres Aussehen: Formularseiten stehen mittig, ausgewählte
  Kästchen und Umschalter sind überall grün, Verweise sind als solche
  erkennbar, und das „?“ für die Hilfe steht immer hinter dem, was es erklärt.
- Im Stammbaum beginnen die Linien unter den richtigen Eltern und kreuzen
  sich seltener.

## 2026-12-27.2 — Uhrzeiten in deiner Ortszeit, schnelleres Zusammenführen

- Uhrzeiten stimmen jetzt: Die letzte Anmeldung in der Benutzerverwaltung,
  der Änderungsverlauf, die Liste der KI-Schlüssel und die Geräte für
  Benachrichtigungen zeigen die Zeit deines Geräts. Bisher konnte die
  Uhrzeit um ein bis zwei Stunden abweichen.
- Mehrere Dubletten auf einmal zusammenführen und „Importe verbinden“ laufen
  in großen Stammbäumen deutlich schneller.

## 2026-12-27.1 — Gleichzeitiges Bearbeiten, sichereres Einspielen von Sicherungen

- Bearbeiten zwei gleichzeitig dieselbe Person, geht nichts mehr still
  verloren: Gespeichert wird nur, was du selbst geändert hast. Habt ihr
  dasselbe Feld geändert, meldet das Formular **Inzwischen von jemand anderem
  geändert** und du wählst je Feld zwischen dem heutigen Wert und deiner
  Eingabe.
- Beim Einspielen einer eigenen Sicherung (JSON oder ZIP) wird **nie mehr eine
  vorhandene Angabe geleert**. Was in der Datei fehlt, leer ist oder nur
  „unbekannt“ bzw. „Sonstige“ lautet, lässt deine Angabe stehen.
- Personen, die du nach der Sicherung zusammengeführt hast, legt das
  Einspielen nicht wieder doppelt an. Die Vorschau nennt sie und zeigt, was
  ergänzt wird und was abweicht.
- Bricht das Einspielen einer Sicherung ab, ist nichts geändert.
- Die Auswahl einer Person (bei Beziehungen, beim Zusammenführen, in der
  Benutzerverwaltung) sucht jetzt beim Tippen und findet auch Geburts-, Ruf-
  und weitere Namen sowie das Geburtsjahr. Sie zeigt bis zu 20 Treffer.
- Beim Belegen suchst du die Quelle in einem Suchfeld nach Titel, Verfasser,
  Archiv oder Signatur. Damit sind auch in sehr großen Beständen alle Quellen
  wählbar.
- Seiten mit einer Personenauswahl laden schneller, vor allem die
  Personenseite und die Benutzerverwaltung.

## 2026-12-26.2 — Unterschiede vor dem Zusammenführen, einheitliche Angaben

- Beim Zusammenführen siehst du die Unterschiede, bevor du zum Knopf kommst:
  Weicht etwas ab, ist der Vergleich schon aufgeklappt und jede
  unterschiedliche Angabe mit „weicht ab“ gekennzeichnet.
- In der Liste „Mögliche Dubletten“ hat jede Person ein eigenes Feld mit
  ihren Lebensdaten direkt unter dem Namen; lange Namen werden nicht mehr
  abgeschnitten.
- Lebensdaten sehen überall gleich aus, auch auf den Ortsseiten, in der
  Suche und auf der Karte: Ungenaue Daten bleiben ungenau („vor 1939“), bei
  Lebenden steht nur das Geburtsjahr mit einem Stern davor.
- Der Lebensweg auf der Karte ordnet Ereignisse mit gleichem Datum sinnvoll:
  Die Verlobung kommt vor der Heirat.
- Recherche und Statistik nennen dieselben Zahlen für lebende und
  verstorbene Personen und sagen dazu, wie viele nur vermutlich verstorben
  sind. Die Datenlücke „Vermutlich verstorben“ zählt genau diese Personen.
- Aufklappbare Bereiche haben überall einen gut sichtbaren Pfeil, und in den
  Neuigkeiten erscheinen Hervorhebungen fett statt mit Sternchen.
- Auf der Seite „Rekorde“ öffnen sich angeklickte Personen auch dann zügig,
  wenn viel los ist.

## 2026-12-26.1 — Sichereres Zusammenführen, Bilder über den KI-Zugang

- „Kein Duplikat“ schützt jetzt zuverlässig: So markierte Personen lassen
  sich nicht mehr zusammenführen, auch nicht über einen dritten Eintrag. Im
  Vergleich steht der Grund; dort kannst du die Markierung wieder aufheben.
- Beim Zusammenführen wird nur genau Gleiches zu einem Eintrag. Was sich
  bloß ähnelt, etwa mit anderer Notiz oder anderer Internetadresse, bleibt
  erhalten. Quellen werden dabei nicht zusammengelegt.
- „Importe verbinden“ ist vorsichtiger: Verwandte mit gleichem Vornamen,
  aber anderem Nachnamen gelten nicht mehr als „sicher“ und sind nicht
  vorausgewählt. Hat sich seit dem Abgleich etwas geändert, wird nichts
  zusammengeführt, und du gleichst neu ab.
- Dein KI-Assistent kann Bilder von deinem Rechner direkt in den Stammbaum
  hochladen und an Personen, Beziehungen, Ereignisse, Belege oder Quellen
  hängen. Dafür braucht dein Schlüssel die Stufe „lesen und schreiben“; wie
  es geht, steht in der Hilfe unter „KI-Zugang“.
- Ereignisse aus importierten Dateien heißen überall verständlich: In der
  Suche und auf den Personenseiten steht zum Beispiel „Heirat“ statt „MARR“.

## 2026-12-07.1 — Keine doppelten Einträge mehr beim Import

- Spielst du einen Stammbaum ein, der Personen enthält, die es schon gibt,
  legt der Import genau gleiche Ereignisse, Quellen und Belege nicht mehr
  doppelt an. Das hilft besonders, wenn du Teile des Stammbaums in einem
  anderen Programm ergänzt und wieder einspielst.
- Die Vorschau des Imports zeigt, welche Einträge wiederverwendet werden.
- Neu für Administratoren unter „Daten“: „Doppelte Einträge zusammenlegen“
  findet doppelte Ereignisse, Quellen und Belege aus älteren Importen und
  legt nur zusammen, was du ankreuzt.
- Beschreibungen zu Ereignissen landen beim Import einheitlich in den
  Notizen.

## 2026-12-04.4 — Suche nach genauer Wortfolge

- **Genaue Wortfolge:** Setzt du in der Suche mehrere Wörter in
  Anführungszeichen, findest du nur Texte, in denen sie genau so
  hintereinander stehen — zum Beispiel "alte Mühle". Ohne Anführungszeichen
  genügt wie bisher eines deiner Wörter.
- **Mischen geht auch:** Wörter außerhalb der Anführungszeichen bestimmen
  nur, welche Treffer weiter oben stehen.

## 2026-12-04.3 — Eine Bezugsperson für Baum, Karte und Fortschritt

- **Eine Bezugsperson überall:** Im Stammbaum, auf der Karte (auch beim
  Lebensweg) und im Forschungs-Fortschritt steht jetzt dieselbe Leiste
  „Bezugsperson“. Mit „Andere Person …“ wählst du dort eine andere Person —
  sie gilt danach auf allen diesen Seiten. „zurück zu mir“ stellt überall
  wieder deine eigene Person ein.
- **Der Baum öffnet bei der Bezugsperson:** Der Stammbaum merkt sich nicht
  mehr, wen du zuletzt angeklickt hast. Beim Öffnen steht immer die
  Bezugsperson in der Mitte; durch den Baum klicken kannst du wie bisher.
- **Lebensweg einer anderen Person:** Öffnest du von einer Personenseite
  aus ihren Lebensweg, bleibt deine Bezugsperson unverändert. Die Leiste
  zeigt „Nur hier“ und bietet an, die Person als Bezugsperson zu übernehmen.
- **Suche und Belege ohne Zeichensalat:** Texte aus Importen zeigen keine
  Reste von Formatierungszeichen mehr, sondern saubere Zeilenumbrüche. Die Suche
  baut ihr Verzeichnis dafür einmal neu auf; das kann eine Weile dauern.

## 2026-12-04.2 — App jederzeit installieren, aufgeräumte Benutzerverwaltung

- **Als App installieren:** Unter „Verwaltung“ gibt es jetzt den Eintrag
  „App installieren“. Dort kannst du den Stammbaum jederzeit als App auf
  dein Gerät holen — auch wenn du den Hinweis auf der Startseite schon
  weggeklickt hast. Wo dein Browser es nicht direkt anbietet, steht eine
  kurze Anleitung.
- **Kopfzeile:** Logo und Menü stehen auf jeder Seite an derselben Stelle
  und springen beim Seitenwechsel nicht mehr.
- **Für Administratoren – Benutzer einladen:** Rolle, Familien und die
  zugehörige Person lassen sich gleich beim Einladen festlegen.
- **Für Administratoren – Benutzer und Zugriffe:** Beide Seiten nutzen die
  ganze Breite und zeigen je Benutzer eine Karte, auch auf dem Telefon gut
  bedienbar. Sperren und Löschen fragen nach und sagen, was gelöscht wird
  und was bleibt.

## 2026-12-04.1 — Große Importe ohne Stillstand

- **Importe:** Große GEDCOM-Dateien brauchen deutlich weniger
  Arbeitsspeicher und laufen schneller durch. Die App bleibt währenddessen
  bedienbar, statt sekundenlang stillzustehen oder abzubrechen.
- **Vorschläge bei sehr großen Dateien:** Reicht der Arbeitsspeicher des
  Servers für den Abgleich mit den vorhandenen Personen nicht aus, sagt die
  Vorschau das jetzt ausdrücklich. Die Personen werden dann neu angelegt;
  „Importe verbinden“ bringt sie danach zusammen.
- **Suche:** Während ein Import läuft, wartet der Aufbau des Suchindex und
  holt danach von selbst nach. Administratoren sehen das unter
  „Einstellungen“ im Abschnitt „Suchindex“.

## 2026-12-03.1 — Schönere Karte, mehr Platz auf großen Bildschirmen, neue Personenseite

- **Karte:** Die Karte sieht jetzt aus wie eine richtige Landkarte — mit
  Küsten, Ländernamen und feinen Längen- und Breitengraden. Neben den
  Kreisen steht der Ortsname, wo Platz ist; unten rechts zeigt eine Leiste
  den ungefähren Maßstab. Im **Lebensweg** sind die Wege gebogen wie
  Reiserouten, und Jahreszahlen überdecken sich nicht mehr.
- **Große Bildschirme:** Der Stammbaum nutzt jetzt die ganze Breite des
  Fensters. Listen und Übersichten — Startseite, Personen, Quellen,
  Statistik, Rekorde, Recherche — zeigen so viele Spalten, wie Platz ist.
  Auch die Karte wird entsprechend größer. Texte zum Lesen bleiben
  angenehm schmal.
- **Personenseite:** Links stehen jetzt Bild, Name, Lebensdaten, die Knöpfe
  und die Familie; diese Spalte bleibt beim Scrollen stehen. Rechts daneben
  findest du Lebenslauf, Lebensereignisse, Quellen, Bilder und alles
  Weitere als Karten. Das Feld „Das bin ich“ heißt jetzt **Verwandtschaft**.
  Beziehungen bearbeiten, Familien zuordnen und Löschen stehen ganz unten
  unter **Verwaltung** — ein Klick klappt den Bereich auf.
- **Hilfe:** Auf großen Bildschirmen steht neben jedem Hilfethema ein
  Inhaltsverzeichnis.
- **Benachrichtigungen:** Die Geburtstags-Erinnerungen lassen sich jetzt
  sofort einschalten — unter **Verwaltung → Benachrichtigungen**, für jedes
  Gerät einzeln. Der Hinweis „noch nicht eingerichtet“ entfällt.

## 2026-12-02.2 — Favoriten, Geburtstags-Erinnerungen, „verstorben“ ohne Datum

- **Favoriten:** Markiere Personen mit einem Stern — zum Beispiel deine nahe
  Verwandtschaft. Der Stern steht auf der Personenseite und in der
  Personenliste; dort gibt es auch den Filter **Nur Favoriten**. Im
  Stammbaum tragen Favoriten einen kleinen Stern. Jeder hat seine eigenen
  Favoriten, andere sehen sie nicht.
- Auf der Startseite zeigt der neue Abschnitt **Geburtstage deiner
  Favoriten** die nächsten Geburtstage.
- **Benachrichtigungen:** Der Stammbaum kann dich auf dem Handy an die
  Geburtstage deiner lebenden Favoriten erinnern — eine Woche vorher und
  am Tag selbst. Einschalten unter **Verwaltung → Benachrichtigungen**, für
  jedes Gerät einzeln; dort kannst du auch eine Testmitteilung senden. Auf
  dem iPhone geht das nur, wenn der Stammbaum als App installiert ist.
- **Verstorben ohne Datum:** Beim Bearbeiten einer Person gibt es das
  Häkchen **verstorben**. Damit kannst du jemanden als verstorben
  kennzeichnen, auch wenn du Sterbedatum und Sterbeort nicht kennst. Die
  Person zählt dann nicht mehr zu den Lebenden — etwa bei Geburtstagen und
  in der Statistik.

## 2026-12-02.1 — Suche in Notizen, Stammbaum als App

- Neu im Menü: **Suche**. Ein Feld durchsucht alle Notizen und Texte — an
  Personen, Lebensereignissen, Beziehungen, Quellen und Belegen. Die
  Fundstelle ist im Treffer hervorgehoben, ein Klick führt zur Person oder
  Quelle. Du findest nur, was du auch sonst sehen darfst.
- Den Stammbaum kannst du jetzt wie eine App installieren: auf dem Handy
  auf den Home-Bildschirm legen, am Rechner als eigenes Fenster öffnen.
  Wie das geht, steht in der Hilfe unter „Als App installieren“.
- Karte: Der Knopf „Abspielen“ ist jetzt immer da — auch wenn dein Gerät
  auf weniger Bewegung eingestellt ist.

## 2026-11-27.6 — GEDCOM-Export ab einer Person

- Beim GEDCOM-Export kannst du jetzt „Ab einer Person“ wählen: Die Datei
  enthält dann diese Person und ihre Vorfahren.
- Mit Kästchen nimmst du weitere Verwandte mit: Partner, Geschwister (also
  auch Onkel und Tanten), deren Partner und Kinder, die Nachkommen der
  Person sowie Adoptiv-, Stief- und Pflegeeltern.
- Vor dem Herunterladen siehst du, wie viele Personen die Datei enthält.
  Den Export erreichst du unter „Daten“ oder über „Vorfahren als GEDCOM
  exportieren …“ auf der Personenseite.

## 2026-11-27.5 — Geburtstage zuerst, Zeitgeschichte passend zur Gegend

- Startseite: Ganz oben stehen jetzt die Geburtstage der Lebenden — heute
  und in den nächsten 14 Tagen. Darunter folgen die Jahrestage des Tages
  und unter „Demnächst“ die weiteren Geburtstage.
- Zeitgeschichte passend zur Gegend: Jedes Ereignis hat einen
  Geltungsbereich. Unter dem Lebenslauf und in der Zeitreise der Karte
  stehen Ereignisse aus der Gegend vorn, in der jemand zu der Zeit lebte —
  der Bau der Berliner Mauer etwa bei Personen in Ostdeutschland. Anderes
  findest du unter „weitere Ereignisse“ bzw. „Andere Gegenden“.
- Administratoren legen den Geltungsbereich eigener Ereignisse unter
  „Verwaltung“ → „Zeitgeschichte“ fest: Länder, Regionen oder eine
  Schnellwahl wie „Ostdeutschland“. Auch der KI-Assistent gibt ihn an.

## 2026-11-27.4 — Zeitgeschichte mit dem KI-Assistenten ergänzen

- Dein KI-Assistent kann die Zeitgeschichte jetzt lesen und — mit einem
  Schlüssel „lesen und schreiben“ eines Administrators — ergänzen, zum
  Beispiel um Ereignisse aus den Gegenden, in denen deine Vorfahren lebten.
- Einträge der KI sind sofort sichtbar, tragen aber überall den Vermerk
  „von KI, ungeprüft“, bis ein Administrator sie unter „Verwaltung“ →
  „Zeitgeschichte“ bestätigt. Dort stehen auch die Begründung der KI und
  ihre Quelle.
- Solange ein Eintrag ungeprüft ist, steht er unter dem Lebenslauf hinter
  den großen Ereignissen.

## 2026-11-27.3 — Startseite, Lebenslauf, Zeitreise und mehr

- Neue Startseite „Heute in der Familie“: Jahrestage des Tages, die
  Geburtstage der nächsten 30 Tage und runde Jubiläen. Du landest nach dem
  Anmelden dort; das Zeichen „Stammbaum“ oben links führt immer dorthin
  zurück, der Baum ist einen Klick entfernt.
- „Wie sind wir verwandt?“: Wähle zwei Personen — die App nennt die
  Verwandtschaft in Worten und zeichnet den Weg über die gemeinsamen
  Vorfahren. Den Knopf findest du auf der Personenseite und unter
  „Recherche“.
- Lebenslauf: Auf der Personenseite steht ein kurzer Text in ganzen Sätzen,
  automatisch aus den erfassten Daten erstellt — mit „Text kopieren“.
- Karte: Die neue Art „Lebensweg“ zeigt die Orte eines Lebens als Weg mit
  Jahreszahlen, wahlweise auch die Vater- oder Mutterlinie über die
  Generationen.
- Karte: Zeitreise mit Zeitstrahl, Schritten und „Abspielen“ — daneben
  steht, wer im gewählten Jahr lebte, wie alt er war und was in dem Jahr
  in der Familie geschah.
- Ringe: Mit „Nachfahren“ siehst du Kinder, Enkel und Urenkel einer Person
  im Kreis. „Drucken“ macht aus den Ringen ein Blatt von A4 bis zum Poster,
  als PDF oder als Bild für die Druckerei.
- Neue Seite „Rekorde“: höchstes Alter, längste Ehe, meiste Kinder, längste
  Abstammungslinie und mehr — erreichbar über „Statistik“ und die
  Startseite.
- Neue Seite „Forschungs-Fortschritt“: wie vollständig die Vorfahren je
  Generation und Linie erfasst und belegt sind, mit Vorschlägen, wo sich
  das Weitersuchen lohnt — erreichbar über „Recherche“ und die Startseite.
- Zeitgeschichte: Im Zeitstrahl des Baums, in der Zeitreise der Karte und
  unter dem Lebenslauf steht, was in der Zeit geschah — vom Dreißigjährigen
  Krieg bis zur Wiedervereinigung. Mit dem Schalter „Zeitgeschichte“
  blendest du das aus; Administratoren ergänzen eigene Ereignisse unter
  „Verwaltung“.

## 2026-11-27.2 — Stammbaum als Ringe

- Neue Ansicht „Ringe“ im Stammbaum: In der Mitte steht eine Person, im
  ersten Ring ihre Eltern je auf einer Hälfte, in jedem weiteren Ring die
  Eltern davon — so siehst du alle Vorfahren auf einen Blick.
- Tippe eine Fläche an, um Name, Lebensdaten und Verwandtschaft zu sehen.
  „Zur Person“ öffnet die Personenseite, „In die Mitte“ stellt diese Person
  ins Zentrum.
- Du wählst 3 bis 7 Generationen und färbst die Ringe „nach Linie“ (je
  Großelternteil eine Farbe) oder „nach Wurzeln“ (Land des Geburtsorts).

## 2026-11-27.1 — Wurzeln und Statistik

- Neuer Abschnitt „Wurzeln“ auf der Personenseite: Ein Ring zeigt, aus
  welchen Ländern oder Regionen die Vorfahren stammen — gerechnet aus den
  Geburtsorten im Stammbaum. Du wählst, bis zu welcher Generation gerechnet
  wird, und schaltest zwischen „nach Land“ und „nach Region“ um.
- Neue Seite „Statistik“ im Menü: Geburtsorte, Geschlecht, häufigste Nach-
  und Vornamen, Geburten je Jahrzehnt, erreichtes Lebensalter, Kinderzahl,
  Heiratsalter und Geburtsmonate — auf Wunsch für eine einzelne Familie.
  Gezählt werden nur Personen, die für dich freigegeben sind; einzelne
  Personen nennt die Seite nicht.

## 2026-11-26.3 — Anmelden per E-Mail-Link, Vollbild, Vorschläge beim Import

- Du hast kein Google- oder GitHub-Konto? Ist der E-Mail-Versand
  eingerichtet, kannst du dir auf der Anmeldeseite einen Anmeldelink per
  E-Mail schicken lassen — ohne Passwort. Der Link gilt 15 Minuten und nur
  einmal; du bestätigst die Anmeldung mit „Jetzt anmelden“.
- Stammbaum im Vollbild: Der neue Knopf „Vollbild“ oben rechts im Baum zeigt
  ihn bildschirmfüllend — besonders praktisch auf dem Handy. Beenden mit
  „Vollbild beenden“, der Zurück-Taste des Handys oder Esc. Die Legende
  bleibt erreichbar.
- Beim Einspielen einer GEDCOM-Datei zeigt die Vorschau, welche Personen es
  schon gibt — auch aus anderen Importen —, aufgeteilt nach „sicher“, „sehr
  wahrscheinlich“, „wahrscheinlich“ und „unklar“. Du entscheidest je Person:
  neu anlegen (vorausgewählt) oder mit der vorhandenen Person verknüpfen.
- Verknüpfen ergänzt die vorhandene Person nur: Leeres wird gefüllt,
  Abweichendes kommt als Zweitangabe dazu, nichts wird überschrieben. Hat
  sich seit der Vorschau etwas geändert, wird nichts importiert, und die
  Vorschau sagt dir, was du neu entscheiden musst.
- Wurden Personen zusammengeführt, siehst du im Abschnitt „Änderungen“ jetzt
  auch die Einzelheiten zu Ereignissen, Namen, Belegen, Bildern und
  Beziehungen der früheren Person, wenn du diese damals sehen durftest. Das
  gilt für Änderungen ab diesem Update.
- „Importe verbinden“ auf dem Handy: Die Personenzahl steht ordentlich neben
  dem Namen, und die Übersicht der Importe ist lesbar beschriftet.
- Zusätzlicher Schutz: Der Browser führt auf den Seiten des Stammbaums nur
  noch Programmteile der App selbst aus.

## 2026-11-26.2 — Änderungen zusammengeführter Personen

- Im Abschnitt „Änderungen“ einer Person stehen jetzt auch die früheren
  Änderungen der Personen, die mit ihr zusammengeführt wurden —
  gekennzeichnet mit „aus zusammengeführtem Eintrag“.

## 2026-11-26.1 — Einstellungen in der App, Änderungen besser nachvollziehbar

- Neue Seite „Einstellungen“ im Menü „Verwaltung“ (nur für
  Administratoren): Einstellungen der Installation lassen sich direkt in der
  App setzen, ändern und entfernen. Die Seite zeigt, welcher Wert gerade
  gilt.
- Die Adresse für den Claude-Connector, die auf der Seite „KI-Zugang“ in der
  Anleitung steht, trägt ein Administrator jetzt dort ein.
- In den Änderungen siehst du auch bei gelöschten oder zusammengeführten
  Personen wieder die Werte vorher und nachher, wenn die Person zu einer
  deiner Familien gehörte. Das gilt für Einträge ab diesem Update.

## 2026-11-23.1 — Zusammenführen leichter, Herkunft sichtbar, KI prüft Dubletten vor

- Personenseite: Der neue Knopf „Zusammenführen …“ zeigt mögliche Dubletten
  dieser Person mit Begründung und darunter eine Suche nach jeder anderen
  Person. Zusammengeführt wird weiterhin erst im Vergleich.
- Nach dem Zusammenführen nennt die Ergebnisseite Verwandte, die jetzt
  doppelt dastehen. Die sicheren lassen sich nach einer Vorschau gemeinsam
  zusammenführen.
- Sind nur die Eltern doppelt erfasst, geht „Erst die Eltern, dann dieses
  Paar“ in einem Schritt.
- Alte Links und Lesezeichen einer zusammengeführten Person führen von
  selbst zur bleibenden Person.
- Stammbaum: Der Schalter „Herkunft“ zeigt an jeder Karte, aus welchem
  Import eine Person stammt (Buchstaben A, B, C …; „H“ = von Hand erfasst).
  Ein Klick in der Legende hebt alle Personen eines Imports hervor.
- Personenseite: Der Block „Herkunft“ nennt die Importe der Person und ob
  sie aus mehreren Einträgen zusammengeführt wurde.
- Importe haben lesbare Namen: Administratoren benennen sie unter
  „Verwaltung“ → „Daten“. „Importe verbinden“ zeigt dazu eine Übersicht, wie
  viele Personen zwei Importe schon verbinden.
- Der KI-Assistent kann mögliche Dubletten vorprüfen und hinterlässt am Paar
  eine Einschätzung mit Begründung: „zusammenführen“, „strittig“ oder „kein
  Duplikat“. Du siehst sie unter „Mögliche Dubletten“ (mit Filter), im
  Hinweis auf der Personenseite und im Dialog „Zusammenführen …“.
  Zusammenführen kann die KI nie — das entscheidest immer du.
- Wurde ein Eintrag seit der Einschätzung geändert, steht „veraltet“ daran.
- Seiten laden zuverlässiger: Das gelegentliche kurze Neuaufbauen einer
  Seite direkt nach dem Laden ist behoben.
- Mehr Schutz für deine Daten: Scans einer gemeinsam genutzten Quelle kann
  nur noch löschen, wer auch die Quelle löschen dürfte. Die KI lehnt das
  Löschen ab, wenn dabei ein Bild verloren ginge. In der Änderungsgeschichte
  sind Namen fremder KI-Schlüssel nicht mehr zu sehen.

## 2026-11-22.5 — Orte in der Anzeige

- Auf der Personenseite steht bei zugeordneten Orten jetzt der vollständige
  Ort als Link, zum Beispiel „Karlsruhe, Baden-Württemberg, Deutschland“. Ein
  Klick führt zur Ortsseite mit allen Schreibweisen und den Personen, die
  ebenfalls mit diesem Ort zu tun haben.
- Dein eingegebener Text bleibt gespeichert. Er steht klein daneben, wenn er
  mehr sagt als der Ortsname, etwa eine Anschrift.
- Nach dem Speichern erscheint der Ort sofort als Link — bisher erst nach
  erneutem Laden der Seite.

## 2026-11-22.4 — Orte: Vorschlag beim Eingeben, Ortsseiten und KI

- Beim Eintippen eines Orts siehst du gleich darunter, welcher Ort gemeint
  ist — auch bei alten Namen: „Breslau“ → „Wrocław (Breslau), Polen“. Gibt es
  mehrere Orte dieses Namens, steht „mehrdeutig“ dabei.
- Mit „Ort wählen …“ suchst du dir den richtigen Ort selbst aus. Dein Text
  bleibt dabei genau so, wie du ihn eingegeben hast.
- Neue Orte kommen jetzt von selbst auf die Karte: nach dem Speichern und
  nach einem Import, ohne dass jemand „Automatisch zuordnen“ drücken muss.
- Jeder Ort hat eine eigene Seite: heutiger und früherer Name, Lage auf
  einer kleinen Karte, alle Schreibweisen und die Personen, die dort
  geboren wurden, geheiratet haben oder gestorben sind. Auf der Personenseite
  führt jeder erkannte Ort dorthin.
- Der KI-Assistent kann offene Orte für Administratoren zuordnen, auch
  fehlende Orte wie Höfe oder Wüstungen anlegen. Seine Vorschläge stehen
  unter „Orte zuordnen“ als „von KI“ mit Begründung und lassen sich dort
  bestätigen.
- Im GEDCOM-Export stehen Orte jetzt mit heutigem Namen, Region, Land und
  Koordinaten; dein ursprünglicher Text steht als Notiz dabei und kommt beim
  Wiedereinlesen zurück.

## 2026-11-22.3 — Neuigkeiten und Hilfe in der App

- Neue Seite „Hilfe“ (Link unten in der Fußzeile und im Menü „Verwaltung“):
  kurze Erklärungen zu allen Bereichen — vom Anlegen von Personen über
  Stammbaum, Karte und Dubletten bis zum KI-Zugang. An vielen Stellen führt
  ein kleiner Link „Wie funktioniert das?“ direkt zur passenden Erklärung.
- Nach einer neuen Version erscheint beim ersten Aufruf einmal das Fenster
  „Was ist neu?“ mit den Neuigkeiten seit deinem letzten Besuch.
- Alle Neuigkeiten stehen jederzeit auf der Seite „Neuigkeiten“ — der Link
  steht unten in der Fußzeile.
- KI-Zugang: Die Anleitung erklärt jetzt, wie sich die KI anmeldet — mit dem
  Schlüssel im Feld „Authorization“ und dem Wort „Bearer“ davor. Das hilft,
  wenn eine KI-App statt der Anmeldeseite nach einem solchen Feld fragt.

## 2026-11-22.2 — Karte „Wurzeln nach Jahr“

- Neuer Menüpunkt „Karte“: Wo lebten die Vorfahren in einem bestimmten
  Jahr? Ein Jahresregler mit „Abspielen“ zeigt je Ort einen Kreis, gefärbt
  nach den Linien der vier Großeltern. Ein Klick auf einen Kreis listet die
  Personen.
- Ortsnamen erscheinen als „heutiger Name (alter Name)“, z.B. bei Orten, die
  heute in einem anderen Land liegen.
- Für Administratoren: „Orte zuordnen“ — die Ortsangaben automatisch einem
  Ort auf der Karte zuordnen lassen und von Hand berichtigen.
- Bilder an einem Beleg erscheinen nur noch einmal: beim Ereignis, das der
  Beleg stützt, statt zusätzlich im Abschnitt „Quellen“.
- KI-Zugang: Widerrufene und abgelaufene Schlüssel sind ausgeblendet (Verlauf
  per Schalter); nicht mehr gebrauchte Schlüssel lassen sich endgültig
  löschen.
- Kleine Fehler in Listen, im Zeitstrahl und bei der Personenauswahl
  behoben.

## 2026-11-22.1 — Bilder an Quellen, Ereignissen und Belegen

- Bilder lassen sich jetzt auch an Quellen, Ereignissen und Belegen
  anhängen — in der App und über die KI. Das Bild einer Quelle erscheint bei
  den Belegen dieser Quelle.
- Stammbaum mit eingeschalteten „Linien“: Auch die Verbindungslinien
  zwischen Eltern und Kindern tragen jetzt die Farbe ihrer Großeltern-Linie.
- Familien, Benutzer, Änderungen und KI-Zugang stehen gesammelt im Menü
  „Verwaltung“; auf dem Handy als eigene Gruppe im Menü.
- KI-Zugang: Schritt-für-Schritt-Anleitung „Claude auf dem Handy“, dazu
  Anleitungen für den Browser, die Desktop-App und Claude Code.

## 2026-11-21.1 — Bezugsperson, Linienfarben und Änderungen

- „Das bin ich“: Auf deiner eigenen Personenseite kannst du dich als
  Bezugsperson festlegen. Im Stammbaum steht dann unter jeder Person, wie sie
  mit dir verwandt ist, z.B. „Urgroßvater“ — auch auf den Personenseiten.
- „Baum aus dieser Sicht“: vorübergehend eine andere Person als Bezugsperson
  wählen, z.B. um einem Kind seine Vorfahren zu zeigen.
- Schalter „Linien“ im Stammbaum: Die Vorfahren von Vater und Mutter und
  weiter nach den vier Großeltern erscheinen in eigenen Farben, mit Kürzel und
  Legende.
- Änderungsgeschichte: Bearbeiter sehen auf der Personenseite unter
  „Änderungen“, wer wann was geändert hat (vorher → nachher). Administratoren
  haben dazu die Übersicht „Änderungen“.
- Export als GEDCOM-Datei: Vorher lassen sich die Familien auswählen, die in
  die Datei sollen.
- Mögliche Dubletten: Vorfahren und Nachkommen einer Person werden nicht mehr
  als mögliche Dubletten vorgeschlagen.
- Bearbeiter können sich bei den Familien einer Person nicht mehr
  versehentlich selbst aussperren.

## 2026-11-20.1 — Besser auf dem Handy

- Auf dem Handy: größere Tippflächen, gut lesbare Eingabefelder,
  Verwaltungstabellen als Blöcke statt breiter Tabellen; die Fußzeile sitzt
  am unteren Rand.
- Personenseite: Ein Hinweis zeigt, wenn es zu dieser Person mögliche
  Dubletten gibt.
