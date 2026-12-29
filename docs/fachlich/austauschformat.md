# Austauschformat

`/admin/data` bietet Export („Sichern und weitergeben“) und Import
(„Für Fachleute“, dort eingeklappt „Sicherung einspielen“).

- **JSON** — Personen, Beziehungen, Quellen mit Belegen und Bildzuordnungen.
  Bilder erscheinen als Verweis auf einen Dateinamen.
- **ZIP** — dasselbe JSON plus die Bilddateien unter `media/`. Damit ist der
  Export ein vollständiges Backup und ein Umzug auf eine andere Instanz
  funktioniert wirklich.
  Bilddateien, die der Server nicht lesen konnte, fehlen; `HINWEIS.txt` am
  Ende des Archivs nennt dann ihre Anzahl.
- **GEDCOM** — Export als GEDCOM 5.5.1 (UTF-8), auf Wunsch als ZIP mit den
  Bildern; Import mit Vorschau und Abgleich, siehe [GEDCOM](gedcom.md).

Alle Downloads entstehen, während sie laden: ohne Größenangabe, dafür ohne
Rücksicht auf die Größe des Bestands. Tritt mittendrin ein Fehler auf, bricht
der Download ab. Eine unvollständige Datei ist erkennbar — ein ZIP lässt sich
nicht öffnen, dem JSON fehlt die schließende Klammer, der GEDCOM-Datei die
letzte Zeile `0 TRLR`.

Der Import zeigt zuerst eine Vorschau (wie viel neu, wie viel aktualisiert) und
ändert erst nach ausdrücklicher Bestätigung etwas. Bestehende Einträge werden
über ihre ID wiedererkannt und aktualisiert, unbekannte ergänzt — **gelöscht
wird nie**. Importieren dürfen nur Administratoren; exportieren darf jeder, der
die Daten ohnehin sehen kann.

### Welche Dateien sich einspielen lassen

Der Leser arbeitet in Stücken; die Größe der Datei belastet den Arbeitsspeicher
kaum.

- **Aufbau:** Reihenfolge der Abschnitte, Einrückung und unbekannte Felder sind
  gleichgültig, fehlende Abschnitte gelten als leer. Kommt ein Abschnitt zweimal
  vor, wird die Datei abgelehnt.
- **ZIP:** auch über 4 GB (ZIP64) und auch die komprimierten Archive älterer
  Versionen. Es zählen nur `stammbaum.json` und die Dateien unter `media/`.
- **Unvollständig oder beschädigt:** Eine abgeschnittene Datei wird abgelehnt,
  nichts wird übernommen. Ist nur ein Bild beschädigt, fehlt es mit Hinweis.
- **Grenzen:** Datei 64 GB, Stammbaumdaten darin (entpackt) 4 GB und 3 Millionen
  Einträge, ein Bild 200 MB; auf dem Server muss Platz für die Datei sein. In
  der Praxis zählt vorher die Zeit: Alle Einträge müssen in höchstens 10 Minuten
  geschrieben sein (Bilder zählen dabei nicht mit).

## Regeln beim Einspielen

Gelten für alle Einträge der Datei (Personen, Beziehungen, Ereignisse,
weitere Namen, Quellen, Belege, Bildzuordnungen, Fremdkennungen, Rohdaten).

- **Fehlt ein Feld in der Datei, bleibt der vorhandene Wert.** Ältere Dateien
  kennen viele Felder noch nicht (Rufname, Titel, Todesursache …); sie setzen
  dort nichts zurück. Vorgaben („Geschlecht unbekannt“, „leiblich“ …) gelten
  nur für neu angelegte Einträge.
- **Ein Import leert nie eine Angabe.** Ein ausdrücklich leerer Wert (`null`,
  leerer Text) wirkt wie ein fehlender. Grund: Eigene Exporte schreiben leere
  Felder immer aus; eine alte Sicherung nähme sonst still zurück, was erst
  danach erfasst wurde. Auffangwerte zählen als leer und überschreiben
  keine genauere Angabe: Geschlecht „unbekannt“, „Ehestand unbekannt“ und
  „Sonstige“ bei Quellenart, Namensart und Beleg-Angabe. Auch ein
  Verweis auf ein Bild, das es nicht gibt, und eine unbrauchbare
  Internetadresse lassen den vorhandenen Wert stehen. Geleert wird von Hand.
- **Ein anderer, nicht leerer Wert ersetzt den vorhandenen.** `false` und `0`
  (Zweitangabe, Reihenfolge, Porträt) sind Werte, keine leeren Angaben.
- **„Überholt“ an Rohdaten wird gesetzt, aber nie zurückgenommen** — wie
  „verstorben“.
- **„Verstorben“ (`deceased`) wird nie zurückgenommen**, auch nicht durch ein
  ausdrückliches `false`.
