# Push-Benachrichtigungen

**Zweck:** Ein Benutzer bekommt auf seinem Handy (installierte App) oder
Rechner eine Mitteilung, wenn eine Person, die er als **Favorit** markiert
hat und die noch lebt, Geburtstag hat — **sieben Tage vorher** und **am Tag
selbst**. Kanal ist Web-Push des Browsers (keine E-Mail). Jeder Benutzer
schaltet das je Gerät selbst ein. Anwender-Hilfe:
[docs/anwender/19-benachrichtigungen.md](../anwender/19-benachrichtigungen.md)
(`/hilfe/benachrichtigungen`).

## Bausteine

| Datei | Aufgabe |
|---|---|
| `lib/notifications/birthdays.ts` | Reine Berechnung: fällige Erinnerungen eines Stichtags (`dueBirthdayReminders`), Stichtag ab Versandstunde (`dueDay`, `notifyTiming`), Text der Mitteilungen (`birthdayMessages`), Testmitteilung (`TEST_MESSAGE`) |
| `lib/notifications/candidates.ts` | Kandidaten je Benutzer mit Abo (`favoriteBirthdayCandidates`), sichtbare Personen laden (`loadBirthdayPersons`), **Nahtstelle** `favoritePersonIdsOf` |
| `lib/notifications/run.ts` | Ein Lauf: berechnen, im Protokoll beanspruchen, verschicken, bei Misserfolg freigeben (`runBirthdayNotifications`) |
| `lib/notifications/schedule.ts` | Zeitplan im App-Prozess (`startNotificationScheduler`, `runNotificationsNow`) |
| `lib/notifications/push.ts` | VAPID aus der Umgebung (`pushConfig`), Versand über `web-push` an alle Geräte eines Benutzers (`sendToUser`), Aufräumen abgelaufener Abos |
| `lib/notifications/subscriptions.ts` | Geräte an-/abmelden und auflisten, Gerätename aus dem User-Agent |
| `lib/notifications/status.ts` | Stand für Seite und `GET /api/push` |
| `app/benachrichtigungen/page.tsx`, `components/PushSettings.tsx` | Seite „Benachrichtigungen“ |
| `app/api/push/…` | API (siehe unten) |
| `lib/pwa/service-worker.ts` | Handler `push`, `notificationclick`, `pushsubscriptionchange` ([pwa.md](pwa.md)) |
| `scripts/vapid-keys.mjs` | VAPID-Schlüsselpaar erzeugen |
| `instrumentation.ts` | startet den Zeitplan beim Serverstart |

## Einrichtung (VAPID)

- Drei Umgebungsvariablen: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (beide
  base64url, wie `web-push` sie erzeugt) und `VAPID_SUBJECT` (Kontakt für
  die Push-Dienste: `mailto:…` oder `https://…`). Erzeugen:
  `node scripts/vapid-keys.mjs mailto:…` — gibt die drei Zeilen für `.env`
  bzw. Stack aus. In `docker-compose.yml` durchgereicht, erklärt in
  `.env.example` und `stack.env.example`.
- **Fehlt einer oder ist er unbrauchbar, ist die Funktion aus:**
  `pushConfig()` liefert `null`, der Zeitplan startet nicht, `POST`
  Anmelden und Testmitteilung antworten 409, die Seite zeigt „Mitteilungen
  sind auf diesem Server noch nicht eingerichtet“. Nichts wirft.
- Schlüssel einmal erzeugen und behalten: Neue Schlüssel machen alle
  Geräte-Abos ungültig (der Push-Dienst lehnt ab, die Abos werden beim
  nächsten Versand gelöscht; Benutzer müssen neu einschalten).
- Die **Mock-Umgebung** (`scripts/mock.mjs`) erzeugt bei jedem Aufruf ein
  eigenes Paar und nimmt nie die Werte aus der `.env`; die E2E-Umgebung
  setzt zusätzlich `NOTIFY_AUTO=off`.

