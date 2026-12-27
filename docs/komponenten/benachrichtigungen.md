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
| `lib/notifications/vapid.ts` | Wirksame VAPID-Einstellung (`resolvePushConfig`, `getPushConfig`): Variablen als Übersteuerung, sonst gespeichertes, selbst erzeugtes Paar (`storedVapidKeys`); Kontakt (`vapidSubject`); Aus-Schalter (`pushSwitchedOff`); Schlüsselwechsel räumt Abos ab |
| `lib/crypto/secret-box.ts` | Verschlüsselung des privaten Schlüssels in der Datenbank ([bibliotheken.md](bibliotheken.md)) |
| `lib/notifications/push.ts` | Versand über `web-push` an alle Geräte eines Benutzers (`sendToUser`), Aufräumen abgelaufener Abos |
| `lib/notifications/subscriptions.ts` | Geräte an-/abmelden und auflisten, Gerätename aus dem User-Agent |
| `lib/notifications/status.ts` | Stand für Seite und `GET /api/push` (`pushStatus`), 409 mit Grund für die API (`requirePushConfig`) |
| `app/benachrichtigungen/page.tsx`, `components/PushSettings.tsx` | Seite „Benachrichtigungen“ |
| `app/api/push/…` | API (siehe unten) |
| `lib/pwa/service-worker.ts` | Handler `push`, `notificationclick`, `pushsubscriptionchange` ([pwa.md](pwa.md)) |
| `scripts/vapid-keys.mjs` | VAPID-Schlüsselpaar für eine Übersteuerung per Variablen erzeugen (im Normalbetrieb nicht nötig) |
| `instrumentation.ts` | startet den Zeitplan beim Serverstart |

## Einrichtung (VAPID)

**Ohne Handarbeit am Server:** Push funktioniert nach dem Ausrollen ohne
zusätzliche Umgebungsvariablen. `resolvePushConfig()` bestimmt bei jedem
Bedarf (Seite, API, Lauf) die wirksame Einstellung:

1. **`PUSH_NOTIFICATIONS=off`** (auch `false`, `0`, `aus`): Push ist
   bewusst **abgeschaltet** (`reason: "disabled"`) — kein Schlüssel wird
   angelegt, der Zeitplan startet nicht. Einziger Aus-Schalter für Push
   insgesamt; `NOTIFY_AUTO=off` schaltet nur den automatischen Versand ab
   (Seite und Testmitteilung gehen weiter).
2. **Variablen als Übersteuerung:** Sind `VAPID_PUBLIC_KEY` **und**
   `VAPID_PRIVATE_KEY` gesetzt und gültig (base64url; öffentlich 65 Byte,
   beginnt mit 0x04; privat 32 Byte — wie `web-push` bzw.
   `scripts/vapid-keys.mjs` sie erzeugen), gilt dieses Paar (`source:
   "env"`) — bestehende Installationen und die Testumgebungen laufen wie
   bisher. **Teilweise gesetzt** (nur einer, oder einer ungültig): Die
   Variablen werden ignoriert, es gilt das gespeicherte Paar; einmal je
   Prozess eine Warnung im Log (ohne Werte).
3. **Sonst das gespeicherte Paar** (`source: "stored"`,
   `storedVapidKeys`): beim ersten Bedarf mit `node:crypto` (P-256) erzeugt
   und in `AppSetting` unter **`push.vapid`** abgelegt — JSON mit
   öffentlichem Schlüssel im Klartext und privatem Schlüssel **versiegelt**
   (`sealSecret`, AES-256-GCM, Schlüssel per HKDF-SHA256 aus `AUTH_SECRET`,
   Zweck `push.vapid`). Eine Migration war nicht nötig.
   - **Gleichzeitig** erste Aufrufe (zwei Anfragen, Zeitplan): Anlegen per
     `INSERT … ON CONFLICT DO NOTHING`; wer verliert, liest das gespeicherte
     — es entsteht genau ein Paar.
   - **Unlesbar** (anderes `AUTH_SECRET`, beschädigter Wert): neues Paar;
     ersetzt wird nur, wenn noch derselbe alte Wert dasteht (bedingtes
     Update) — auch hier genau ein neues Paar. Warnung im Log.
   - **Ohne `AUTH_SECRET`** wird nichts erzeugt oder ersetzt: Push ist
     `unavailable` (mit Variablen geht es weiter, dort gibt es nichts zu
     verschlüsseln).