- **Datum:** Ohne Datum in der Datei bleibt das vorhandene ganz stehen, samt
  Genauigkeit, Zusatz, Bereichsende und Wortlaut — auch wenn die Datei dazu
  Genauigkeit, Zusatz oder einen Wortlaut nennt. Fehlen Genauigkeit, Zusatz
  oder Bereichsende und steht dasselbe Datum schon da, bleiben die
  vorhandenen; ein anderes Datum gilt dann als tagesgenau. Ein anderes Datum
  (auch: andere Genauigkeit, anderer Zusatz oder anderes Ende) löst das
  vorhandene als Ganzes ab: Das alte Bereichsende entfällt, und ebenso der
  alte Wortlaut, wenn die Datei ihn ausdrücklich leer nennt — er beschrieb
  das abgelöste Datum. Fehlt der Wortlaut in der Datei, bleibt er.
- **Unverändertes wird nicht geschrieben.** Export und Einspielen ohne
  Änderung dazwischen ändern nichts, auch keine Zeitstempel. Die Zahl
  „aktualisiert“ nennt die wiedererkannten Einträge, nicht die geänderten.
- **Zusammengeführte Personen kommen nicht zurück.** Ist eine Person der Datei
  inzwischen in einer anderen aufgegangen, wird sie nicht angelegt. Die Datei
  ist dann älter als das Zusammenführen; deshalb gilt für die bleibende Person
  — auch für ihren eigenen Datensatz in der Datei — nur: Leeres füllen, wenn
  die Datei dafür genau eine Angabe hat. Abweichendes bleibt, wie es ist, und
  steht in der Vorschau. Beziehungen, Ereignisse, Namen, Belege, Bilder,
  Fremdkennungen und Rohdaten folgen der Umleitung; was beim Zusammenführen
  mit einem gleichen Eintrag zusammengefallen ist, entsteht nicht noch einmal.
  Übersprungen (mit Hinweis) werden Beziehungen, deren beide Seiten jetzt
  dieselbe Person sind.
- **Für Beziehungen gelten dieselben Regeln wie in der App:** höchstens zwei
  leibliche Eltern, kein Zyklus, nicht zugleich Partner und Elternteil. Eine
  neue Beziehung, die das verletzt, wird übersprungen; würde eine vorhandene
  durch die Datei zum dritten leiblichen Elternteil, bleibt ihre Art stehen.
  Beides steht als Hinweis in der Vorschau.
- **Gleichzeitige Änderungen:** Solange der Import schreibt, warten Änderungen
  an Beziehungen und Zusammenführungen. Hat jemand kurz vorher etwas geändert,
  das nicht zur Datei passt, bricht der Import mit Meldung ab.
- **Alles oder nichts.** Der Import läuft in einer Transaktion mit einem
  Paket in der Änderungsgeschichte. Bricht er ab, ist nichts geändert.

Nicht erkannt werden **gelöschte** Personen und Einträge: Eine alte Sicherung
legt sie wieder an (dafür ist sie da). Auch zusammengelegte doppelte
**Quellen** haben keine Umleitung und entstehen neu.

## Versionen

Formatversion 2 enthält zusätzlich je Datum Genauigkeit und Zusatz
(`birthDatePrecision`, `birthDateQualifier`, …) sowie `sources` und
`citations`. Belege werden nur für exportierte Personen und Beziehungen
mitgenommen, Quellen nur, soweit sie dafür zitiert sind (Administratoren:
alle; sonst zusätzlich die eigenen unbelegten). Ältere Exporte (Version 1)
ohne diese Felder lassen sich unverändert importieren; neue Daten daraus
gelten als tagesgenau.

Formatversion 3 enthält zusätzlich Datumsbereiche und Wortlaut (`…To`,
`…ToPrecision`, `…Phrase`), die neuen Zusätze, Rufname, Titel,
Namenszusatz, Todesursache, Heirats- und Scheidungsort, `events`
(Lebensereignisse), `personNames` (weitere Namen), Belege an Ereignissen,
`externalIds` (Fremdkennungen) und `rawRecords` (nicht zugeordnete
Importdaten) — jeweils nur für exportierte Personen, Beziehungen und Quellen.
Importläufe und ihre Herkunftsangaben gehören zur Instanz und reisen nicht
mit. Dateien der Versionen 1 und 2 lassen sich weiter unverändert importieren.

Formatversion 4 enthält zusätzlich die Bilder an Quellen (`sources[].media`,
neben dem Hauptscan `mediaId`), an Ereignissen (`events[].media`) und an
Belegen (`citations[].media`), je `{ mediaId, sortOrder }` mit Verweis auf
`media`. Sie reisen mit, wenn ihr Eintrag exportiert wird (bei der
Familienauswahl also nur an Exportiertem); der Import hängt sie ergänzend
wieder an. Dateien der Versionen 1–3 lassen sich weiter importieren.

Formatversion 6 enthält zusätzlich je Person `deceased` (Häkchen
„verstorben“ ohne Sterbedaten). Beim Einspielen
setzt `true` das Häkchen; `false` oder ein fehlender Wert nimmt es nie zurück. Dateien
älterer Versionen lassen sich weiter importieren.