## Datenmodell

- **`PushSubscription`** — ein Gerät eines Benutzers: `endpoint`
  (eindeutig, Adresse beim Push-Dienst), `p256dh`, `auth`, `deviceLabel`
  („Android · Chrome“), `createdAt`, `lastSuccessAt`, `failureCount`
  (Fehlversuche in Folge außer 404/410). Cascade am Benutzer.
- **`NotificationLog`** — Versandprotokoll: `userId`, `kind`
  (`birthday-7d`/`birthday-today`), `personId`, `day` (Stichtag
  „JJJJ-MM-TT“ in `NOTIFY_TIMEZONE`), `sentAt`; **unique über
  (userId, kind, personId, day)**. Cascade am Benutzer; `personId` ohne
  Fremdschlüssel (reines Merkzeichen, darf eine gelöschte oder
  zusammengeführte Person überdauern).
- Migration `20261202000200_push_benachrichtigungen` (rein ergänzend), siehe
  [datenmodell.md](datenmodell.md).

## Geräte an- und abmelden

- **Anmelden** (`subscribe`): Eingabe wie `PushSubscription.toJSON()` des
  Browsers; geprüft wird `endpoint` (https ohne Zugangsdaten und Sonder-Port, höchstens
  2048 Zeichen, **nur Hosts bekannter Push-Dienste** — Google, Mozilla, Apple,
  Microsoft, je samt Subdomains; `isAllowedPushEndpoint`, weitere Hosts über
  `PUSH_ALLOWED_HOSTS` — damit niemand den Server Anfragen an beliebige,
  auch interne Adressen schicken lassen kann) und die
  Schlüssel (base64url, Längen). Ist die Adresse schon bekannt — dasselbe
  Gerät erneut oder vorher ein anderer Benutzer auf diesem Gerät —, wird der
  Eintrag übernommen (neuer Benutzer, neue Schlüssel, Fehlerzähler 0): Ein
  Gerät gehört immer dem, der es zuletzt angemeldet hat.
- **Abmelden** (`unsubscribe`): über die Kennung (Liste) oder die Adresse
  (Schalter auf dem Gerät), immer nur eigene; Fremdes und Unbekanntes →
  „nicht gefunden“.
- Push-Adresse und Schlüssel gehen nie an die Oberfläche zurück; die Liste
  zeigt Kennung, Gerätename, Datum, letzten Erfolg, Fehlerzähler.

## Versand (`sendToUser`)

- Eine Mitteilung (JSON `{ title, body, url, tag }`) an alle Geräte des
  Benutzers; `web-push` mit VAPID, `TTL` ein Tag, Zeitlimit 15 s.
- **404/410** vom Push-Dienst: Abo abgelaufen (App gelöscht, Erlaubnis
  entzogen) → Eintrag gelöscht. Andere Fehler: `failureCount` +1, Abo
  bleibt. Erfolg: `lastSuccessAt`, Zähler 0. Ergebnis
  `{ sent, failed, removed }`; Fehler nur ins Log.
- In Tests ersetzt `setPushSenderForTests` den Aufruf von `web-push`.

## Geburtstags-Erinnerungen

**Berechnung** (`dueBirthdayReminders(Stichtag, Personen)`), Regeln wie die
Startseite ([bibliotheken.md](bibliotheken.md), `lib/today.ts` —
`preciseDay`, `isLiving`, `observedDay` werden wiederverwendet):

- nur tagesgenaue, sichere Geburtsdaten; nur Lebende (kein Sterbedatum,
  keine Sterbeangabe, nicht über die vermutete Lebensspanne); nur Personen
  mit `visible`; jede Person einmal;
- fällig, wenn der Geburtstag genau auf den Stichtag (`birthday-today`) bzw.
  auf Stichtag + 7 Tage (`birthday-7d`) fällt — über den Jahreswechsel
  hinweg, mit dem dann erreichten Alter;
