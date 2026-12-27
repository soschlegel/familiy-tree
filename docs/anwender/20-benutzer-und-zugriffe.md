# Benutzer und Zugriffe

Für Administratoren: wie du jemanden einlädst, was er sehen darf, und wann du einen Zugang sperrst oder löschst.

Beides findest du im Menü unter **Verwaltung**: Auf der Seite **Benutzer** stehen alle Zugänge, auf **Familien und Zugriffe** die Familien und wer welche Familie sehen darf. Die Rollen und Familienrechte selbst erklärt [Erste Schritte](01-erste-schritte.md#rollen-betrachter-bearbeiter-administrator).

## Jemanden einladen

1. Öffne **Verwaltung → Benutzer** und tippe auf **Benutzer einladen**.
2. Trag die **E-Mail-Adresse** ein, mit der sich die Person anmelden wird, zum Beispiel `onkel.paul@example.org`. Einen **Anzeigenamen** wie „Onkel Paul“ kannst du dazuschreiben — sonst übernimmt die App den Namen des Google- oder GitHub-Kontos bei der ersten Anmeldung.
3. Wähle die **Rolle**: Betrachter, Bearbeiter oder Administrator.
4. Lege unter **Familien** gleich fest, was die Person je Familie darf: **kein Zugriff**, **lesen** oder **bearbeiten**. Bei Administratoren entfällt das — sie sehen ohnehin alles.
5. Wenn du weißt, wer die Person im Stammbaum ist, such sie unter **Person im Stammbaum** heraus. Dann zeigen Baum und Personenseiten ihr gleich den Verwandtschaftsgrad.
6. Tippe auf **Einladen**.

Beim Einladen geht keine E-Mail hinaus — sag der Person Bescheid, dass sie sich jetzt anmelden kann (siehe [Anmelden](01-erste-schritte.md#anmelden)). Bis zur ersten Anmeldung steht bei ihr „eingeladen“. Danach siehst du unter **Anmeldung**, wann sie sich zuletzt angemeldet hat — in der Uhrzeit deines eigenen Geräts.

> **Gut zu wissen:** Ohne Familie sieht ein neuer Benutzer nach der Anmeldung noch niemanden. Das ist Absicht — eine vergessene Einstellung gibt nichts frei.

## Die Benutzerkarten

Auf **Benutzer** hat jeder Zugang eine eigene Karte: oben der Name, darunter klein die E-Mail-Adresse, rechts der Stand (**eingeladen**, **aktiv** oder **gesperrt**). Auf der Karte kannst du:

- die **Rolle** und den **KI-Zugang** umstellen — das gilt sofort (mehr zum KI-Zugang unter [KI-Zugang](10-ki-zugang.md)),
- unter **Familien** sehen, was die Person je Familie darf, und mit **ändern** zu ihren Zugriffen springen,
- unter **Person** festlegen, wer sie im Stammbaum ist (**zuordnen** oder **ändern**),
- unter **Schlüssel** ihre KI-Schlüssel aufklappen und bei Bedarf widerrufen,
- mit **E-Mail ändern** eine vertippte Adresse berichtigen — nur, solange sich die Person noch nie angemeldet hat.

Deine eigene Rolle kannst du nicht ändern, und dich selbst nicht sperren oder löschen; das muss ein anderer Administrator tun.

## Zugriffe je Familie

Auf **Familien und Zugriffe** steht oben je Familie eine Karte mit der Zahl ihrer Personen und Benutzer; dort legst du mit **Anlegen** auch neue Familien an.

Darunter hat jeder Benutzer eine Karte mit einem Auswahlfeld je Familie: **kein Zugriff**, **lesen** oder **bearbeiten**. Jede Änderung gilt sofort — die Person muss sich nicht neu anmelden. Administratoren haben hier keine Auswahl, sie sehen und ändern alle Familien.

## Sperren oder löschen

Am Ende jeder Benutzerkarte stehen **Sperren** und, deutlich abgesetzt, **Löschen …**. Beide fragen vorher nach.

- **Sperren** beendet den Zugang sofort: Die Person wird abgemeldet und kann sich nicht mehr anmelden. Rolle, Familien, Person und KI-Schlüssel bleiben gespeichert — mit **Entsperren** ist alles wieder wie vorher. Nimm das, wenn jemand nur vorübergehend nicht hinein soll.
- **Löschen …** entfernt den Zugang endgültig. Die Rückfrage zählt auf, was mitgelöscht wird (Familienrechte, KI-Schlüssel, Anmeldungen, Favoriten, Geräte für Benachrichtigungen) und was bleibt: alle Personen im Stammbaum, die Änderungsgeschichte, hochgeladene Bilder und Quellen. Wieder hinein kommt die Person erst mit einer neuen Einladung.

Den eigenen Zugang und den letzten aktiven Administrator kannst du nicht löschen; der Grund steht dann neben dem Knopf.

Auch eine **Familie** löschst du mit **Löschen …** auf ihrer Karte. Die Personen bleiben erhalten; wer danach zu keiner Familie mehr gehört, ist nur noch für Administratoren sichtbar (siehe [Datenschutz](11-datenschutz.md#personen-ohne-familie)).
