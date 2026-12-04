# Installierbare App (PWA)

**Zweck:** Der Stammbaum lässt sich auf Handy, Tablet und Rechner wie eine
App installieren — eigenes Symbol, eigenes Fenster ohne Browserleiste. Es
bleibt dieselbe Web-App mit derselben Anmeldung; es gibt **keine**
Offline-Daten und **keine** Hintergrund-Synchronisation (Entscheidung des
Eigentümers). Einzige Ausnahme: **Push-Mitteilungen** für
Geburtstags-Erinnerungen, die jeder Benutzer selbst einschaltet —
[benachrichtigungen.md](benachrichtigungen.md). Anwender-Hilfe:
[docs/anwender/16-als-app.md](../anwender/16-als-app.md) (`/hilfe/als-app`).

## Bausteine

| Datei | Aufgabe |
|---|---|
| `app/manifest.ts` | Web-App-Manifest unter `/manifest.webmanifest`; Next.js setzt `<link rel="manifest">` selbst ins Layout. |
| `public/icons/*.png`, `app/apple-icon.png` | Symbole, erzeugt von `scripts/icons.mjs` aus `app/icon.svg`. |
| `app/sw.js/route.ts` | Liefert den Service Worker unter `/sw.js` (Quelltext aus `lib/pwa/service-worker.ts`). |
| `lib/pwa/service-worker.ts` | Quelltext des Workers als reiner Text (`serviceWorkerSource`), Version (`swVersion`), Konstanten. |
| `public/offline.html` | Offline-Seite ohne Skript, ohne Daten, Symbol als Inline-SVG. |
| `components/pwa/PwaRegister.tsx` | Meldet den Worker an, merkt sich `beforeinstallprompt`; im Root-Layout. |
| `components/pwa/install-state.ts` | Gemeinsamer Stand der Installation (`useInstallMode`, `promptInstall`) für Hinweis, Seite und Menü. |
| `components/pwa/InstallHint.tsx` | Hinweis „Als App installieren“ auf der Startseite (`app/page.tsx`). |
| `app/als-app/page.tsx`, `components/pwa/InstallApp.tsx` | Seite „Als App installieren“ — Installation jederzeit von Hand, Menüeintrag „App installieren“. |
| `components/pwa/platform.ts` | `isStandalone()`, `isIos()`, `isAndroid()` — `isStandalone`/`isIos` auch für die Seite „Benachrichtigungen“. |
| `app/layout.tsx`, `app/globals.css` | Apple-Angaben, Viewport `viewport-fit=cover`, sichere Bereiche (`--safe-*`). |

## Manifest

- `id`, `start_url`, `scope`: `/`; `display: standalone`; `lang: de`.
- Name und Kurzname „Stammbaum“, Beschreibung wie die Metadaten des Layouts.
- `background_color` und `theme_color`: Papierfarbe `#f6f2ea` (`--paper`).
  Das Manifest kennt nur eine Farbe; im dunklen Modus färbt das vorhandene
  `<meta name="theme-color">` des Layouts (hell `#f6f2ea`, dunkel `#12100e`)
  die Fensterleiste. Der Startbildschirm unter Android bleibt hell.
- Symbole: 192 und 512 px als `any` (abgerundet, Ecken durchsichtig) und
  als `maskable` (randlos, Motiv auf 78 % verkleinert, damit es in der
  sicheren Zone — Kreis mit 80 % Durchmesser — liegt).
- Verknüpfungen (langes Drücken aufs Symbol, Android/Windows): **Stammbaum**
  `/tree`, **Personen** `/people`, **Karte** `/map` — Seiten, die alle
  Angemeldeten sehen. Kein Teilen-Ziel, keine Protokoll-Handler.

## Symbole (`scripts/icons.mjs`)