4. **Kontakt** (`sub` im VAPID-Token, `vapidSubject`): gültiges
   `VAPID_SUBJECT` (`mailto:…` oder `https://…`; ungültig → Warnung,
   ignoriert), sonst der Ursprung von `AUTH_URL`, wenn https und nicht
   lokal (im Stack also `PUBLIC_URL`), sonst `mailto:push@stammbaum.invalid`.
   `VAPID_SUBJECT` allein ändert nur den Kontakt, nicht das Schlüsselpaar.
5. **Fehler** (Datenbank nicht erreichbar u. Ä.): `unavailable`, im Log nur
   die Art des Fehlers (Name/Code — Prisma-Meldungen können Argumente
   enthalten). Nichts wirft.

**Schlüsselwechsel und Geräte-Abos:** Ein Abo gehört immer zu dem
öffentlichen Schlüssel, mit dem der Browser es angelegt hat; zu einem
anderen Schlüssel lehnen die Push-Dienste es ab. Deshalb merkt sich die App
den wirksamen öffentlichen Schlüssel (`AppSetting` **`push.vapid.active`**,
kein Geheimnis). Ändert er sich — Variablen gesetzt, entfernt oder
getauscht, gespeichertes Paar neu erzeugt —, werden beim nächsten Bedarf
**alle** Geräte-Abos gelöscht (bedingtes Update des Merkzeichens in einer
Transaktion: genau einmal, auch bei gleichzeitigen Aufrufen). Fehlt das
Merkzeichen (erster Start mit dieser Version): Gelten Variablen, bleiben
vorhandene Abos (sie gehören zu genau diesem Paar); gilt das gespeicherte
Paar, stammen vorhandene Abos aus der Zeit davor und werden gelöscht. Auf
dem Gerät erkennt die Seite ein Browser-Abo zu einem fremden Schlüssel
(Zustand `renew`) und meldet beim Einschalten sauber neu an (siehe unten).

**Geheimhaltung:** Der private Schlüssel erscheint nie im Log, in
Fehlertexten, im Browser (`GET /api/push` liefert nur den öffentlichen),
auf `/admin/settings` (zeigt nur Schlüssel aus `lib/settings/registry.ts`;
`push.vapid` lässt sich dort weder anlegen noch ändern), in der
Änderungsgeschichte (das Anlegen wird nicht protokolliert) oder über MCP.
In der Datenbanksicherung (`pg_dump`) liegt er nur versiegelt.

**Betrieb:** Nach einer **Wiederherstellung** mit demselben `AUTH_SECRET`
gilt das gesicherte Paar weiter, die gesicherten Abos funktionieren. Mit
**geändertem `AUTH_SECRET`** (oder Wiederherstellung in eine Installation mit
anderem) ist das Paar unlesbar: neues Paar, alle Geräte schalten neu ein
([Sicherung](../betrieb/sicherung.md)).

**Mock- und Testumgebung:** `scripts/mock.mjs` setzt bei jedem Aufruf ein
eigenes Paar als Variablen und nimmt nie die Werte aus der `.env`; mit
`MOCK_VAPID=auto` (nur in der Shell) bleiben die Variablen leer — wie auf
dem Server, die App erzeugt ihr Paar selbst. Die E2E-Umgebung setzt
zusätzlich `NOTIFY_AUTO=off`. Vitest lädt die `.env` (dort gewöhnlich ohne
VAPID-Werte, aber mit `AUTH_SECRET`).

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
  durch Komma, höchstens drei Namen, dann „und 1 weitere Person“ bzw. „und N weitere Personen“.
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