- 29. Februar: in Nicht-Schaltjahren am 28. Februar, im Schaltjahr nur am 29.;
- erst ab dem ersten Geburtstag (kein „wird 0“).

**Mitteilung** (`birthdayMessages`) — Entscheidung: **je Art und Tag eine
Mitteilung**, mehrere Personen zusammengefasst. Höchstens zwei Mitteilungen
am Tag statt eines Klingelns je Person; die Startseite listet ohnehin alle
Geburtstage.

- Titel „Geburtstag in einer Woche“ bzw. „Heute Geburtstag“.
- Text „Anna Beispiel wird heute 34“ bzw. „… wird am 8. Juni 34“, mehrere
  durch Komma, höchstens drei Namen, dann „und N weitere Person(en)“.
- Ziel: bei einer Person ihre Personenseite `/people/<id>`, bei mehreren
  die Startseite `/` (Karte „Geburtstage“).
- `tag` = Art + Stichtag: eine erneute Zustellung ersetzt die Mitteilung
  auf dem Gerät, statt sie zu stapeln.

**Zeitpunkt** (`dueDay`): Stichtag ist der heutige Kalendertag in
`NOTIFY_TIMEZONE` (Standard `Europe/Berlin`) — aber erst ab der
Versandstunde `NOTIFY_HOUR` (0–23, Standard 8); davor ist nichts fällig.
Ungültige Werte fallen auf den Standard zurück. Folge: Ein verpasster
Zeitpunkt (Server war aus) wird **am selben Tag** nachgeholt, an Folgetagen
nichts nachgeschickt.

**Lauf** (`runBirthdayNotifications`):

1. Ohne VAPID oder vor der Versandstunde: nichts.
2. Kandidaten über `favoriteBirthdayCandidates()` (siehe unten).
3. Je Benutzer die fälligen Erinnerungen berechnen und je Erinnerung einen
   `NotificationLog`-Eintrag **beanspruchen** (`INSERT … ON CONFLICT DO
   NOTHING` über `createMany` mit `skipDuplicates`). Gab es ihn schon
   (früherer Lauf, Neustart, zweite App-Instanz, gleichzeitiger Lauf), wird
   diese Erinnerung übersprungen.
4. Je Art eine Mitteilung aus den beanspruchten Erinnerungen an alle Geräte.
5. Erreichte sie **kein** Gerät (Push-Dienst nicht erreichbar, alle Abos
   abgelaufen), werden ihre Einträge wieder gelöscht — der nächste Lauf
   desselben Tages versucht es erneut. Erreichte sie mindestens ein Gerät,
   bleibt es dabei (kein zweiter Versuch für die übrigen).
6. Ein Fehler bei einem Benutzer bricht den Lauf für die anderen nicht ab.

Doppelversand ist allein durch den Unique-Index ausgeschlossen; eine
Advisory-Sperre ist nicht nötig. Ein Rest bleibt: Stirbt der Prozess
zwischen Beanspruchen und Versand, fehlt diese eine Mitteilung (lieber eine
zu wenig als doppelt).

**Zeitplan** (`startNotificationScheduler`, nach dem Muster von
`lib/search/schedule.ts`): beim Serverstart aus `instrumentation.ts`; erster
Lauf 30 s nach dem Start, danach alle 15 min; Timer mit `unref`; höchstens
ein Lauf zugleich (`runNotificationsNow` liefert sonst den laufenden);
Fehler nur ins Log, Erfolge nur, wenn etwas verschickt wurde. Startet nicht
ohne VAPID oder mit `NOTIFY_AUTO=off` (auch `false`, `0`, `aus`).

## Rechte und Datenschutz