`node scripts/icons.mjs` liest `app/icon.svg`, entfernt Kommentare und den
`<style>`-Block (Farbwechsel im dunklen Modus — die PNGs zeigen immer die
helle Fassung, Grund `#285649`) und erzeugt mit `sharp`:
`public/icons/icon-192.png`, `icon-512.png`, `maskable-192.png`,
`maskable-512.png` und `app/apple-icon.png` (180 px, randlos, ohne
Alphakanal — iOS füllt Durchsichtiges schwarz und rundet selbst ab). Next.js
setzt für `app/apple-icon.png` den `<link rel="apple-touch-icon">`. Nur bei
einer Änderung des Symbols aufrufen; die PNGs sind eingecheckt. Das Skript
bricht ab, wenn `app/icon.svg` kein `<rect class="grund" …/>` mehr hat.

## Service Worker (`/sw.js`)

Klein und von Hand (kein Workbox). Die App zeigt private Familiendaten
hinter einer Anmeldung mit familienbasierten Rechten — deshalb speichert er
**nichts Persönliches**:

| Anfrage | Verhalten |
|---|---|
| `/offline.html` | einziger Inhalt des Caches; bei der Installation vorab geladen (`cache: "reload"`, ohne Cookies) |
| Seitenaufruf (Navigation, GET) | immer ans Netz, Antwort **nie gespeichert**; nur bei Netzfehler die Offline-Seite |
| `/api/…` (Anmeldung, MCP, Bilder, Uploads, Export/Import) | **nicht angefasst** — auch als Navigation |
| `/_next/…` (Build-Dateien, Bilder), `/sw.js` | nicht angefasst (Build-Dateien hält der HTTP-Cache des Browsers) |
| alles außer GET, Anfragen mit `Range`, fremde Herkunft | nicht angefasst |
| alles andere (RSC-Daten der clientseitigen Navigation, Symbole, Schriften) | nicht angefasst |

- Im ganzen Quelltext gibt es kein `cache.put` — einziger Speicherweg ist
  das Vorabladen der Offline-Seite. Abmelden oder ein Benutzerwechsel
  müssen deshalb nichts löschen: Es liegt nie etwas Persönliches im Cache.
- Liefert der Server einen Fehler (z. B. 502 des Reverse-Proxys), kommt
  diese Antwort durch; die Offline-Seite gibt es nur bei einem Netzfehler.
- Ereignisse `install`, `activate`, `fetch` und für Push-Mitteilungen
  ([benachrichtigungen.md](benachrichtigungen.md)):
  - `push`: zeigt die Mitteilung aus dem JSON `{ title, body, url, tag }`
    (Titel höchstens 120, Text 400 Zeichen, Symbol `/icons/icon-192.png`).
    Ohne oder mit unlesbaren Daten trotzdem eine Mitteilung „Stammbaum“ —
    Browser verlangen zu jeder Push-Nachricht eine sichtbare Mitteilung.
  - `notificationclick`: schließt die Mitteilung; Ziel nur ein Pfad dieser
    Herkunft, alles andere (fremde Adresse, `//…`, kein Text) wird zur
    Startseite. Zeigt ein Fenster der App schon das Ziel, wird es
    fokussiert; sonst das erste Fenster der App fokussiert und dorthin
    navigiert; ohne Fenster ein neues geöffnet.
  - `pushsubscriptionchange`: Hat der Browser das Abo erneuert, meldet der
    Worker das neue (mitgeliefert oder mit dem Schlüssel des alten neu
    angelegt) per `POST /api/push/subscriptions` an und das alte per
    `DELETE` ab (Sitzungs-Cookie, gleiche Herkunft); Fehler werden
    verschluckt — das alte Abo räumt sonst der nächste Versand (410) ab.
  - Kein `sync`, kein Navigation Preload. Die Push-Handler speichern nichts
    und rufen außer der An-/Abmeldung nichts ab; die Regel „nichts
    Persönliches im Cache“ gilt unverändert.

