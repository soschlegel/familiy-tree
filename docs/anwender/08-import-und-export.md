# Import und Export

Daten sichern, mit anderen Stammbaumprogrammen austauschen und einen Stammbaum aus MyHeritage übernehmen. Alles unter „Daten“ im Menü.

Die Seite ist nach dem gegliedert, was du vorhast:

| Abschnitt | Wofür |
|---|---|
| **Sichern und weitergeben** | den Stammbaum herunterladen — als Sicherung oder für ein anderes Stammbaumprogramm |
| **Daten einspielen** | einen Stammbaum aus einem anderen Programm in die App holen und sehen, was schon eingespielt wurde (nur Administratoren) |
| **Aufräumen** | nach einem Import: Orte für die Karte zuordnen (nur für Administratoren zu sehen) |
| **Für Fachleute** | selten nötig: technische Einzelheiten und Werkzeuge für besondere Fälle |

### Der Abschnitt „Für Fachleute“

Im Alltag kannst du ihn überspringen. Alles darin ist eingeklappt: Ein Klick auf die Zeile mit dem Pfeil öffnet es. Was du auf der Seite „Daten“ aufklappst, merkt sich dieser Browser für dich: Beim nächsten Besuch ist es wieder offen, bis du es zuklappst. Auf einem anderen Gerät ist zuerst alles zu — und ebenso bei jemand anderem, der sich an deinem Gerät anmeldet.