1. Ohne wirksame Einstellung (abgeschaltet, nicht verfügbar) oder vor der
   Versandstunde: nichts. Fehlt das gespeicherte Paar, legt der Lauf es an.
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
mit `PUSH_NOTIFICATIONS=off` oder `NOTIFY_AUTO=off` (auch `false`, `0`,
`aus`); Schlüssel braucht er zum Start nicht.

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
| `server-off` | Push nicht nutzbar (`reason`): `disabled` (`PUSH_NOTIFICATIONS=off`) bzw. `unavailable` (kein `AUTH_SECRET`, Datenbankfehler) | Hinweis „abgeschaltet“ bzw. „gerade nicht — später erneut, sonst Administrator“ (`data-reason`), keine Geräteliste |
| `ios-install` | iPhone/iPad (auch iPadOS als Mac mit Touch) und nicht im eigenen Fenster (`display-mode: standalone`/`fullscreen`, `navigator.standalone`) | Anleitung „Zum Home-Bildschirm“, Link `HELP_LINKS.alsApp` |
| `unsupported` | kein `serviceWorker`, `PushManager` oder `Notification` | Hinweis |
| `denied` | Mitteilungen im Browser blockiert | wie man sie wieder erlaubt |
| `no-worker` | kein aktiver Service Worker binnen 4 s (Entwicklungsserver, privates Fenster) | Hinweis |
| `renew` | Browser-Abo gehört zu einem anderen öffentlichen Schlüssel (`subscription.options.applicationServerKey` ≠ Schlüssel des Servers) | Hinweis „neu einschalten“, Schalter aus |
| `off` / `on` | sonst; `on`, wenn der Browser ein Abo hat und die Erlaubnis erteilt ist | Schalter „Geburtstags-Benachrichtigungen“ |

- **Einschalten:** erst jetzt `Notification.requestPermission()`; dann
  `pushManager.subscribe` mit dem öffentlichen Schlüssel und
  `POST /api/push/subscriptions`. Scheitert die Anmeldung beim Server, wird
  das Browser-Abo wieder beendet. Hat der Browser noch ein Abo zu einem
  **fremden Schlüssel**, wird es vorher beim Server ausgetragen (404, wenn
  schon gelöscht — egal) und im Browser beendet, dann neu angelegt. Verrät
  der Browser den Schlüssel nicht, gilt ein vorhandenes Abo als passend.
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
| `GET /api/push` | Stand: nutzbar?, Grund, öffentlicher Schlüssel, eigene Geräte (legt das Paar beim ersten Aufruf an) | `{ enabled, reason, publicKey, devices }` |
| `POST /api/push/subscriptions` | dieses Gerät anmelden | 201 Gerät; 400 ungültig; 409 abgeschaltet/nicht verfügbar |
| `DELETE /api/push/subscriptions` | Gerät über `{ endpoint }` abmelden | 204; 404 nicht eigenes |
| `DELETE /api/push/subscriptions/[id]` | Gerät aus der Liste entfernen | 204; 404 nicht eigenes |
| `POST /api/push/test` | Testmitteilung an alle eigenen Geräte | `{ sent, failed, removed }`; 409 abgeschaltet/nicht verfügbar |

## Image

`web-push` ist reines JavaScript (Abhängigkeiten `asn1.js`, `http_ece`,
`https-proxy-agent`, `jws` …) und wird von Next.js in die Server-Chunks
gebündelt (im Produktions-Build geprüft: liegt in `.next/server/chunks`,
nicht unter `standalone/node_modules`; der gebündelte Versand läuft) — kein
Eintrag in `serverExternalPackages`, kein Kopierschritt im Dockerfile nötig. Das gespeicherte Paar
erzeugt die App mit `node:crypto` selbst. `scripts/vapid-keys.mjs` (nur für
die Übersteuerung) ist nicht im Image.

## Tests

- `tests/notifications-birthdays.test.ts`: 7 Tage vorher und am Tag,
  Jahreswechsel, 29. Februar (Schalt- und Nicht-Schaltjahr), Lebende,
  Genauigkeit, Sichtbarkeit, „wird 0“, Reihenfolge; Zeitzone, Sommerzeit,
  Versandstunde, Nachholen nur am selben Tag, Umgebungswerte; Text,
  Zusammenfassung, Ziel.