**Versionswechsel.** Version = Build-Angabe aus `lib/build-info.ts`
(`<Datum>-<Commit>`, im Image über `NEXT_PUBLIC_BUILD_DATE`/`…_SHA`); fehlt
sie (eigener Build, Mock-Umgebung), die Kennung `APP_BUILD_ID`, die
`next.config.mjs` beim Bauen fest einsetzt (Umgebungsvariable oder
Zufallskennung) — so ist jeder Build ein neuer Worker. Im
Entwicklungsserver wird gar kein Worker angemeldet. Die Version steht im
Quelltext und im Cache-Namen `stammbaum-offline-<Version>`; der Browser
vergleicht `/sw.js` Byte für Byte und installiert bei einem Unterschied den
neuen Worker. Dieser übernimmt sofort (`skipWaiting`, `clients.claim`) und
löscht beim Aktivieren alle anderen Caches mit dem Präfix
`stammbaum-offline-` (fremde Caches bleiben). `/sw.js` kommt mit
`Cache-Control: no-cache`, die Anmeldung nutzt `updateViaCache: "none"`.
Da Seiten nie aus dem Cache kommen, bleibt niemand auf einer alten
Oberfläche hängen. `SW_REVISION` im Quelltext erhöhen, wenn sich das
Verhalten des Workers ändert.

**Anmeldung** (`PwaRegister`): nur im Produktions-Build
(`process.env.NODE_ENV === "production"`), Geltungsbereich `/`. Im
Entwicklungsserver werden vorhandene Worker abgemeldet. Fehler beim
Anmelden werden verschluckt — die App läuft dann wie ohne Worker.

## Stand der Installation (`install-state`)

Hinweis, Seite und Menü lesen denselben Stand (`useInstallMode`), statt ihn
je für sich zu ermitteln:

| Stand | Bedingung (in dieser Reihenfolge) |
|---|---|
| `unknown` | Server und erstes Rendern im Browser — gleiche Ausgabe vor und nach der Hydration |
| `installed` | läuft als installierte App (`display-mode: standalone`/`fullscreen`, `navigator.standalone`) |
| `prompt` | der Browser hat `beforeinstallprompt` geliefert und das Angebot ist unverbraucht |
| `ios` | iPhone/iPad (User-Agent, iPadOS als Mac mit Touch) |
| `android` | Android ohne Angebot |
| `desktop` | alles andere ohne Angebot (Firefox, Safari am Mac, schon installiert und im Browser geöffnet, Angebot verbraucht) |

Der Hook folgt `INSTALL_PROMPT_EVENT` (Angebot da/weg, `appinstalled`) und
dem Wechsel von `display-mode: standalone`. `promptInstall()` ruft
`prompt()` auf, wartet auf `userChoice`, leert das Angebot (es gilt nur
einmal) und meldet das allen Anzeigen über `INSTALL_PROMPT_EVENT`.

## Installation von Hand (`/als-app`)

Seite „Als App installieren“ (`app/als-app/page.tsx`, Inhalt `InstallApp`),
für jeden Angemeldeten — unabhängig davon, ob der Hinweis auf der
Startseite weggeklickt wurde. Erreichbar im Menü „Verwaltung“ (auf dem
Telefon im „Menü“) als **App installieren**; der Eintrag trägt
`hideWhenInstalled` und fehlt in der installierten App. Vorbild: die
Einstellungsseite „App“ der Schwester-App des Eigentümers; hier als eigene
Seite neben „Benachrichtigungen“, weil der Stammbaum keine
Benutzer-Einstellungsseite hat (`/admin/settings` ist nur für
Administratoren).

- `prompt` → Knopf **Installieren** (öffnet den Dialog des Browsers),
  darunter alle Anleitungen zum Aufklappen. Danach Rückmeldung
  „Installiert. Öffne den Stammbaum ab jetzt über sein Symbol.“ bzw.
  „Nicht installiert …“ und die Anleitung für dieses Gerät.
- `ios` → Anleitung „Teilen → Zum Home-Bildschirm → Hinzufügen“ (Safari).
- `android`, `desktop` → kurze Anleitung über das Browsermenü bzw. die
  Adressleiste (Rechner: Chrome/Edge, Safari am Mac, Firefox nur
  Lesezeichen) und der Satz, dass ein schon installierter Stammbaum nicht
  noch einmal angeboten wird — kein toter Knopf.