- **Aufbau der GEDCOM-Datei** — was in der Datei für andere Stammbaumprogramme steht. Das sehen alle.
- **Rohdaten der Importe** — was die App nicht deuten konnte und unverändert aufbewahrt (nur Administratoren, siehe [Rohdaten der Importe](#rohdaten-der-importe)).
- **Doppelte Einträge zusammenlegen** — nur Administratoren, siehe [Doppelte Einträge zusammenlegen](#doppelte-eintraege-zusammenlegen).
- **Sicherung einspielen** — nur Administratoren, siehe [Sicherung einspielen](#sicherung-einspielen-json-zip).

## Exportieren (alle Benutzer)

Exportieren darf jeder — aber immer nur, was er sehen darf. Nicht freigegebene Personen fehlen samt aller Verweise auf sie. Alles dazu steht im Abschnitt **Sichern und weitergeben**.

**Sicherung herunterladen:**

- **ZIP mit Bildern** bzw. **Nur JSON**: das eigene Format der App, vollständig (Personen, Beziehungen, Ereignisse, Quellen, Belege, Bildzuordnungen). Das ZIP enthält zusätzlich die Bilddateien und eignet sich als Sicherung oder für einen Umzug. Lesen kann diese Dateien nur die App selbst.

**Für andere Stammbaumprogramme:**

- **GEDCOM** bzw. **GEDCOM mit Bildern (ZIP)**: das Austauschformat der Stammbaumprogramme (MyHeritage, Ancestry, Gramps, Ahnenblatt …).

**Beim Herunterladen:** Die Datei entsteht, während sie lädt. Bei einem großen Stammbaum dauert es deshalb einen Moment, bis der Download beginnt, und der Browser kann weder Gesamtgröße noch Restzeit anzeigen. Meldet er einen fehlgeschlagenen oder abgebrochenen Download, ist die Datei unvollständig: Lösche sie und lade sie neu herunter. Liegt im ZIP eine Datei `HINWEIS.txt`, konnten einzelne Bilder nicht gelesen werden; sie nennt, wie viele fehlen.

Beim GEDCOM-Export fragt ein Dialog, was in die Datei soll. Oben wählst du die Art: **Nach Familien** (so startet der Dialog) oder **Ab einer Person**.

Nach Familien kreuzt du an, **welche Familien** in die Datei sollen (alle sind vorausgewählt, mit **Alle auswählen** und **Keine auswählen**). Der Dialog zeigt, wie viele Personen das sind. Eine Person mit mehreren Familien ist dabei, sobald eine davon gewählt ist; Beziehungen kommen nur mit, wenn beide Personen dabei sind.

### GEDCOM ab einer Person

Mit **Ab einer Person** kommt eine Person mit ihren Vorfahren in die Datei — Eltern, Großeltern, Urgroßeltern und so weiter, so weit sie erfasst sind. Vorbelegt ist deine eigene Person („Das bin ich“), wenn du sie festgelegt hast; mit **ändern** suchst du eine andere. Auf jeder Personenseite führt unter „Familie“ der Link **Vorfahren als GEDCOM exportieren …** direkt hierher, schon mit dieser Person.

Ohne Häkchen sind nur die Person und ihre leiblichen Vorfahren dabei. Mit den Kästchen nimmst du mehr mit:

| Kästchen | Was dazukommt |
|---|---|
| **Partner** | Ehe- und Lebenspartner der Person und aller Vorfahren, auch frühere, samt Hochzeit und Scheidung |
| **Geschwister** | Brüder und Schwestern der Person und jedes Vorfahren, auch Halbgeschwister — also z.B. auch Onkel, Tanten, Großonkel |
| **Partner und Kinder der Geschwister** | nur zusammen mit **Geschwister**: die Partner der Geschwister (Schwager und Schwägerin, angeheiratete Onkel und Tanten) und ihre Kinder (Neffen und Nichten, Cousins und Cousinen) — eine Stufe, nicht deren Kinder |
| **Nachkommen der Person** | Kinder, Enkel und alle weiteren; mit **Partner** auch deren Partner |
| **Auch Adoptiv-, Stief- und Pflegeeltern** | sonst nur leibliche Eltern; mit dem Häkchen auch diese Eltern und deren Vorfahren |

**Generationen hinauf** begrenzt, wie weit es zurückgeht: 1 = nur die Eltern, 2 = bis zu den Großeltern. Leer lassen heißt: alle.

Unten zeigt der Dialog vor dem Herunterladen, wie viele Personen in die Datei kommen — aufgeteilt nach Vorfahren, Geschwistern, Partnern usw. Ohne gewählte Person bleibt **Herunterladen** gesperrt. Der Dateiname nennt nur die Anzahl, keinen Namen.

> Auch hier gilt: nur, was du sehen darfst. Ist ein Vorfahr für dich nicht freigegeben, endet die Linie dort — seine Eltern und Großeltern kommen nicht mit, selbst wenn du sie sonst sehen dürftest.

Ob andere Programme den GEDCOM-Export vollständig übernehmen, ist noch nicht ausprobiert.

## Importieren (nur Administratoren)

Bearbeiter und Betrachter können nichts einspielen; bei ihnen steht unter **Daten einspielen** nur ein Hinweis. Ein Import ändert erst etwas, **nachdem du die Vorschau gesehen und bestätigt hast**.

### Eine GEDCOM-Datei einspielen — z.B. aus MyHeritage

1. Exportiere den Stammbaum im anderen Programm als GEDCOM-Datei (`.ged`, oder ein `.zip`, das eine `.ged` enthält).
2. Unter **Daten**, Abschnitt **Daten einspielen**, bei **GEDCOM importieren** die Datei wählen und **Vorschau der GEDCOM-Datei**. An den Daten ändert sich dabei nichts.
3. Die Vorschau erkennt, ob dieser Baum schon einmal importiert wurde („Automatisch erkennen“), und sortiert alles in Gruppen: **Neu**, **In der Datei geändert**, **In der App geändert**, **Fehlt in der Datei**, **Nicht übernehmbar**, **Schon vorhanden**, **Unverändert**.
4. Sieht eine neue Person einer schon vorhandenen ähnlich — von Hand erfasst oder aus einem anderen Import —, steht das oben in der Vorschau: **„Dieser Import hängt über … Personen mit vorhandenen Daten zusammen“**. Standard ist immer **Neu anlegen**; verbunden wird nur, was du einzeln auswählst (siehe [Vorschläge](#vorschlaege-personen-die-es-schon-gibt)). Steht dort **„Bitte entscheiden“**, musst du diese Personen vor dem Ausführen klären (siehe [Zweifelsfälle entscheiden](#zweifelsfaelle-entscheiden)).
5. Wähle, zu welchen **Familien** die neuen Personen gehören sollen (siehe unten).
6. „Was der Import tut“ fasst alles in Sätzen zusammen. **GEDCOM-Import ausführen** fragt noch einmal nach und läuft dann im Hintergrund.

### Vorschläge: Personen, die es schon gibt

Oft stehen in einer neuen Datei Menschen, die es in der App schon gibt — etwa die Urgroßeltern, die auch im Stammbaum von Tante Erika vorkommen. Die Vorschau vergleicht deshalb jede **neue** Person der Datei mit allen vorhandenen Personen (von Hand erfasste und aus allen anderen Importen) — genauso wie [Importe verbinden](07-dubletten.md). Wird ein Baum erneut eingespielt, erkennt die App ihre eigenen Personen ohnehin wieder; Vorschläge gibt es nur für die wirklich neuen.

Oben in der Vorschau steht dann **„Dieser Import hängt über … Personen mit vorhandenen Daten zusammen“**, aufgeteilt nach Einstufung:

| Einstufung | Bedeutung |
|---|---|
| **sicher** | gleicher ganzer Name, gleiche tagesgenaue Lebensdaten bzw. dieselben Verwandten, kein Widerspruch |
| **sehr wahrscheinlich** | zwei passende Verwandte, oder gleiches Geburtsdatum plus ein passender Verwandter |
| **wahrscheinlich** | Name und passende Daten plus ein weiterer Hinweis — bitte ansehen |
| **unklar** | nur Name und ungefähres Jahr, ein Widerspruch oder mehrere ähnlich gute Kandidaten — meist verschiedene Menschen |

Je Person siehst du, worin sie übereinstimmen und worin sie abweichen (z.B. „Geburtsort nur in der Datei: Neudorf“), und woher die vorhandene Person stammt. Du wählst:

- **Neu anlegen** — das ist immer vorausgewählt, auch bei „sicher“.
- **Mit vorhandener Person verknüpfen** — die Person aus der Datei wird keine neue Person, sondern gehört zur vorhandenen.

Mit **Alle sicheren auswählen** wählst du in einem Schritt alle Vorschläge der Einstufung „sicher“; jede Wahl bleibt danach einzeln sichtbar, und du kannst sie mit **Neu anlegen** wieder abwählen. Eine vorhandene Person kannst du nur einmal wählen.

**Was „verknüpfen“ bewirkt:** Die vorhandene Person bleibt, wie sie ist, und wird nur ergänzt. Leere Angaben werden aus der Datei gefüllt, von zwei passenden Daten gewinnt das genauere („12.03.1850“ statt „um 1850“). Weicht etwas ab, bleibt der Wert der App, und die Angabe aus der Datei kommt als **Zweitangabe** dazu (z.B. ein abweichendes Sterbedatum) bzw. als weiterer Name. Ereignisse, Namen und Belege aus der Datei hängen danach an der vorhandenen Person; was sie schon genau gleich hat, wird nicht doppelt angelegt (siehe [Gleiches wird nicht doppelt angelegt](#gleiches-wird-nicht-doppelt-angelegt)). Die Familien der vorhandenen Person ändern sich nicht. Die Person trägt danach beide Importe als **Herkunft**, und in den **Änderungen** steht je verknüpfter Person ein Eintrag „Beim Import mit einer Person aus der Datei verknüpft“ mit vorher → nachher.

Bei sehr großen Dateien kann die Vorschau den Vergleich auslassen — etwa wenn es zu viele mögliche Paare gäbe, als der Server auf einmal bearbeiten kann. Dann steht der Grund oben in der Vorschau, und alle neuen Personen werden wie gewohnt neu angelegt. Zusammenbringen kannst du sie danach mit [Importe verbinden](07-dubletten.md).

Beim Ausführen prüft die App jede Wahl noch einmal. Hat sich seit der Vorschau etwas geändert (die vorhandene Person wurde bearbeitet, zusammengeführt oder gelöscht, oder sie passt jetzt schlechter), wird **gar nichts importiert**: Die Vorschau nennt die betroffenen Personen, setzt genau diese Wahl zurück, und du entscheidest neu.

### Gleiches wird nicht doppelt angelegt

Kommt eine Person aus der Datei bei einer vorhandenen Person an — weil die App sie wiedererkennt oder weil du sie verknüpfst —, prüft der Import ihre Ereignisse, Quellen und Belege. Was es dort schon **genau gleich** gibt, legt er nicht noch einmal an, sondern verwendet den vorhandenen Eintrag. Das passiert zum Beispiel, wenn du einen Teil des Stammbaums als GEDCOM exportierst, in einem anderen Programm ergänzt und wieder einspielst.

Genau gleich heißt:

- **Ereignis:** gleiche Art, gleiches Datum (auch gleich genau — „1923“ und „nach 31.08.1923“ zählen als verschieden), gleicher Ort und gleiche Beschreibung. Beim Ort zählt, welchem Ort der Text zugeordnet ist: „Neudorf, Landschaft“ und „Neudorf, Kreis, Land“ sind gleich, wenn beide demselben Ort zugeordnet sind (siehe [Orte zuordnen](06-orte-zuordnen.md)). Ist nur einer der beiden Texte zugeordnet, gelten sie nicht als gleich.
- **Quelle:** gleicher Titel, gleiche Art und gleiche übrige Angaben — und sie wird schon bei derselben Person zitiert. Eine Quelle mit gleichem Titel in einer ganz anderen Familie bleibt eine eigene Quelle.
- **Beleg:** gleiche Quelle, gleiche Angabe (z.B. Tod oder Heirat), gleiche Fundstelle und gleicher Text.

Was nur ähnlich ist, bleibt getrennt — lieber ein Eintrag zu viel als zwei falsch zusammengelegt. Der wiederverwendete Eintrag zeigt danach beide Importe als **Herkunft**. In der Vorschau stehen solche Einträge unter **Schon vorhanden** („wird wiederverwendet“), im Ergebnis als „schon vorhanden, wiederverwendet“.

Eine Beschreibung zu einem Ereignis (etwa „auf dem Waldfriedhof beigesetzt“) landet immer in den **Notizen** des Ereignisses — egal, wie das andere Programm sie in die Datei geschrieben hat. Im Feld daneben stehen nur echte Werte wie Beruf oder Religion.

### Doppelte Einträge zusammenlegen

Ältere Importe haben manchmal Ereignisse, Quellen oder Belege doppelt angelegt. Unter **Daten**, Abschnitt **Für Fachleute**, findest du sie nach denselben Regeln wie oben:

1. Öffne **Doppelte Einträge zusammenlegen** mit einem Klick auf die Zeile. **Doppelte Einträge suchen** zeigt je Art (Quellen, Ereignisse, Belege), wie viele es gibt und einige Beispiele. Dabei ändert sich noch nichts.
2. Kreuze an, welche Arten zusammengelegt werden sollen — vorausgewählt ist nichts. Doppelte Belege werden nur entfernt, wenn du **Belege** ausdrücklich ankreuzt.
3. **Zusammenlegen** fragt noch einmal nach. Von jeder Gruppe bleibt ein Eintrag; Belege, Bilder und die Herkunft der anderen ziehen zu ihm um. Hast du einen der Einträge von Hand geändert, bleibt bevorzugt dieser.

Ändert jemand einen der Einträge, während das Zusammenlegen läuft, lässt die App diese Gruppe ganz aus: Dort bleibt alles, wie es war, und die Änderung geht nicht verloren. Nach dem Lauf steht unter **Ausgelassen**, was das betrifft. Suche dann erneut, um den neuen Stand zu sehen.

Belege, die erst durch zusammengelegte Quellen oder Ereignisse gleich werden, zählt die Suche schon mit; zusammengelegt werden sie nur, wenn du Quellen bzw. Ereignisse mit ankreuzt. Jede Zusammenlegung steht in den **Änderungen** („… zusammengeführt“).

### Wiederholte Importe

Der Normalfall ist, denselben Baum regelmäßig neu zu exportieren und einzuspielen. Die App erkennt jeden Eintrag wieder:

- **In der Datei geändert** wird übernommen.
- **In der App geändert** bleibt wie in der App — außer du stellst ausdrücklich „Dateiversion übernehmen“ ein. Hier Geändertes wird also nie still überschrieben: Vor dem Ausführen nennt die Rückfrage, bei wie vielen Einträgen die Datei ersetzt, was in der App geändert wurde.
- **Fehlt in der Datei** bleibt erhalten. Gelöscht wird nur, was du einzeln ankreuzt und beim Ausführen noch einmal bestätigst.

Nichts geht verloren: Was die App nicht abbilden kann, bewahrt sie unverändert auf und schreibt es beim GEDCOM-Export zurück. Die Originaldatei jedes Imports kannst du auf der Seite „Daten“ unter **Importe** wieder herunterladen.

### Wenn während eines Imports jemand weiterarbeitet

Solange ein Import schreibt, warten neue oder geänderte **Beziehungen** und das **Zusammenführen** von Personen, bis er fertig ist. Bei großen Dateien kann das ein paar Minuten dauern. Lass die Seite so lange offen. Kommt trotzdem eine Fehlermeldung, sieh nach dem Import zuerst nach, ob die Änderung doch angekommen ist, bevor du sie noch einmal machst.

Umgekehrt achtet auch der Import auf das, was andere kurz vorher eingetragen haben: Es gibt nie mehr als zwei leibliche Eltern, und niemand wird sein eigener Vorfahre. Passt eine Angabe der Datei nicht mehr dazu, lässt der GEDCOM-Import sie aus und zählt sie im Ergebnis mit. Das Einspielen einer Sicherung bricht in diesem Fall ganz ab: Es ist nichts geändert, und du führst es einfach erneut aus. Dasselbe gilt für beide, wenn eine Person der Datei gerade zusammengeführt oder gelöscht wurde.

### Rohdaten der Importe

Die unverändert aufbewahrten Angaben heißen in der App „Rohdaten“. Unter **Daten**, Abschnitt **Für Fachleute**, zeigt **Rohdaten der Importe** je Import eine Zeile: seinen Namen, die Datei, den Zeitpunkt und wie viele Rohdatensätze er hat. Unter **Importe** führt beim jeweiligen Import der Link **Rohdaten: unten unter „Für Fachleute“** direkt dorthin.

Ein erneuter Import ersetzt Rohdaten durch den neuen Stand. Die alten gelten dann als überholt und bleiben, bis du sie mit **Überholte Rohdaten entfernen** löschst; die App fragt vorher nach. Die Originaldatei bleibt dabei erhalten.

### Wenn die Datei nicht zum Baum passt

Manche Programme geben Personen in der Datei nur eine laufende Nummer statt einer festen Kennung. Dann erkennt die App eine Person an dieser Nummer wieder — und prüft, ob Name, Geburtsjahr und Geschlecht dazu passen. Steht unter der Nummer in der App jemand anderes, wird diese Person **nie überschrieben**.

- **Jede solche Person entscheidest du selbst:** Oben in der Vorschau steht dann **„Bitte entscheiden“** (siehe [Zweifelsfälle entscheiden](#zweifelsfaelle-entscheiden)).
- **Viele passen nicht:** Zusätzlich steht darüber **„Diese Datei passt vermutlich nicht zum gewählten Baum“** mit Anzahl und Beispielen. Meistens ist unter „Welcher Baum ist das?“ der falsche Baum gewählt — wähle den richtigen oder „Neuer, unabhängiger Baum“. Vielleicht hat auch das andere Programm alles neu nummeriert. Willst du bei diesem Baum bleiben, kreuze **„Ich habe den gewählten Baum geprüft und möchte trotzdem importieren“** an. Das Kästchen bestätigt nur den Baum; über die Personen entscheidest du trotzdem noch.

Übliche Änderungen fragen nicht nach: ein neuer Nachname nach der Heirat, ein weiterer Vorname, eine andere Schreibweise oder ein ergänztes Datum, solange die übrigen Angaben passen.

### Zweifelsfälle entscheiden

Der Abschnitt **„Bitte entscheiden“** zeigt je Person nebeneinander, was in der Datei und was in der App steht: Name, Lebensdaten und Geschlecht. Was nicht übereinstimmt, trägt den Hinweis „weicht ab“. Ein Klick auf den Namen öffnet die vorhandene Person in einem neuen Tab. Vorausgewählt ist nichts; du wählst:

- **Dieselbe Person — aktualisieren:** zum Beispiel, wenn du im anderen Programm den Vornamen berichtigt hast. Es entsteht keine neue Person. Name und Lebensdaten in der App bleiben stehen, Fehlendes wird ergänzt, und was abweicht, kommt als weiterer Name bzw. **Zweitangabe** dazu. Ereignisse aus einem früheren Import (etwa der Beruf) bekommen den Stand der Datei — außer du hast sie in der App geändert.
- **Andere Person — neu anlegen:** Die Person der Datei kommt neu dazu. Die vorhandene bleibt unverändert und steht unter **Fehlt in der Datei**.
- **Eine andere vorhandene Person — verknüpfen:** erscheint nur, wenn die Person der Datei jemand anderem in der App ähnelt, etwa weil das andere Programm neu nummeriert hat.

Solange etwas offen ist, bleibt **GEDCOM-Import ausführen** gesperrt. Darunter steht, wie viele Personen noch fehlen; **Zur nächsten offenen Entscheidung** springt dorthin.

Sind es viele, setzt **Alle als andere Person** alle noch offenen in einem Schritt auf „neu anlegen“. Was du schon entschieden hast, bleibt. Für „dieselbe Person“ gibt es absichtlich keinen Sammelknopf: Zwei verschiedene Menschen in einem Eintrag lassen sich später nur mühsam trennen. **Entscheidungen zurücksetzen** macht alle wieder offen.

Beim Ausführen prüft die App noch einmal. Hat sich seit der Vorschau etwas geändert, wird nichts importiert, und die App nennt dir die betroffene Person.

### Wenn ein Import unterbrochen wurde

Startet der Server mitten im Import neu, gibt es zwei Fälle:

- **Die Daten waren noch nicht übernommen:** Dann ist nichts geändert. Führe den Import einfach noch einmal aus.
- **Die Daten waren schon übernommen, aber Löschungen oder Fotos fehlen noch:** Unter **Importe** steht beim betroffenen Import „Daten übernommen, aber danach unterbrochen“ mit der Zahl der offenen Löschungen und Fotos. **Nacharbeiten fortsetzen** holt genau das nach, was du beim Import gewählt hattest. Schon Gelöschtes und schon gespeicherte Fotos werden dabei nicht noch einmal angefasst, aber mitgezählt.

Kam ein zum Löschen gewählter Eintrag seitdem in einem neueren Import wieder vor oder wurde er zusammengeführt, bleibt er erhalten; die App nennt ihn dir.

### Importe benennen

Unter **Daten → Daten einspielen**, bei **Importe**, steht die Liste **Namen der Importe**. Jeder Import — mehrere Stände desselben Stammbaums zählen als einer — hat dort seinen Buchstaben, seine Farbe und einen Namen. Mit **Umbenennen** gibst du ihm einen sprechenden Namen, z.B. „Stammbaum Tante Erika“.

Der Name erscheint überall, wo der Import genannt wird: im [Stammbaum](04-stammbaum.md#herkunft), im Block „Herkunft“ der Personenseite, bei möglichen Dubletten, im Vergleich und unter „Importe verbinden“ — auch für Bearbeiter. Ohne eigenen Namen sehen Bearbeiter „Import vom 12.03.2026“. Den **Dateinamen** sehen nur Administratoren. Buchstabe und Farbe ändern sich durch das Umbenennen nicht; lässt du das Feld leer, gilt wieder der Standardname.

### Familien beim Import

Sichtbarkeit hängt an Familien (siehe [Erste Schritte](01-erste-schritte.md#familien-wer-was-sieht)). Neue Personen kommen deshalb standardmäßig in **keine** Familie — dann sieht sie nur der Administrator, bis er sie zuordnet. Du kannst sie aber gleich vorhandenen Familien oder einer neuen Familie zuordnen. Fehlt dabei die Auswahl oder der Name der neuen Familie, oder gibt es den Namen schon, steht das direkt am Feld — die App fragt erst nach, wenn alles ausgefüllt ist. Personen, die in der Datei als privat oder lebend markiert sind, bleiben auf Wunsch (Standard) ohne Familie.

### Fotos aus MyHeritage

MyHeritage verweist in der Datei auf Fotos auf seinen Servern. Heruntergeladen werden sie **nur**, wenn du den Haken **Fotos jetzt herunterladen** setzt (Standard: aus). Gegen echte MyHeritage-Server ist das noch nicht ausprobiert.

### Quellen aus MyHeritage

Quellen werden beim Import eingeordnet: Kirchenbuch, Standesamt, Volkszählung usw., wenn der Titel das hergibt. Stammbäume anderer Nutzer („… Stammbäume“, „Smart Matches“) werden **Online-Stammbaum** — keine unabhängige Quelle, siehe [Quellen und Belege](03-quellen-und-belege.md).

## Sicherung einspielen (JSON/ZIP)

Eine Exportdatei im eigenen Format (JSON oder ZIP) spielt der Administrator unter **Daten → Für Fachleute** wieder ein: Öffne dort **Sicherung einspielen** mit einem Klick auf die Zeile (der Bereich ist eingeklappt, weil man ihn selten braucht). Auch hier zuerst die Vorschau; vorhandene Einträge werden erkannt und aktualisiert, unbekannte ergänzt. **Gelöscht wird nichts.**

- **Was in der Datei fehlt oder leer ist, bleibt, wie es ist.** Ältere Dateien kennen manche Felder noch nicht, zum Beispiel Rufname oder Todesursache — dort ändert sich nichts.
- **Eine Sicherung entfernt nie eine Angabe.** Was du erst nach der Sicherung eingetragen hast, bleibt stehen, wenn das Feld in der Datei leer ist. Auch „unbekannt“ oder „Sonstige“ in der Datei (zum Beispiel beim Geschlecht, beim Ehestand oder bei der Art einer Quelle) ersetzt keine genauere Angabe. Das Häkchen „verstorben“ nimmt ein Import nie zurück. Möchtest du ein Feld leeren, mach das von Hand beim jeweiligen Eintrag.
- **Steht in der Datei etwas anderes, gilt die Datei.** Eine alte Sicherung kann also eine Angabe, die du später berichtigt hast, wieder auf den alten Stand setzen. Bei einem anderen Datum wird das ganze Datum ersetzt, auch das Ende eines Zeitraums.
- **Zusammengeführte Personen kommen nicht zurück.** Hast du nach der Sicherung zwei Einträge zusammengeführt, bleibt es bei einem. Die Vorschau nennt diese Personen: Leere Felder werden aus der Datei ergänzt, abweichende Angaben bleiben, wie sie in der App stehen.
- **Beziehungen folgen denselben Regeln wie in der App.** Gäbe die Datei einem Kind einen dritten leiblichen Elternteil oder machte sie jemanden zu seinem eigenen Vorfahren, wird diese Beziehung ausgelassen; die Vorschau nennt sie als Hinweis.
- **Ganz oder gar nicht:** Bricht der Import ab, ist nichts geändert.
- **Große Dateien:** Auch Sicherungen mit vielen Gigabyte Bildern gehen. Zuerst wird die Datei hochgeladen — der Knopf zeigt, wie weit es ist. **Lass die Seite so lange offen**; verlässt du sie, bricht das Hochladen ab. Prüfen und Einspielen können danach noch viele Minuten dauern, vor allem mit vielen Bildern.
- **Seite während des Einspielens geschlossen?** Das Einspielen läuft auf dem Server zu Ende. Ob es fertig ist, siehst du in der **Änderungsgeschichte** am Eintrag „Daten eingespielt“.
- **Meldung „unvollständig“ oder „beschädigt“:** Die Datei ist beim Herunterladen oder Kopieren kaputtgegangen. Nimm eine andere Kopie. Ist nur ein einzelnes Bild beschädigt, wird es ausgelassen und in den Hinweisen genannt.

Personen, die du nach der Sicherung **gelöscht** hast, legt der Import wieder an.

Mehrfach vorhandene Personen aus verschiedenen Importen führst du danach zusammen — siehe [Dubletten](07-dubletten.md).