- Kandidaten werden bei **jedem Lauf** mit den Rechten geladen, die der
  Benutzer **dann** hat (`loadScope`): `loadBirthdayPersons` grenzt schon in
  der Abfrage auf sichtbare Personen ein (`personVisibilityFilter`) und prüft
  zusätzlich mit `canViewPerson`. Ein Favorit, dessen Familie dem Benutzer
  inzwischen entzogen wurde, erzeugt keine Mitteilung — auch keine
  maskierte.
- Nur Benutzer mit Status `ACTIVE` und mindestens einem Abo.
- Die Mitteilung enthält Anzeigename und Alter — sie erscheint auf dem
  Sperrbildschirm des Geräts. Bewusst knapp, keine Orte, keine Daten
  Dritter.
- API immer nur für den angemeldeten Benutzer selbst; Antworten
  `private, no-store` (wie jede API).

## Nahtstelle zu den Favoriten

Welche Personen ein Benutzer markiert hat, liefert allein
`favoritePersonIdsOf(userId)` in `lib/notifications/candidates.ts`.
Die Funktion liest nur die `personId` des Benutzers aus `PersonFavorite`
(Paket „Favoriten“, `lib/services/favorites.ts`); Sichtbarkeit und „lebend“
prüfen `loadBirthdayPersons` und `dueBirthdayReminders` danach.

## Seite „Benachrichtigungen“ (`/benachrichtigungen`)

Für jeden Angemeldeten, im Menü „Verwaltung“ vor „Hilfe“. Kontexthilfe
`HELP_LINKS.benachrichtigungen`. `PushSettings` ermittelt clientseitig den
Zustand dieses Geräts (`data-state`):

| Zustand | Wann | Anzeige |
|---|---|---|
| `server-off` | keine VAPID-Schlüssel | Hinweis, keine Geräteliste |
| `ios-install` | iPhone/iPad (auch iPadOS als Mac mit Touch) und nicht im eigenen Fenster (`display-mode: standalone`/`fullscreen`, `navigator.standalone`) | Anleitung „Zum Home-Bildschirm“, Link `HELP_LINKS.alsApp` |
| `unsupported` | kein `serviceWorker`, `PushManager` oder `Notification` | Hinweis |
| `denied` | Mitteilungen im Browser blockiert | wie man sie wieder erlaubt |
| `no-worker` | kein aktiver Service Worker binnen 4 s (Entwicklungsserver, privates Fenster) | Hinweis |
| `off` / `on` | sonst; `on`, wenn der Browser ein Abo hat und die Erlaubnis erteilt ist | Schalter „Geburtstags-Benachrichtigungen“ |

- **Einschalten:** erst jetzt `Notification.requestPermission()`; dann
  `pushManager.subscribe` mit dem öffentlichen Schlüssel und
  `POST /api/push/subscriptions`. Scheitert die Anmeldung beim Server, wird
  das Browser-Abo wieder beendet.
- **Ausschalten:** `DELETE /api/push/subscriptions` mit der eigenen
  Adresse, dann `unsubscribe()` im Browser.
- **Deine Geräte:** Liste mit „Entfernen“ (Rückfrage); welcher Eintrag
  dieses Gerät ist, merkt sich der Browser (`localStorage`,
  `stammbaum-push-geraet`) — nur zur Markierung „(dieses Gerät)“. Wird dieses
  Gerät entfernt, endet auch das Browser-Abo.
- **Testmitteilung senden:** `POST /api/push/test`; meldet erreichte,
  nicht erreichte und entfernte Geräte; nichts erreicht → als Fehler.

## API

Alle über `route(null, …)` (angemeldet, Herkunftsprüfung für schreibende
Anfragen, Anfragegrenzen), immer für den angemeldeten Benutzer selbst.