- `installed` → nur „Bereits installiert.“
- Andere Geräte stehen unter „Andere Geräte“ zum Aufklappen.
- Kontexthilfe → `HELP_LINKS.alsAppMenue` (Abschnitt „Jederzeit über das
  Menü“). Keine Daten, kein Server-Aufruf; die Seite prüft nur die Anmeldung.

## Installationshinweis (`InstallHint`)

Auf der Startseite unter der Überschrift, nur clientseitig (anfangs
unsichtbar — kein Unterschied zwischen Server- und Client-Ausgabe). Zeigt
sich nur in den Ständen `prompt` und `ios`:

- **Chrome/Edge (Android, Rechner):** Hat der Browser `beforeinstallprompt`
  geliefert (`PwaRegister` hält es in `window.__stammbaumInstallPrompt` und
  meldet sich mit dem Ereignis `stammbaum-install-prompt`), erscheint
  **Installieren**; es ruft `prompt()` des Browsers auf. Das Angebot gilt
  nur einmal, danach verschwindet der Hinweis. Liefert der Browser das
  Ereignis vor der Hydration, fehlt der Knopf bis zum nächsten Laden.
- **iPhone/iPad** (User-Agent, iPadOS als Mac mit Touch): kurze Anleitung
  „Teilen → Zum Home-Bildschirm“.
- **Sonst** (Firefox, Safari am Mac …) unsichtbar; die Seite „Als App
  installieren“ und die Hilfe erklären den Weg.
- **Nicht mehr zeigen** merkt sich der Browser (`localStorage`,
  Schlüssel `stammbaum-installieren-hinweis`). In der installierten App
  (`display-mode: standalone`/`fullscreen`, `navigator.standalone`) nie.
- Kontexthilfe „Wie funktioniert das?“ → `HELP_LINKS.alsApp`.

## Eigenes Fenster und sichere Bereiche

- `app/layout.tsx`: `viewport` mit `viewportFit: "cover"`; Metadaten
  `applicationName`, `appleWebApp` (`capable`, Titel „Stammbaum“,
  Statusleiste `default` — der Inhalt beginnt unter der Statusleiste, nichts
  rutscht unter Uhr und Akku) und `formatDetection.telephone: false`.
- `app/globals.css`: `--safe-top/right/bottom/left` = `env(safe-area-inset-*)`
  (sonst 0). `<body>` hält links/rechts frei (Querformat mit Kerbe), die
  Kopfzeile (`NavBar`) oben, die Fußzeile unten (Höhe `--footer-h` plus
  `--safe-bottom`). Die Baumseite (`app/tree/page.tsx`) zieht beides von
  ihrer Höhe ab. Vollbild von Baum und Ringen hielten die Ränder schon
  vorher selbst frei. Ohne sichere Bereiche (Rechner, Browser) ändert sich
  nichts.
- Im eigenen Fenster fehlen Zurück-Knopf und Adressleiste des Browsers:
  Zurück geht über die Geste bzw. Taste des Systems; jede Seite erreicht man
  über die Kopfzeile.

## Sicherheit und Datenschutz