- `tests/notifications-push.test.ts` (ohne Datenbank, `web-push` gemockt):
  Aufruf von `web-push` mit Abo/Inhalt/VAPID/TTL, 410 löscht, ohne
  Konfiguration nichts; Zeitplan mit `NOTIFY_AUTO=off`/`PUSH_NOTIFICATIONS=off`
  aus; Gerätenamen.
- `tests/push-vapid.test.ts` (ohne Datenbank): Verschlüsselung (Rundlauf,
  Chiffrat ohne Klartext, anderes Geheimnis/Zweck/verändert → unlesbar ohne
  Details, ohne Geheimnis), erzeugtes Paar gültig und zusammengehörig,
  Schlüsselprüfung, Variablen ganz/teilweise/gar nicht, Kontakt-Ableitung,
  Aus-Schalter.
- `tests/push-vapid.db.test.ts` (Mock-Datenbank): einmal erzeugt und
  versiegelt gespeichert, danach dasselbe; privater Schlüssel nicht im Log,
  nicht in `listSettings`, kein Protokolleintrag; acht gleichzeitige erste
  Aufrufe → ein Paar; Kontakt; Vorrang der Variablen, teilweise gesetzte
  ignoriert; Wechsel Variablen ↔ gespeichert löscht die Abos genau einmal;
  erster Start mit/ohne Variablen; anderes `AUTH_SECRET` → neues Paar, Abos
  gelöscht, auch gleichzeitig nur eins; ohne `AUTH_SECRET` und abgeschaltet;
  Datenbankfehler ohne Einzelheiten im Log.
- `tests/notifications.db.test.ts` (Mock-Datenbank, Versand ersetzt):
  Geräte anmelden/übernehmen/abmelden (nur eigene), Eingabeprüfung,
  Cascade; Rechte der Kandidaten je Benutzer, nur aktive mit Abo,
  Favoriten aus `PersonFavorite`; Lauf: je Art eine Mitteilung, nur Sichtbares und
  Lebendes, Protokoll; kein Doppelversand (zweiter Lauf, zwei Läufe
  zugleich); vor der Stunde/ohne VAPID/Folgetag nichts; 410/404 löschen,
  500 zählt; nichts zugestellt → Freigabe und Nachholen; API mit Variablen,
  **ohne Variablen** (gespeichertes Paar, so wie auf dem Server) und
  abgeschaltet (409 „abgeschaltet“), fremde Geräte 404.
- `tests/pwa-push.test.ts`: Push-Handler des Service Workers (siehe
  [pwa.md](pwa.md#tests)).
- Beide E2E-Dateien laufen mit `channel: "chromium"` (volles Chromium im
  neuen Headless-Modus): Die schlanke Headless-Shell meldet die Erlaubnis
  für Mitteilungen immer als „denied“ und zeigt keine.
- `e2e/read/notifications.spec.ts`: Seite, Menü, Kontexthilfe, Zustände
  (aus, iPhone im Browser, blockiert, nicht unterstützt), echte
  Push-Nachricht über das DevTools-Protokoll (`ServiceWorker.deliverPushMessage`)
  → Mitteilung mit Titel, Text und Ziel. Der Test wartet im Worker, bis
  `showNotification` fertig ist, und fragt erst dann `getNotifications()` ab:
  Eine Abfrage während der Anzeige lässt die Mitteilung in Chromium
  verschwinden (frühere Ursache des Wackelns).
- `e2e/write/notifications.spec.ts`: Einschalten (Browser-Abo nachgebildet),
  Gerät in der Liste, Schalter nach Neuladen, Testmitteilung (nicht
  erreichbar → Meldung, Fehlerzähler), Ausschalten, Entfernen; Browser-Abo
  zu einem alten Schlüssel → Zustand `renew`, Einschalten meldet neu an.
- Ohne VAPID-Variablen (wie auf dem Server): dieselben E2E-Dateien mit
  `MOCK_VAPID=auto` in der Shell.

**Nicht automatisch prüfbar:** echte Zustellung über die Push-Dienste von
Google, Mozilla und Apple auf ein echtes Gerät, Anzeige auf dem
Sperrbildschirm, iOS (nur in der installierten App, ab iOS 16.4),
`pushsubscriptionchange` im echten Browser.