| Methode und Pfad | Zweck | Antwort |
|---|---|---|
| `GET /api/push` | Stand: eingerichtet?, öffentlicher Schlüssel, eigene Geräte | `{ enabled, publicKey, devices }` |
| `POST /api/push/subscriptions` | dieses Gerät anmelden | 201 Gerät; 400 ungültig; 409 ohne VAPID |
| `DELETE /api/push/subscriptions` | Gerät über `{ endpoint }` abmelden | 204; 404 nicht eigenes |
| `DELETE /api/push/subscriptions/[id]` | Gerät aus der Liste entfernen | 204; 404 nicht eigenes |
| `POST /api/push/test` | Testmitteilung an alle eigenen Geräte | `{ sent, failed, removed }`; 409 ohne VAPID |

## Image

`web-push` ist reines JavaScript (Abhängigkeiten `asn1.js`, `http_ece`,
`https-proxy-agent`, `jws` …) und wird von Next.js in die Server-Chunks
gebündelt (im Produktions-Build geprüft: liegt in `.next/server/chunks`,
nicht unter `standalone/node_modules`; der gebündelte Versand läuft) — kein
Eintrag in `serverExternalPackages`, kein Kopierschritt im Dockerfile nötig. `scripts/vapid-keys.mjs` ist nicht im
Image; Schlüssel auf einem Rechner mit dem Repository erzeugen.

## Tests

- `tests/notifications-birthdays.test.ts`: 7 Tage vorher und am Tag,
  Jahreswechsel, 29. Februar (Schalt- und Nicht-Schaltjahr), Lebende,
  Genauigkeit, Sichtbarkeit, „wird 0“, Reihenfolge; Zeitzone, Sommerzeit,
  Versandstunde, Nachholen nur am selben Tag, Umgebungswerte; Text,
  Zusammenfassung, Ziel.
- `tests/notifications-push.test.ts` (ohne Datenbank, `web-push` gemockt):
  VAPID-Prüfung, Aufruf von `web-push` mit Abo/Inhalt/VAPID/TTL, 410
  löscht, ohne Konfiguration nichts; Zeitplan abschaltbar; Gerätenamen.
- `tests/notifications.db.test.ts` (Mock-Datenbank, Versand ersetzt):
  Geräte anmelden/übernehmen/abmelden (nur eigene), Eingabeprüfung,
  Cascade; Rechte der Kandidaten je Benutzer, nur aktive mit Abo,
  Favoriten aus `PersonFavorite`; Lauf: je Art eine Mitteilung, nur Sichtbares und
  Lebendes, Protokoll; kein Doppelversand (zweiter Lauf, zwei Läufe
  zugleich); vor der Stunde/ohne VAPID/Folgetag nichts; 410/404 löschen,
  500 zählt; nichts zugestellt → Freigabe und Nachholen; API mit und ohne
  VAPID, fremde Geräte 404.
- `tests/pwa-push.test.ts`: Push-Handler des Service Workers (siehe
  [pwa.md](pwa.md#tests)).
- Beide E2E-Dateien laufen mit `channel: "chromium"` (volles Chromium im
  neuen Headless-Modus): Die schlanke Headless-Shell meldet die Erlaubnis
  für Mitteilungen immer als „denied“ und zeigt keine.
- `e2e/read/notifications.spec.ts`: Seite, Menü, Kontexthilfe, Zustände
  (aus, iPhone im Browser, blockiert, nicht unterstützt), echte
  Push-Nachricht über das DevTools-Protokoll (`ServiceWorker.deliverPushMessage`)
  → Mitteilung mit Titel, Text und Ziel.
- `e2e/write/notifications.spec.ts`: Einschalten (Browser-Abo nachgebildet),
  Gerät in der Liste, Schalter nach Neuladen, Testmitteilung (nicht
  erreichbar → Meldung, Fehlerzähler), Ausschalten, Entfernen.

**Nicht automatisch prüfbar:** echte Zustellung über die Push-Dienste von
Google, Mozilla und Apple auf ein echtes Gerät, Anzeige auf dem
Sperrbildschirm, iOS (nur in der installierten App, ab iOS 16.4),
`pushsubscriptionchange` im echten Browser.