- **CSP** (`lib/csp.ts`): `worker-src 'self'` statt `'none'` — nötig für
  `/sw.js`; weiterhin keine Worker aus `blob:`, `data:` oder fremden
  Adressen. `manifest-src 'self'` steht ausdrücklich da (vorher Rückfall
  auf `default-src 'self'`, also gleich). Sonst unverändert, siehe
  [sicherheit.md](../sicherheit.md#content-security-policy).
- **Ohne Anmeldung erreichbar:** `/manifest.webmanifest`, `/sw.js`,
  `/offline.html`, `/icons/…`, `/apple-icon.png`. Keine Middleware-Ausnahme
  nötig: Die Anmeldung prüfen die Seiten selbst (`requireScope` u. ä.),
  `middleware.ts` setzt nur die CSP. Alle vier bekommen weiter die
  Sicherheits-Kopfzeilen und die Seiten-CSP (die Offline-Seite kommt samt
  Kopfzeilen aus dem Cache). Keine dieser Dateien enthält Nutzerdaten.
- Installation und Service Worker brauchen **https** (Ausnahme
  `localhost`). Am Reverse-Proxy ist nichts einzustellen; das Image enthält
  `public/` ohnehin.

## Tests

- `tests/pwa.test.ts`: Manifest (Felder, Farben, Verknüpfungen auf
  vorhandene Seiten, kein Teilen-Ziel), Symbole in der angegebenen Größe,
  Apple-Touch-Icon ohne Alphakanal, Offline-Seite ohne Skript und ohne
  Nachladen, Version und Maskierung im Quelltext; der Worker in einer
  nachgebildeten Worker-Umgebung: Installation lädt nur die Offline-Seite,
  Aktivieren löscht alte Caches, Navigation nie gespeichert, offline die
  Offline-Seite, `/api` (auch Anmeldung, MCP, Uploads), `/_next`, Range,
  POST und fremde Herkunft unberührt; genau die Ereignisse
  `install`/`activate`/`fetch`/`push`/`notificationclick`/`pushsubscriptionchange`,
  kein `cache.put`.
- `tests/pwa-push.test.ts`: Push-Handler in der nachgebildeten
  Worker-Umgebung — Mitteilung mit Titel/Text/Symbol/Kennung, fremde oder
  kaputte Ziele → Startseite, Mitteilung auch ohne Daten; Klick fokussiert
  ein Fenster mit dem Ziel, sonst navigiert ein vorhandenes, sonst öffnet
  ein neues; erneuertes Abo wird an- und das alte abgemeldet.
- `e2e/read/notifications.spec.ts`: echte Push-Nachricht über das
  DevTools-Protokoll an den Worker → Mitteilung.
- `tests/csp.test.ts`: `worker-src 'self'`, `manifest-src 'self'`; Offline-Seite,
  `/sw.js` und Manifest laufen durch die Middleware.
- `tests/help.test.ts`: Thema `als-app` und Ziele `HELP_LINKS.alsApp`,
  `HELP_LINKS.alsAppMenue`.
- `e2e/read/pwa.spec.ts`: Manifest, Symbole, `/sw.js` und Offline-Seite ohne
  Anmeldung (Kopfzeilen); Manifest- und Apple-Angaben auf der Anmeldeseite;
  Worker steuert die Seiten, im Cache nur die Offline-Seite; offline die
  Offline-Seite, danach „Erneut versuchen“; nach dem Abmelden (eigene
  Sitzung) nichts Persönliches im Cache; Hinweis mit nachgestelltem
  `beforeinstallprompt`, „Nicht mehr zeigen“, iPhone-Anleitung; Seite
  „Als App installieren“ über das Menü: Anleitung ohne Angebot (auch nach
  „Nicht mehr zeigen“), Knopf mit nachgestelltem Angebot samt Rückmeldung
  bei Ablehnen, iPhone-Anleitung, auf dem Telefon über das Menü mit
  44-px-Tippflächen, in der installierten App „Bereits installiert“ und
  kein Menüeintrag; installierte
  App auf dem Telefon (sichere Bereiche 47/34 px über das DevTools-Protokoll
  von Chromium, `Emulation.setSafeAreaInsetsOverride`; `display-mode:
  standalone` lässt sich dort nicht nachstellen — die Abfrage per
  `matchMedia` wird im Test beantwortet): kein Hinweis, Kopf- und Fußzeile
  frei, Menü erreichbar, Baum passt genau in den Bildschirm.
- Installierbarkeit einmalig von Hand gegen den Produktions-Build der
  Mock-Umgebung geprüft (Chromium, `Page.getInstallabilityErrors` und
  `Page.getAppManifest` über das DevTools-Protokoll): keine Fehler, Worker
  aktiv und steuernd — auf `/login` und auf `/`.

**Nicht automatisch prüfbar:** echte Geräte (iPhone/iPad, Android), eine
wirklich installierte App, die Fensterleiste im dunklen Modus, iOS mit
getrenntem Anmeldezustand der Home-Bildschirm-App.
