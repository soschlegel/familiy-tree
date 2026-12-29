# Oberflächen-Komponenten (`components/`) und Gestaltungssystem

Beschreibung jeder Datei in `components/` (React-Komponenten und Helfer) sowie
des Gestaltungssystems in `app/globals.css`. Je Komponente: Zweck, Einsatzort,
Props/Daten, Verhalten (Interaktion, Zustände, Tastatur, Telefonbreite,
Barrierefreiheit), Server- oder Client-Komponente, aufgerufene API-Routen und
zugehörige Tests.

Code bleibt die Wahrheit: Weicht er von dieser Beschreibung ab, gilt der Code,
und die Beschreibung wird im selben Commit berichtigt (siehe `AGENTS.md`,
Abschnitt 1). Seiten und API-Routen selbst stehen in
[seiten-und-api.md](seiten-und-api.md), die Server-Dienste in
[dienste.md](dienste.md), Hilfsbibliotheken unter `lib/` in
[bibliotheken.md](bibliotheken.md), Werkzeuge, Betrieb und Testaufbau in
[betrieb-und-tests.md](betrieb-und-tests.md).

## Inhalt

- [Stammbaum und Karte](#stammbaum-und-karte) — `FamilyTree`, `AncestorRings`, `RingsSlotLabel`, `RingsPrintSheet`, `TreeViewSwitch`, `tree-url`, `useTreeFullscreen`, `PersonNode`,
  `OriginChips`, `MarriageNode`, `MarriageEdge`, `ParentEdge`, `ReferenceLines`,
  `ReferenceChip`, `ReferencePanel`, `KinshipPersonField`, `KinshipDiagram`,
  `kinship-url`, `MapExplorer`, `MapBackdrop`, `ReferenceBar` (mit `ReferenceChooser`, `reference-cookie`), `LifePathMap`, `Avatar`, `gender-style`,
  `TimelineHistory`, `HistoryToggle`, `HistoryAiNote`
- [Gestaltungssystem: app/globals.css](#gestaltungssystem-appglobalscss)
- [Personen, Ereignisse, Quellen und Medien](#personen-ereignisse-quellen-und-medien)
  — `useEditForm`, `EditConflict`, `PersonForm`, `DateInput`, `EventSection`, `CitationSection`,
  `CitationLink`, `NameVariants`, `PersonFamilies`, `RelationshipEditor`,
  `PersonChanges`, `PersonRoots`, `PersonBiography`, `DonutChart` (mit `DonutLegend`), `StatisticsCharts`, `RecordCards`, `TodayList`, `PersonOrigin`, `SearchPicker`, `PersonPicker`, `SourcePicker`, `AttachedMedia`, `MediaGallery`,
  `DeletePersonButton`, `PersonManage`, `FlowSections`, `SelfPersonButton`, `FavoriteButton` (mit `StarIcon`), `SourceForm`, `DeleteSourceButton`
- [Rahmen und Helfer](#rahmen-und-helfer) — `NavBar`, `PwaRegister`, `InstallHint`, `InstallApp` (mit `pwa/install-state`, `pwa/platform`), `PageLoading`,
  `AutoSubmit`, `api-client`, `useDismiss`, `LocalTime`, `ai-access-labels`,
  `WhatsNewDialog`, `ReleaseNoteList`, `DisclosureIcon`, `PhoneDisclosure`, `HelpLink` (mit `HelpAnchor`, `FooterHelpLink`), `HelpWindow`, `ModalDialog`,
  `help-render`
- [Import, Export, Dubletten und Zusammenführen](#import-export-dubletten-und-zusammenführen)
  — `GedcomImport`, `ImportLinkSuggestions`, `GedcomExportDialog`, `DataSection` (mit `FoldedCard`), `RememberedFold` (mit `RememberedFolds`), `DataExport` (mit `GedcomFormatInfo`), `BackupImport` (mit `backup-upload`), `ImportHistory`, `ImportRawData`, `import-batches`,
  `ImportSources`, `DuplicateEntriesCleanup`, `ConnectImports`, `OriginOverview`, `DuplicateBanner`, `DuplicateList`, `MergeView`,
  `MergeDialog`, `FollowUpDuplicates`, `ChangeSetList`, `ChangeEntryList`
- [Verwaltung und KI-Zugang](#verwaltung-und-ki-zugang) — `UserAdmin`,
  `FamilyAdmin`, `UserIdentity`, `ConfirmDialog`, `PlaceAdmin` (exportiert `PlaceAutoAssign` und `PlaceTable`),
  `SettingsAdmin`, `SearchIndexAdmin`, `HistoryAdmin` (mit `HistoryAreaPicker`), `AiAccessManager`, `AiConnectGuide`, `ApiTokenList`,
  `PushSettings`

## Stammbaum und Karte

### Zusammenspiel der Stammbaum-Ansichten

Die Baumseite `app/tree/page.tsx` (Server-Komponente) entscheidet anhand der Adresse, welche Daten sie lädt, und übergibt sie an eine Client-Komponente: `FamilyTree` für Fokus, Generationen und Zeitstrahl, `AncestorRings` für die Ansicht „Ringe“. Die drei React-Flow-Ansichten teilen sich Werkzeugleiste, Knoten- und Kantentypen; sie unterscheiden sich nur in Datenmenge und Layout. Die Ringe sind ein eigenes Inline-SVG mit eigener, schmalerer Werkzeugleiste; Ansichtsumschalter (`TreeViewSwitch`), Adressbau (`components/tree-url.ts`), Vollbild (`useTreeFullscreen`) und die Leiste „Bezugsperson“ (`ReferenceBar`) sind gemeinsam. Die Mitte wird nicht gemerkt: ohne `focus` steht die Bezugsperson in der Mitte.

**URL-Parameter und Cookies**

- `view` — `generations` oder `timeline` zeigen den ganzen Baum, `rings` die Ringe; jeder andere Wert (oder keiner) die Fokus-Ansicht.
- `focus` — Fokusperson (Fokus-Ansicht), Person, auf die der ganze Baum zentriert wird, bzw. Mitte der Ringe. Geprüft gegen ein ID-Muster.
- `richtung=nachfahren` (Standard „vorfahren“), `generationen` (3–7, Standard 5, bei den Nachfahren 4) und `farbe=wurzeln` (Standard „nach Linie“) — nur Ansicht „Ringe“ (`RINGS_DIRECTION_PARAM`, `RINGS_GENERATION_PARAM`, `RINGS_COLORING_PARAM` in `lib/ancestor-rings.ts`); Standardwerte lässt `treeUrl` weg.
- `up`, `down` — Tiefe der Vorfahren bzw. Nachkommen in der Fokus-Ansicht (1–4, Standard 2, `FOCUS_DEPTH` in `lib/focus-tree.ts`). Standardwerte lässt `treeUrl` (exportiert aus `FamilyTree.tsx`) weg, damit Adressen kurz bleiben.
- `bezug` — andere Bezugsperson (Einstieg „Baum aus dieser Sicht“); `ReferenceChip` merkt sie im Cookie wie eine Wahl über „Andere Person …“. `bezug=ich` kehrt zur eigenen Person zurück.
- `herkunft=1` — Schalter „Herkunft“ (`ORIGIN_PARAM` in `lib/origin.ts`). Nur für Bearbeiter und Administratoren (`canSeeOrigin`); bei anderen wirkt die Adresse nicht. Nur dann lädt der Server die Zuordnung (`loadTreeOrigin`, in der Fokus-Ansicht nur für den Ausschnitt). `treeUrl` trägt den Parameter bei allen Baum-Links mit, solange der Schalter an ist; kein Cookie.
- `vollbild=1` — Vollbild der Baumfläche (`FULLSCREEN_PARAM` in `components/useTreeFullscreen.ts`). Wertet nur der Browser aus (`useSearchParams`), der Server ignoriert ihn. `treeUrl` trägt ihn wie `herkunft=1` bei allen Baum-Links mit, solange das Vollbild an ist.
- `denied` — nur für den Hinweis „fehlende Berechtigung“ der Seite.
- Cookies: `tree-lines` (Schalter „Linien“, `LINES_COOKIE`), `tree-bezug` (gewählte Bezugsperson für Baum, Karte, Fortschritt und Personenseiten, `REFERENCE_COOKIE`), `zeitgeschichte` (Schalter „Zeitgeschichte“, `HISTORY_COOKIE`; `0` = aus, gilt auch für Karte und Lebenslauf). Gesetzt werden sie im Browser von `FamilyTree`, `ReferenceBar`/`ReferenceChip` (über `components/reference-cookie.ts`) bzw. `useHistoryToggle`, gelesen vom Server. Das frühere Cookie `tree-focus` (gemerkte Mitte) gibt es nicht mehr; ein alter Wert im Browser wird ignoriert.

**Datenfluss**

- Der Server lädt einmal den Graphen der sichtbaren Personen (`loadGraph` aus `lib/services`) und bestimmt die Bezugsperson (`resolveReference`, Vorrang Adresse vor Cookie vor eigener Person).
- **Fokus-Ansicht:** `loadFocusTree` liefert nur den Ausschnitt um die Fokusperson (Personen, Beziehungen und je Person Generation, Rolle sowie Anzahl verborgener Eltern/Kinder jenseits des Ausschnitts). Mitte: `focus` aus der Adresse, sonst die Bezugsperson, ohne sie die Startperson; ein nicht vorhandener oder gesperrter `focus` ergibt den Hinweis „Person nicht gefunden“ statt eines Baums.
- **Generationen/Zeitstrahl:** `loadTree` liefert den ganzen (maskierten) Bestand; gesperrte Personen sind Platzhalter mit `restricted`. Dazu die Zeitgeschichte (`listHistoryEventsForTree`, wenige Dutzend Einträge; Ereignisse ohne Bezug zu den Orten der sichtbaren Personen mit `foreign`) für die Marken am Zeitstrahl. Zwischen Generationen und Zeitstrahl wechselt der Browser ohne neues Laden (nur die Adresse wird per `replaceState` nachgeführt); der Wechsel zwischen Fokus und ganzem Baum ist eine Navigation, weil sich die Daten ändern.
- Zur Bezugsperson berechnet der Server `referenceView` (Verwandtschaftsbegriffe je sichtbarer Person, vier Großeltern, Ahnenlinien je Person) — in der Fokus-Ansicht beschränkt auf die Personen des Ausschnitts.
- **Ringe:** kein `loadGraph`, kein `referenceView`, keine Familienliste und keine Zählzeile über dem Baum. `loadAncestorRings` (`lib/services/ancestor-rings.ts`) lädt nur die Vorfahren der Mitte, Generation für Generation. Mitte wie in der Fokus-Ansicht: angefragte Person (`focus`) → Bezugsperson → `defaultRingsRootId` (jüngste sichtbare Person mit leiblichen Eltern); eine angefragte, aber fehlende oder gesperrte Person ergibt „Person nicht gefunden“ (mit Link „Ringe öffnen“). Die Bezugsperson wird dafür ohne Graph geprüft (`resolveReference` mit Datenbankabfrage je Kandidat).

**Layout (lib/)**

- `lib/tree-layout.ts` — gemeinsame Typen (`TreeData`, `TreePerson`, `LayoutNode`, `MarriageInfo`), Kartenmaße `NODE_WIDTH`/`NODE_HEIGHT`, Anzeigehilfen `lifeSpan`, `formatDate`.
- `lib/layout-generations.ts` — `layoutGenerations` (Ebenen nach Abstammung, Paare als Doppelkarten, Treffpunkte, Korridore über übersprungene Ebenen, Linienführung mit `lib/tree-lines.ts`) und `layoutTimeline` (senkrechte Jahresachse, Hochzeiten als eigene Ereignisse mit Positionen und Achsenmarken).
- `lib/focus-tree.ts` — Auswahl des Ausschnitts und `layoutFocus` (dasselbe Layout mit fest vorgegebenen Ebenen relativ zur Fokusperson), dazu `FOCUS_DEPTH`, `parseDepth`, Typ `TreeView`.
- `lib/reference.ts` — Linien-Schlüssel und -Beschriftungen (`LINE_KEYS`, `LINE_CODE` VV/VM/MV/MM, `LINE_LABEL`), `edgeLine` (Farbe einer Eltern-Kind-Verbindung), Cookie-Namen, Typ `ReferenceSummary` und `oneOffPerson` (einmalige Ansicht per `?person=`).
- `lib/partner-labels.ts` — Symbole, Bezeichnungen und Linienbild je Partnerschaftsart (verheiratet, unverheiratet, geschieden, Ehestand unbekannt).
- `lib/graph.ts` bzw. `lib/services/graph-data.ts` — Graph-Index, auf dem Server-Dienste (Fokus, Bezugsperson, Karte) rechnen; von den Komponenten nicht direkt benutzt.

`FamilyTree` berechnet das Layout im Browser (in `useMemo`, abhängig nur von Daten, Filter und Ansicht — nicht von der Suche) und übersetzt es in React-Flow-Knoten und -Kanten.

**Knoten und Kanten**

- Knotentypen: `person` (`PersonNode`; eine Person oder Doppelkarte eines Paares), `junction` (`JunctionNode` aus `MarriageNode.tsx`; Treffpunkt, an dem beide Elternlinien zusammenlaufen und sich auf die Kinder verteilen), `marriage` (`MarriageNode`; nur im Zeitstrahl, Hochzeit als Ereignis auf ihrem Datum).
- Kantentypen: `marriage` (`MarriageEdge`; Ehe zwischen zwei getrennt stehenden Knoten, unter der Kartenreihe herumgeführt) und `parent` (`ParentEdge`; Abstammung, Treffpunkt-Zuläufe/-Abgänge und im Zeitstrahl die Anbindung der Partner an ein Hochzeitsereignis, Variante `event`).
- Absorbierte Paare (Doppelkarte) tragen ihre Ehe nicht als Kante, sondern als Verbindungsstück in der Karte (`MarriageLink` in `PersonNode.tsx`).
- Im Zeitstrahl ersetzt `FamilyTree` die direkte Ehe-Kante eines Paares durch zwei Ereignis-Kanten zum Hochzeitsknoten (Wege aus `eventRoutes`). Der Hochzeitsknoten hat die feste Breite `EVENT_BOX.width`, damit die Linien in seiner Mitte enden.

**Linienfarben**

- Art der Elternschaft je Linie (`PARENT_EDGE_STYLE` in `ParentEdge.tsx`): leiblich grau durchgezogen, Adoption Akzentgrün gestrichelt, Stiefkind Messing gepunktet, Pflegekind Violett Strich-Punkt. Bündelt eine Linie mehrere Beziehungen, gilt sie als leiblich, sobald eine davon leiblich ist (`lineSubtype` in `FamilyTree`).
- Partnerschaften: Rosa durchgezogen, geschieden grau gestrichelt, „Ehestand unbekannt“ gepunktet (Linienbild aus `partnerLineStyle`).
- Hochzeitsereignis-Anbindung: Rosa gestrichelt.
- Ahnenlinien (Schalter „Linien“): Eltern-Kind-Kanten einer Ahnenkette in der Farbe ihrer Großeltern-Linie (`--line-ff` … `--line-mm`), etwas dicker; das Strichmuster der Elternschaftsart bleibt.
- Während einer Suche im ganzen Baum werden alle Kanten stark zurückgenommen.

**Referenzpersonen und Referenzlinien**

- Die Bezugsperson wird über `ReferenceContext` (aus `ReferenceLines.tsx`) an alle Karten verteilt, nicht über Knotendaten — so muss React Flow beim Umschalten der Linien keine Knoten neu anlegen.
- Favoriten des Benutzers (nur sichtbare, nur die im gezeigten Baum) kommen als Kennungsliste `favoriteIds` vom Server und werden über `FavoritesContext` (aus `PersonNode.tsx`) verteilt — ebenfalls ohne Knotendaten. Die Karte trägt dann einen kleinen Stern unten rechts am Porträt (`tree-favorite`, `data-favorite`); er belegt keine Stelle, die Linien (oben, links), Herkunft (unten rechts) oder Randhinweise (oben/unten links) nutzen, und wird mit der Karte gedimmt. Die Ringe zeigen keine Sterne (eigene SVG-Ansicht ohne Karten).
- Jede sichtbare Karte zeigt darunter den Verwandtschaftsbegriff zur Bezugsperson; die Bezugsperson selbst ist gestrichelt umrandet („Bezugsperson“ bzw. „ich · Bezugsperson“).
- Mit „Linien“ tragen Vorfahren Tönung, Randstreifen und Kurzzeichen ihrer Großeltern-Linie; die Legende nennt die vier Großeltern (`LineLegend`).
- Oben auf der Seite zeigt die Leiste `ReferenceBar` in allen vier Ansichten, aus wessen Sicht der Baum gerade gezeigt wird, und wählt mit „Andere Person …“ eine andere Bezugsperson (sie rückt dann in die Mitte). Den Namen liefert `summarizeReference` (bei den Ringen ohne Graph mit einer kleinen Abfrage).

**Herkunft (Schalter „Herkunft“)**

- Verteilt über `TreeOriginContext` (aus `OriginChips.tsx`), nicht über Knotendaten — Hervorheben legt keine Knoten neu an.
- Jede bearbeitbare Karte trägt unten rechts Chips mit dem Buchstaben ihrer Importe (bzw. gestricheltes „H“ für „von Hand erfasst“); Personen aus mehreren Importen (Verbindungspersonen) bekommen außen einen doppelten Rand. Nur lesbare Personen bleiben ohne Herkunft.
- „Linien“ und „Herkunft“ gehen gleichzeitig und belegen getrennte Stellen: Linien = Tönung, Streifen links, Kurzzeichen oben; Herkunft = Chips unten rechts, Ring außen.
- Die Legende (`OriginLegend`) nennt nur Importe, die in der Ansicht vorkommen, mit Zahl der Personen; ein Klick hebt deren Personen hervor (alle anderen treten zurück), ein zweiter hebt es auf.

### components/FamilyTree.tsx

**Zweck:** Interaktive Stammbaumfläche für die drei React-Flow-Ansichten (Fokus, Generationen, Zeitstrahl) samt Werkzeugleiste, Suche, Familienfilter, Legende, Fokus-Verlauf und Jahresachse. Exportiert außerdem `treeUrl` weiter (Adressbau der Baumseite, definiert in `components/tree-url.ts`).

**Wo eingesetzt:** `app/tree/page.tsx` — je einmal für die Fokus-Ansicht und für den ganzen Baum (mit unterschiedlichem `key`, damit beim Wechsel neu aufgebaut wird).

**Props/Daten:** Baumdaten (ganzer Baum oder Fokus-Ausschnitt mit Mitgliedsangaben), die aktive Ansicht, die Liste der sichtbaren Familien für den Filter, optional eine zu zentrierende Person, die Bezugsperson samt Verwandtschaft (oder keine), den Anfangszustand des Schalters „Linien“ aus dem Cookie, `canOrigin` (Schalter „Herkunft“ zeigen), `origin` (Herkunft der gezeigten Personen, nur bei eingeschaltetem Schalter), `history` (Zeitgeschichte, nur im ganzen Baum) und `initialHistory` (Schalter „Zeitgeschichte“ aus dem Cookie, Standard an).

**Verhalten:**

- *Ansichtsumschalter* „Fokus / Generationen / Zeitstrahl / Ringe“ (`TreeViewSwitch`) als Knopfgruppe mit `aria-pressed`. „Ringe“ navigiert mit der Fokusperson bzw. der zuletzt gewählten Person zur Ansicht `view=rings` (eigene Daten, eigene Komponente `AncestorRings`). In der Fokus-Ansicht zusätzlich Auswahlfelder „Vorfahren“/„Nachkommen“ (Tiefe, ersetzt die Adresse) und ein Link „Ganzer Baum“; im ganzen Baum stattdessen „Alles zeigen“ (passt alles ein).
- *Fokus-Navigation:* Klicks auf Fokus-Verweise führt die Komponente selbst aus (Mittel-/Strg-Klick bleibt beim Browser). Der neue Ausschnitt wird so verschoben, dass die angeklickte Karte stehen bleibt; bekannte Karten gleiten an ihre neue Position, neue blenden ein (Übergang abgeschaltet bei `prefers-reduced-motion`). Danach rückt der Blick auf die Kernfamilie (Fokus, Eltern, Kinder), passt bei ausreichender Größe den ganzen Ausschnitt ein und hält sonst eine lesbare Zoomstufe.
- *Adresse und Gedächtnis:* Die Fokusperson wird im Cookie gemerkt; hat der Server die Person selbst gewählt, wird die Adresse per `replaceState` ergänzt. Ein Fokus-Verlauf (bis zu vier zuletzt besuchte Personen) liegt bewusst nur im Speicher der laufenden Sitzung und erscheint oben als „Im Fokus: … · zuletzt: …“.
- *Suche:* Kombinationsfeld mit Trefferliste (max. 8). Im ganzen Baum sucht sie lokal (alle Wörter im Namen, gesperrte Personen ausgenommen), dimmt Nicht-Treffer und zentriert auf den gewählten Treffer. In der Fokus-Ansicht fragt sie verzögert den Server und stellt den Treffer in den Mittelpunkt. Pfeiltasten bewegen die Auswahl, Enter wählt, Escape schließt erst die Liste und leert beim zweiten Mal das Feld; Trefferzahl wird über `aria-live` angesagt.
- *Familienfilter* (nur ganzer Baum, Mehrfachauswahl, bleibt beim Ankreuzen offen; „Alle Familien“ hebt auf und schließt). Beziehungen bleiben nur, wenn beide Personen übrig sind. In der Fokus-Ansicht deaktiviert und auf dem Telefon ausgeblendet. Schließen bei Klick daneben, Escape oder Fokusverlust über `useDismiss`.
- *„Ehen zeigen“:* aus = Partnerbeziehungen entfernt, Paare werden getrennt und Generationen richten sich nur nach Abstammung; in der Fokus-Ansicht blendet es Partner ohne gemeinsames Kind im Ausschnitt aus (Logik in `layoutFocus`).
- *„Linien“* (nur mit Bezugsperson): färbt Ahnenketten (ihre Kästen ordnet der ganze Baum mit Bezugsperson immer nah beieinander an, `lineageOf`, auch bei ausgeschaltetem Schalter — Umschalten verschiebt nichts), merkt sich den Zustand im Cookie und klappt die Legende auf.
- *„Herkunft“* (nur mit `canOrigin`): Kontrollkästchen, das zur Adresse mit bzw. ohne `herkunft=1` navigiert — der Haken folgt der Adresse, wechselt also erst, wenn der Server die Zuordnung geladen hat. An klappt auf breiten Bildschirmen die Legende auf; hervorgehobener Import nur im Speicher der Seite.
- *Legende* (unten links, aufklappbar über einen Knopf mit `aria-expanded` und `DisclosureIcon`): Arten der Elternschaft, Partnerschaftsarten, „nicht freigegeben“, „dein Favorit“ (Stern, mit Kontexthilfe `/hilfe/favoriten`, `legend-favorite`), Geschlechtsfarben, Klickverhalten je Ansicht; bei aktiver Herkunft zuerst die Herkunfts-Legende, bei aktiven Linien die Großeltern-Legende. Auf dem Telefon bleibt bei Linien oder Herkunft nur deren Legende; sind beide an, entfällt die allgemeine Liste auch auf breiten Bildschirmen. Anfangs offen nur auf breiten Bildschirmen und nicht in der Fokus-Ansicht (außer Linien sind beim Laden an).
- *Anfangsausschnitt im ganzen Baum:* passt der Baum lesbar hinein, wird eingepasst; sonst steht die Bezugsperson bzw. die gewählte Person (`focus`) in der Mitte. Ohne eine solche beginnt „Generationen“ lesbar bei der obersten Generation mit einer sichtbaren Person, der Zeitstrahl an der Stelle mit den meisten sichtbaren Karten (`densestView` in `lib/tree-viewport.ts`, freie Fläche rechts der Jahresachse) — oben an der Achse steht oft nur eine einzelne Person. Verschieben ist auf den Baum plus Rand begrenzt.
- *Zeitstrahl:* Jahresachse als feste Leiste links, die beim Verschieben stehen bleibt und Zoom/Verschiebung direkt aus dem React-Flow-Speicher liest. Darüber die Zeitgeschichte (`TimelineHistory`), ein- und ausschaltbar mit dem Kästchen „Zeitgeschichte“ (`HistoryToggle`, nur in dieser Ansicht in der Werkzeugleiste); bei eingeschalteter Zeitgeschichte nennt die Legende die Marken („Zeitgeschichte an der Jahresachse“, Kontexthilfe `zeitgeschichteBaum`). Karten ohne Geburtsdatum stehen auf einem geschätzten Jahr: gestrichelter Rand, Plakette „Lage geschätzt“ (`tree-estimated`), eigene Zeile in der Legende (`legend-estimated`, Kontexthilfe `zeitstrahlOhneDatum`). Wer gar keinen Anhaltspunkt hat, steht im Band „Ohne Datum“ (`tree-undated-band`): getönte Fläche unter einer gestrichelten Linie über die ganze Breite, auch über der Achse, deren Jahre dort nicht weiterlaufen. Der Startausschnitt lässt dieses Band außer Acht.
- *Leistung:* Knotenobjekte werden zwischengespeichert, solange sich ihr Zustand nicht ändert; Kanten hängen nur davon ab, *ob* gesucht wird. Im ganzen Baum werden nur sichtbare Elemente gezeichnet, in der Fokus-Ansicht alle (damit Tab alle Karten erreicht).
- *Tastatur/Fokus:* Karten sind Links; beim Tab-Sprung auf eine Karte setzt die Komponente das Browser-Scrollen der Fläche zurück und zentriert stattdessen die Karte. React-Flow-eigene Knoten-/Kantenfokussierung ist aus.
- *Vollbild* (Knopf „Vollbild“ rechts oben in der Baumfläche, alle drei Ansichten; Zustand über `useTreeFullscreen`): Die Hülle um Werkzeugleiste und Fläche (`data-testid="tree-shell"`, `data-fullscreen`) wird zur festen Überlagerung über der ganzen Seite (`fixed inset-0`, `100dvh`, Innenabstand `env(safe-area-inset-*)`, Papierfarbe, auch dunkel), die Werkzeugleiste ist ausgeblendet, die Fläche verliert Rand und Mindesthöhe. Alles in der Fläche bleibt: Zoom-Knöpfe, Fokus-Verlauf, Legende (samt Linien- und Herkunfts-Legende, falls eingeschaltet — so bleiben die Farben erklärbar, ohne die Leiste einzublenden), Jahresachse, MiniMap. Beim Umschalten bleibt die Bildmitte stehen (Verschiebung um die halbe Größenänderung, gemessene Größe per `ResizeObserver`). Der Knopf ist ein Umschalter mit `aria-pressed`, beschriftet „Vollbild“ bzw. „Vollbild beenden“, auf dem Telefon ≥ 44 px hoch, ab `md` klein und unaufdringlich; der Fokus-Verlauf lässt rechts Platz dafür, die MiniMap rückt darunter (`!top-12`). Weil es derselbe Knopf an derselben Stelle ist, bleibt der Tastaturfokus beim Umschalten erhalten.
- *Telefonbreite* (unter 640 px): Beim Öffnen stehen nur Ansicht und „Mehr“ (`PhoneToolsButton`, `tree-tools-toggle`) über dem Baum; Suche, Familienfilter, „Ehen zeigen“, „Linien“, „Herkunft“, „Zeitgeschichte“, Tiefe und „Alles zeigen“ klappt „Mehr“ auf (Zustand nur auf der Seite, nicht gemerkt). „Ehen zeigen“ sichtbar nur als „Ehen“ — der zugängliche Name bleibt vollständig —, Tiefe-Beschriftungen als ▲/▼, Tippziele ≥ 44 px, Übersichtskarte (MiniMap) erst ab `sm`, aufgeklappte Legende rückt über die Zoom-Knöpfe. Die Ringe behalten ihre eigene Leiste.
- *Barrierefreiheit:* Werkzeugleiste mit `role="toolbar"`, Menü mit `menuitemradio`/`menuitemcheckbox`, `aria-busy` und Statusanzeige „Lädt …“ während Navigationen, beschriftete Übersichtskarte. Leerer Filter zeigt „Keine Person in dieser Familie.“
- Dunkles Schema: Hintergrundraster und MiniMap-Farben folgen `prefers-color-scheme`.

**Server oder Client:** Client (`"use client"`).

**Ruft auf:** `GET /api/persons?q=…&limit=8` (Suche in der Fokus-Ansicht); Porträts indirekt über die Karten (`/api/media/<id>?variant=thumb`). Navigation über den Next-Router.

**Tests:** `e2e/read/tree-focus.spec.ts` (Startperson, Fokus-Klick, Verlauf, Tiefe, Zurück/Vor, Fokus wird nicht gemerkt, Suche, „Ganzer Baum“, gesperrte Personen), `e2e/read/tree-whole.spec.ts` (Ansichtswechsel, Hochzeitsknoten im Zeitstrahl, Zeitstrahl zeigt beim Öffnen mehrere Personen — Telefon und Computer — bzw. die gewählte Person, Suche, Familienfilter, „Ehen zeigen“, Legende), `e2e/read/reference.spec.ts` (Schalter „Linien“, farbige Kanten, Linienlegende), `e2e/read/origin.spec.ts` und `e2e/write/origin.spec.ts` (Schalter „Herkunft“, Rechte, Legende, Hervorheben, mit „Linien“ zugleich, Telefonbreite), `e2e/read/permissions.spec.ts` (keine fremden Namen, Suche), `e2e/read/mobile.spec.ts` und `e2e/read/quality.spec.ts` (Tippziele, Bildschirmhöhe, axe; Vollbild bei 360 px: ein/aus, Escape, Zurück, Karte antippen, `inert`, axe), `e2e/read/tree-whole.spec.ts` auch Vollbild per Adresse im dunklen Schema (MiniMap unter dem Knopf, Beenden ohne Verlaufsschritt), `e2e/read/navigation.spec.ts` (Fußzeile auf der Baumseite). Layout-Logik: `tests/layout.test.ts`, `tests/tree-viewport.test.ts`, `tests/focus.test.ts`, `tests/focus.db.test.ts`.

### components/TimelineHistory.tsx

**Zweck:** Zeitgeschichte an der Jahresachse des Zeitstrahls: Zeiträume als schmales Band, Einzeljahre als Punkt, links in der Achsenspalte (die Personenkarten bleiben frei). Sich überschneidende Ereignisse stehen in eigenen Bahnen nebeneinander (`historyLanes`).

**Wo eingesetzt:** `FamilyTree`, nur im Zeitstrahl und bei eingeschaltetem Schalter.

**Props/Daten:** `events` (Zeitgeschichte), `axis` (`minYear`, `maxYear`, `toY` aus `layoutTimeline` — die Jahresachse ist gestaucht, deshalb rechnet die Komponente mit derselben Umrechnung wie die Karten). Ereignisse außerhalb der Achse fallen weg, angeschnittene werden auf sie begrenzt.

**Verhalten:**

- Bänder und Punkte sind Schmuck (`aria-hidden`); bedienbar ist je Gruppe zeitlich überschneidender Ereignisse eine Schaltfläche über die ganze Achsenbreite, mindestens 44 px hoch, mit `aria-label` „Zeitgeschichte 1914–1920: Erster Weltkrieg, …“. Liegen Schaltflächen bei kleinem Zoom übereinander, werden ihre Gruppen zusammengefasst.
- Überfahren und Fokus zeigen daneben eine Anzeige (`role="tooltip"`): Titel, Jahre, Art, „gilt für …“ und Beschreibung je Ereignis; Antippen bzw. Klicken hält sie fest, Escape oder ein Klick daneben schließt. In der unteren Hälfte klappt sie nach oben auf; Breite auf den Bildschirm begrenzt. Die Liste rollt ab einer Höchsthöhe (bei kleinem Zoom fließen viele Ereignisse zusammen) und ist deshalb selbst per Tab erreichbar (`tabIndex`, Name „Ereignisse“, sichtbarer Fokusrahmen).
- Leistung: liest nur Verschiebung, Zoom und Höhe aus dem React-Flow-Speicher (wie `TimelineAxis`); Weltkoordinaten einmal je Ereignisliste und Achse; der Baum selbst rendert dadurch nicht neu. Unsichtbare Gruppen werden nicht gezeichnet.
- Hell/dunkel: Bernsteintöne mit halber Deckkraft, hervorgehoben bei geöffneter Anzeige.
- Unbestätigte Einträge der KI: in der Anzeige der Vermerk „von KI, ungeprüft“ hinter den Jahren (`HistoryAiNote`), im `aria-label` als „Titel (von KI, ungeprüft)“. Die Marken selbst bleiben gleich.
- Andere Gegenden (`foreign`, vom Server gesetzt — der Geltungsbereich passt zu keinem zugeordneten Ort der sichtbaren Personen): Marke deutlich blasser (`data-foreign`), in der Anzeige hinten mit „· andere Gegend“, im `aria-label` als „Titel (andere Gegend)“. Kostet im Browser nichts zusätzlich; der Server braucht eine Abfrage der Ortszuordnung.

**Server oder Client:** Client.

**Tests:** `e2e/read/history.spec.ts` (Marken, Anzeige bei Überfahren und Antippen, Escape, Schalter samt Cookie, Legende, 390 px mit Tippflächen, axe), `e2e/write/history.spec.ts` (Block „Einträge der KI“: Vermerk vor und nach dem Bestätigen); `foreign` nur aus sichtbaren Orten: `tests/history-areas.db.test.ts`.

### components/HistoryAiNote.tsx

**Zweck:** Vermerk „von KI, ungeprüft“ (`AI_UNCONFIRMED_LABEL`) an einem Ereignis der Zeitgeschichte, das die KI eingetragen und noch kein Administrator bestätigt hat — dezent (kleine, gestrichelt umrandete Schrift in Steingrau), aber als Text und nicht nur über die Farbe; hell und dunkel.

**Wo eingesetzt:** `TimelineHistory` (Test-Kennung `tree-history-ai`), `MapExplorer` (`map-history-ai`), `PersonBiography` (`biography-history-ai`) — jeweils nur bei `aiUnconfirmed`.

**Server oder Client:** beides (reine Darstellung).

### components/HistoryToggle.tsx

**Zweck:** Schalter „Zeitgeschichte“ für alle drei Anzeigestellen: `useHistoryToggle(initial)` (Zustand plus Cookie `zeitgeschichte` über `historyCookie`) und `HistoryToggle` (Kontrollkästchen mit Beschriftung, auf dem Telefon mindestens 44 px hoch).

**Wo eingesetzt:** `FamilyTree` (Zeitstrahl), `MapExplorer`, `PersonBiography`.

**Server oder Client:** Client.

### components/AncestorRings.tsx

**Zweck:** Ansicht „Ringe“ der Baumseite: die Vorfahren einer Person als Vollkreis (Ahnenfächer) bzw. — Richtung „Nachfahren“ — ihre Nachkommen; Mitte die Ausgangsperson, Ring für Ring die Generationen nach außen. Eigenes Inline-SVG ohne React Flow und ohne neue Abhängigkeit; Plätze, Geometrie und Beschriftungsregeln aus `lib/ancestor-rings.ts`, die Aufteilung der Nachfahren aus `lib/descendant-rings.ts`. Beide Richtungen werden im Browser zu denselben Flächen (Schlüssel `Generation:Nummer`, Ring, Anfangs- und Endwinkel, Art, Verwandtschaftsstufe, Gebiet, Linienfarbe) umgerechnet; Zeichnen, Beschriftung, Rahmen, Auswahlkarte, Vollbild und Suche sind dieselben — kein zweites Bauteil.

**Wo eingesetzt:** `app/tree/page.tsx` bei `view=rings`, anstelle von `FamilyTree`.

**Props/Daten:** `data` — `AncestorRingsDto` aus `lib/services/ancestor-rings.ts` (Mitte, sichtbare Personen der Plätze, belegte Plätze mit Verwandtschaftsstufe und Gebietsschlüssel, Zählungen, Legende nach Land) oder `DescendantRingsDto` aus `lib/services/descendant-rings.ts` (Flächen mit Winkeln, Linie, Elternfläche und Adoption, Partner je Person, Linien, Zählungen, Obergrenze), unterschieden über `direction` — und `initialColoring` (aus `farbe`).

**Verhalten:**

- *Werkzeugleiste* (`role="toolbar"`, im Vollbild ausgeblendet): Suche (wie in der Fokus-Ansicht über `GET /api/persons?q=…&limit=8`; Lebensdaten über `lifeSpan`; ein Treffer wird Mitte), `TreeViewSwitch` (andere Ansicht mit derselben Person), Umschalter „Vorfahren / Nachfahren“ (`role="group"` „Richtung“, `aria-pressed`, Testkennungen `rings-direction-<richtung>`; lädt neu, Tiefe zurück auf den Standard der Richtung, Färbung bleibt — bewusst kein fünfter Knopf im Ansichtsumschalter, der auf dem Telefon schon voll ist), Auswahlfeld „Generationen“ 3–7 (ersetzt die Adresse, lädt neu; auf dem Telefon „Gen.“), Umschalter „nach Linie / nach Wurzeln“ (`aria-pressed`; ohne neues Laden, Adresse per `replaceState` nachgeführt) und Kontexthilfe „?“ (`HELP_LINKS.ringe`).
- *Kreis:* Größe misst ein `ResizeObserver` an der Fläche (kleinste Seite abzüglich der Zusammenfassung, mindestens 240 px); Zoomen und Verschieben gibt es nicht — für mehr Größe ist das Vollbild da. Belegte Plätze sind Flächen mit Füllfarbe; leere Plätze blasse, gestrichelte Lücken (nicht bedienbar, nur bei den Vorfahren); nicht freigegebene Plätze schraffiert grau (SVG-Muster) mit „Nicht freigegeben“ im Bogen. Nachfahren: so viele Ringe wie Generationen mit Nachkommen (mindestens drei), Bögen unter 2° mit dünnerem Rand.
- *Beschriftung:* in einer eigenen, für Screenreader verborgenen Ebene über den Flächen (der zugängliche Name nennt alles ausführlich; gekürzte Schrift gehört nicht hinein). Je Fläche nach `arcLabelPlan` (Anteil des Bogens am Vollkreis; für die gleich breiten Plätze der Vorfahren dasselbe wie `ringLabelPlan`) im Bogen (`textPath`, unten mit umgekehrtem Pfad, also nie kopfüber), entlang des Radius (links um 180° gedreht) oder gar nicht; Name und, wenn Platz ist, Lebensjahre (`fitName`, `fitYears`). Die Schriftgröße richtet sich nach der gezeichneten Größe (mindestens 12–13 px auf dem Bildschirm) — auf dem Telefon tragen deshalb weniger Ringe Text. Mitte: Vor- und Nachname und Lebensjahre in eigenen Zeilen.
- *Bedienung:* Jede Fläche (und die Mitte) ist ein `g` mit `role="button"`, `tabIndex=0`, `aria-pressed` und `aria-label` „Name, Lebensjahre, Verwandtschaftsstufe“ (gesperrt: „Nicht freigegeben, Großelternteil mütterlicherseits“). Tab-Reihenfolge von innen nach außen, im Uhrzeigersinn. Überfahren und Fokus zeigen Name, Lebensdaten (Geburt, Tod ausführlich), Verwandtschaftsstufe „… von“ plus Name der Mitte und bei „nach Wurzeln“ das Land; bei den Nachfahren zusätzlich „Kind von …“ (ab den Enkeln) bzw. „Adoptivkind von …“, die sichtbaren Partner („Partner: …“) und bei Mehrfach-Nachkommen „Erscheint N-mal im Kreis“; Klick, Tippen, Enter oder Leertaste wählen aus und bieten „Zur Person“ (`/people/<id>`) und „In die Mitte“ (navigiert mit derselben Tiefe und Färbung). Per Tastatur springt der Fokus nach der Auswahl auf „Zur Person“, Escape führt zurück zur Fläche. Rahmen für Auswahl (durchgezogen), Tastaturfokus (gestrichelt, nur bei `:focus-visible`) und Zeiger werden obenauf gezeichnet.
- *Angaben:* ab `md` links neben dem Kreis (`rings-info`, mit Hinweis, solange nichts gewählt ist); auf dem Telefon als Karte unten über der Fläche (`rings-info-mobile`), sobald etwas angetippt ist, mit Knopf „×“ zum Schließen. Darunter bzw. links die Legende: „nach Linie“ die vier Großeltern-Linien (Kurzzeichen VV/VM/MV/MM, Bezeichnung, Name bzw. „nicht erfasst“/„nicht freigegeben“), „nach Wurzeln“ die Länder mit Zahl der Plätze; immer „nicht freigegeben“ und „nicht erfasst“. Nachfahren (`DescendantLegend`): „nach Linie“ je Kind der Mitte Farbfeld, Name (bzw. „nicht freigegeben“) und Zahl der Flächen seiner Linie, ab neun Kindern der Hinweis, dass sich die Farben wiederholen; „nach Wurzeln“ wie oben; „nicht erfasst“ entfällt, ein eigener Eintrag „nicht freigegeben“ nur bei „nach Wurzeln“ (mit Zahl) oder bei „nach Linie“, wenn es gesperrte Flächen jenseits der Kinder gibt (gesperrte Kinder stehen dort schon als eigene Linie).
- *Färbung:* Mischung der Farbe mit der Kartenfläche (CSS `color-mix`, Anteil gedämpft über `--rings-strength`): „nach Linie“ Linienfarbe (`--line-ff` …) je Großelternteil, nach außen heller (`lineTint`), Vater und Mutter in der Mischfarbe ihrer Seite; bei den Nachfahren je Kind der Mitte eine der acht Diagrammfarben (`chartColor`, ab dem neunten Kind wiederholt), nach außen ebenso heller; „nach Wurzeln“ die Diagrammfarbe des Landes (`--chart-*`, Grautöne für „Unbekannt“/„Ort nicht zugeordnet“/„Sonstige“). Schrift in `--rings-ink` (hell: fast schwarz, dunkel: fast weiß) — die Flächen bleiben dafür höchstens etwa halb gesättigt. Nichts hängt nur an der Farbe: Legende, Bogentext und zugänglicher Name.
- *Zusammenfassung* unter dem Kreis (`ringsSummary`): „23 von 62 Vorfahren bis zur 5. Generation bekannt“, ggf. „, davon 2 nicht freigegeben“; Nachfahren (`descendantsSummary`): „47 Nachkommen in 4 Generationen“ (tiefste Generation mit Nachkommen) bzw. „Keine Nachkommen erfasst“. Greift die Obergrenze der Flächen, steht darunter ein Hinweis (`rings-capped`, `descendantsCapNotice`): „… siehst du 5 statt 7 Generationen.“
- *Adresse:* Mitte in `focus`, ohne Angabe die Bezugsperson (wie die Fokus-Ansicht; gemerkt wird die Mitte nicht); hat der Server die Mitte selbst gewählt, ergänzt `replaceState` die Adresse. Richtung in `richtung=nachfahren` (Standard „vorfahren“ bleibt weg). Neue Mitte, Richtung oder Tiefe heben die Auswahl auf.
- *Vollbild:* wie in `FamilyTree` (`useTreeFullscreen`, Hülle `tree-shell`, Knopf `tree-fullscreen` oben rechts über der Fläche, die Fläche selbst rollt auf dem Telefon senkrecht). „In die Mitte“ bleibt im Vollbild.
- *Drucken:* unter der Legende ein Link „Drucken“ (`rings-print`) zur Druckansicht `app/tree/print` mit derselben Mitte, Richtung, Tiefe und Färbung (`ringsPrintUrl`, `lib/rings-print.ts`) — bewusst nicht in der Werkzeugleiste, die auf dem Telefon schon voll ist.
- *Telefonbreite:* keine waagerechte Scrollleiste, Kreis in voller Breite, Bedienelemente ≥ 44 px.
- *Gemeinsam mit dem Druck:* Flächen aus `lib/rings-segments.ts` (`ringSegments`), Beschriftung je Fläche über `components/RingsSlotLabel.tsx`, Mitte über `centerLabelRows`.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons?q=…&limit=8` (Suche); Navigation über den Next-Router.

**Tests:** `e2e/read/rings.spec.ts` (Ansicht wählbar, Namen und Begriffe, gesperrte Plätze ohne Angaben und ohne alles dahinter, Auswahl mit beiden Wegen, Tiefe, Färbung, Tastatur, Quelltext ohne fremde Namen und Kennungen, „Person nicht gefunden“, zurück zur Fokus-Ansicht, 390 px mit Tippflächen und Vollbild, axe; Nachfahren: Umschalter hin und zurück, Flächen und Begriffe, Auswahl, „In die Mitte“ mit Richtung, „Kind von …“, Färbung, Tiefe, Tastatur, gesperrter Nachkomme samt Quelltext, dunkel auf 390 px). Regeln: `tests/ancestor-rings.test.ts`, `tests/descendant-rings.test.ts`; Daten und Rechte: `tests/ancestor-rings.db.test.ts`, `tests/descendant-rings.db.test.ts`.

### components/RingsSlotLabel.tsx

**Zweck:** Beschriftung einer Fläche der Ringe nach einem `RingLabelPlan` — im Bogen (`textPath`, unten mit umgekehrtem Pfad) oder entlang des Radius, nie kopfüber; ein- oder zweizeilig (Name, Lebensjahre). Schriftfarbe `ink`: am Bildschirm `var(--rings-ink)`, im Druck eine feste Farbe.

**Wo eingesetzt:** `AncestorRings` (Bildschirm) und `RingsPrintSheet` (Druck) — eine Zeichenregel für beide.

**Server oder Client:** beides (reine Darstellung).

**Tests:** indirekt über `e2e/read/rings.spec.ts` und `e2e/read/rings-print.spec.ts`.

### components/RingsPrintSheet.tsx

**Zweck:** Druckansicht der Ringe („Ahnentafel zum Drucken“): oben eine Einstellzeile, die nicht mitgedruckt wird, darunter das Blatt als Vorschau im richtigen Seitenverhältnis. Das Blatt ist ein einziges SVG in Millimetern (Regeln in `lib/rings-print.ts`): weißer Grund, Titel in der Antiqua der App, Untertitel, der Kreis groß und mittig, Legende, Fußzeile mit Zusammenfassung und Datum.

**Wo eingesetzt:** `app/tree/print/page.tsx`.

**Props/Daten:** `data` — dieselbe Dienst-Antwort wie bei `AncestorRings` (`AncestorRingsDto` bzw. `DescendantRingsDto`), `settings` (aus der Adresse, `parseRingsPrintParams`), `today` (Datum vom Server, damit Vorschau und Druck übereinstimmen).

**Verhalten:**

- *Einstellzeile* (`print-controls`, `print:hidden`, ab `md` oben angeheftet): „← Zurück“ zu den Ringe mit denselben Einstellungen, Überschrift „Drucken“, Papier A4–A0, Hoch-/Querformat (`aria-pressed`), Titel (leer = Vorgabe „Vorfahren von …“, höchstens 80 Zeichen), „nach Linie / nach Wurzeln“, Generationen (lädt neu über den Router, `aria-busy` an der Vorschau), „Untertitel und Datum“, „Namen in den äußeren Ringen zeigen, soweit Platz“, „Als Bild speichern (SVG)“, „Jetzt drucken“ (`window.print()`), Kontexthilfe (`HELP_LINKS.ringeDrucken`) und ein Tipp zum Druckdialog. Alles außer den Generationen wirkt ohne neues Laden; die Adresse wird per `replaceState` nachgeführt (teilbar).
- *Papierformat:* ein `<style>` mit `@page { size: B mm H mm; margin: 0 }` und einer Druckregel, die das Blatt genau auf Blattgröße setzt — Inline-Stile erlaubt die CSP (`style-src 'unsafe-inline'`), Skripte braucht es dafür nicht. Am Bildschirm ist das Blatt höchstens so breit, dass es ganz in die Höhe des Fensters passt.
- *Zeichnen:* Flächen aus `ringSegments`, Geometrie `ringGeometry`, Beschriftung `printLabelPlan` + `RingsSlotLabel`, Mitte `centerLabelRows` — wie am Bildschirm, nur mit den Maßen des Blatts. Feste Farben (`printTint`), Trennlinien weiß. Muster für Graustufen als echte Vektorlinien, beschnitten (`clipPath`) auf alle Flächen gleichen Musters — ein SVG-`<pattern>` gibt Chromium im PDF als grobe Rastergrafik aus. Leere Plätze der Vorfahren fast weiß mit feiner gestrichelter Kante. Keine Bedienung im Kreis (keine Rollen, kein Fokus) — das Blatt ist als Ganzes ein Bild (`role="img"` mit Beschreibung).
- *Bild speichern:* das Blatt-SVG wird geklont (ohne die Vorschau-Größe, also mit `width`/`height` in mm), serialisiert und als `Blob` (`image/svg+xml`) über einen `<a download>` heruntergeladen; Dateiname `printFileName`. Keine Server-Route und keine Änderung der CSP: der Download ist eine Navigation, keine Abfrage, und fällt unter keine Fetch-Direktive. Die Datei enthält genau das gezeichnete Blatt, also nur, was der Benutzer ohnehin sieht. Schriften sind nicht eingebettet (Namen mit Ersatzschriften angegeben).
- *Dunkles Schema:* Einstellzeile und Hintergrund folgen dem Schema, das Blatt bleibt weiß.

**Server oder Client:** Client.

**Tests:** `e2e/read/rings-print.spec.ts`; Regeln `tests/rings-print.test.ts`.

### components/TreeViewSwitch.tsx

**Zweck:** Gemeinsame Teile der Werkzeugleiste aller Baumansichten: `TreeViewSwitch` (Knopfgruppe „Fokus / Generationen / Zeitstrahl / Ringe“, `role="group"`, `aria-pressed`, Testkennungen `tree-view-<ansicht>`), `TREE_VIEWS`, `FullscreenIcon` und `FULLSCREEN_BUTTON_CLASS` (Aussehen des Vollbild-Knopfs).

**Wo eingesetzt:** `FamilyTree`, `AncestorRings`; Symbol und Aussehen des Vollbild-Knopfs auch in `MapBackdrop` (`MapFullscreenButton`).

**Server oder Client:** Client.

### components/tree-url.ts

**Zweck:** `treeUrl` — Adresse der Baumseite; Standardwerte (Tiefe 2/2, Ringe Richtung „vorfahren“ mit 5 bzw. „nachfahren“ mit 4 Generationen, Färbung „nach Linie“, ohne Herkunft und Vollbild) bleiben weg, `up`/`down` nur in der Fokus-Ansicht, `richtung`/`generationen`/`farbe` nur bei den Ringen (die Standardtiefe hängt von der Richtung ab, `ringsDefaultGeneration`). Dazu `FULLSCREEN_PARAM`. Reines Modul ohne React Flow, damit es beide Ansichten nutzen; `FamilyTree` exportiert `treeUrl` weiter.

**Tests:** `tests/ancestor-rings.test.ts` („Adresse“), indirekt über die Baum-Specs.

### components/useTreeFullscreen.ts

**Zweck:** Hook für das Vollbild der Baumfläche: Zustand, Ein-/Ausschalten, Escape, Zurück-Taste, Stilllegen der übrigen Seite; seit dem Vollbild der Karte gemeinsam mit `/map` (der Name blieb). Exportiert außerdem `FULLSCREEN_PARAM` (`"vollbild"`, definiert in `components/tree-url.ts`).

**Wo eingesetzt:** `FamilyTree` und `AncestorRings` (gleiche Überlagerung, gleicher Knopf), `MapExplorer` und `LifePathMap` (Überlagerung `MAP_FULLSCREEN_CLASS`, Knopf `MapFullscreenButton` in `MapBackdrop`).

**Parameter:** `overlay` (Ref der Überlagerung) und optional `volatile`: Adressparameter, die die Seite im Vollbild selbst fortschreibt (Karte: `jahr`). Sie bleiben beim Vergleich „stammt der Eintrag vom Einschalten?“ außer Betracht, sonst bliebe nach einem Jahreswechsel ein überzähliger Verlaufseintrag zurück. Als Konstante außerhalb der Komponente übergeben.

**Verhalten:**

- *Zustand in der Adresse* (`?vollbild=1`), passend zu `?herkunft=1`: Neuladen und Teilen behalten das Vollbild, und die Zurück-Taste bzw. -Geste des Telefons funktioniert ohne eigene Logik. Einschalten legt mit `history.pushState` einen Verlaufseintrag an — ohne Server-Anfrage; Next.js gleicht `useSearchParams` damit ab.
- *Beenden* über Knopf oder Escape: Stammt der aktuelle Eintrag vom Einschalten, geht es einen Schritt zurück (kein doppelter Eintrag im Verlauf); sonst — Seite mit `?vollbild=1` geladen oder im Vollbild per Karte weiternavigiert — nimmt `history.replaceState` nur den Parameter weg. Die Zurück-Taste führt nach Fokuswechseln im Vollbild also erst durch die besuchten Personen (jeweils im Vollbild), dann aus dem Vollbild. Escape wirkt nur, wenn niemand die Taste schon verbraucht hat (`defaultPrevented`).
- *Fullscreen-API zusätzlich* nur auf Touch-Geräten (`pointer: coarse`, z.B. Android: Adress- und Statusleiste verschwinden). Die eigentliche Darstellung ist immer die CSS-Überlagerung in `FamilyTree` — iOS-Safari unterstützt die API für Elemente nicht verlässlich; Fehler der API werden still übergangen. Verlässt der Browser sein Vollbild selbst (Zurück unter Android), endet auch das der Seite; endet das der Seite, wird das des Browsers verlassen.
- *Stilllegen:* Solange an, bekommen alle Geschwister der Elemente auf dem Weg von der Überlagerung bis `<body>` das Attribut `inert` (Kopfzeile, Seitenkopf, Fußzeile …; nicht `script`/`style`/Route-Ansage) — Tab und Screenreader bleiben in der Baumfläche. Die Klasse `tree-fullscreen` an `<html>` verhindert das Scrollen der Seite dahinter (`app/globals.css`).

**Grenzen:** `viewport-fit=cover` ist nicht gesetzt (gälte für alle Seiten); auf iOS liegen die Sicherheitsränder deshalb außerhalb der Seite und `env(safe-area-inset-*)` ist dort 0.

**Server oder Client:** Client.

**Tests:** `e2e/read/mobile.spec.ts` („Vollbild ein und aus …“), `e2e/read/tree-whole.spec.ts` („Adresse mit vollbild=1 …“), Karte: `e2e/read/map-fullscreen.spec.ts`.
### components/PersonNode.tsx

**Zweck:** React-Flow-Knoten für eine Person oder eine Doppelkarte (Paar mit Verbindungsstück). Exportiert außerdem `TreeNavContext` (Klickverhalten), `FavoritesContext` (Favoriten des Benutzers als Menge), die Symbole `FocusIcon`, `OpenIcon`, `LockIcon` sowie die Typen `PersonNodeData` und `HiddenKin`.

**Wo eingesetzt:** als Knotentyp `person` in `FamilyTree`; `LockIcon` zusätzlich auf `app/people/[id]/page.tsx` und `app/sources/[id]/page.tsx`.

**Props/Daten:** Person, optional Partner und Ehe-Angaben, Hervorhebung, Dimmung, ob Nachkommen existieren, sowie je Person die Zahl verborgener Eltern/Kinder (nur Fokus-Ansicht). Klickverhalten und Bezugsperson kommen aus `TreeNavContext` bzw. `ReferenceContext`.

**Verhalten:**

- *Karte:* Porträt (Vorschaubild, verstorbene leicht entsättigt) oder Initialen, Ring/Farbe nach Geschlecht (`gender-style.ts`), Vor- und Familienname, Lebensdaten (mit † bei Verstorbenen ohne Todesdatum am Anfang, „1925 – ?“ bzw. „† ?“ bei Verstorbenen ganz ohne Sterbeangabe). Ist ein Datum nur als Wortlaut erfasst, steht der Wortlaut da — dieselbe Darstellung (`lifeSpan`) wie in Suche, Karte und auf der Ortsseite, höchstens 24 Zeichen; was nicht auf die Karte passt, zeigt der Tooltip. Verstorben heißt hier wie überall: Häkchen „verstorben“ oder eine Sterbeangabe (`isRecordedDeceased`, `lib/life-status.ts`).
- *Klickverhalten:* Im ganzen Baum führt die Karte zur Personenseite, das Ecksymbol in die Fokus-Ansicht. In der Fokus-Ansicht stellt die Karte die Person in den Mittelpunkt, das Ecksymbol öffnet die Personenseite; die Fokuskarte selbst öffnet die Personenseite und trägt das Abzeichen „Im Fokus“.
- *Randhinweise* (Fokus-Ansicht): „▲ Vorfahren“ oben bzw. „▼ +n Kinder“ unten, wenn Verwandte außerhalb des Ausschnitts liegen.
- *Geschätzte Lage* (nur Zeitstrahl, `estimated`): gestrichelter Rand und Plakette „Lage geschätzt“ unten links, im versteckten Text „Lage im Zeitstrahl geschätzt, kein Geburtsdatum“; ein geschätztes Jahr steht nirgends.
- *Bezugsperson:* Verwandtschaftsbegriff als Plakette unter der Karte, Bezugsperson gestrichelt umrandet; bei „Linien“ Tönung, Streifen und Kurzzeichen.
- *Favorit* (aus `FavoritesContext`): kleiner Stern unten rechts am Porträt (`tree-favorite`, nur dekorativ), `data-favorite` an der Karte, im versteckten Text „— Favorit“; nie an gesperrten Platzhaltern.
- *Herkunft* (aus `TreeOriginContext`): Chips (höchstens drei, dann „+n“) unten rechts an der Karte, doppelter Rand außen bei Verbindungspersonen (`data-connecting`), Kennungen als `data-origin` an der Karte; bei einem hervorgehobenen Import treten Karten ohne ihn zurück (wie bei der Suche). Die Chips sind für Screenreader verborgen, stattdessen nennt der versteckte Text „Herkunft: Import A: … (Verbindungsperson)“.
- *Gesperrte Person:* Platzhalter „Nicht freigegeben / keine Angaben“ mit Schloss, ohne Link, ohne Randhinweise, nicht fokussierbar.
- *Ehe-Verbindungsstück* (`MarriageLink`): Hochzeitsbild oder Symbol je Partnerschaftsart, Linienbild und Kurzjahr; Link auf die Personenseite mit `?rel=<Beziehung>`.
- *Anschlüsse:* eindeutige Handle-IDs; Doppelkarten haben zusätzlich Anschlüsse über/unter jeder Hälfte (damit eine Linie nicht fälschlich vom Paar ausgeht), Ehe-Anschlüsse unten seitlich versetzt; bei Paaren mit Kindern ein senkrechter „Stiel“ aus der Paarmitte.
- *Barrierefreiheit:* versteckter Text für Screenreader (was der Klick tut, was jenseits des Ausschnitts liegt, Verwandtschaft, Ahnenlinie); `aria-current` an der Fokuskarte; Ecksymbol mit `aria-label`. Telefon: unsichtbar vergrößerte Tippfläche am Ecksymbol.

**Server oder Client:** Client.

**Ruft auf:** keine API per fetch; Bilder über `/api/media/<id>?variant=thumb`.

**Tests:** `e2e/read/tree-focus.spec.ts` (Fokus-Klick, `tree-person-open`, Randhinweise, Platzhalter), `e2e/read/tree-whole.spec.ts` (`tree-person-focus`, Doppelkarten), `e2e/read/reference.spec.ts` (`tree-kinship`, Kurzzeichen, `data-reference`), `e2e/read/dates.spec.ts` (Datumsanzeige auf der Baumkarte), `e2e/write/media.spec.ts` (Porträt auf der Baumkarte), `e2e/read/origin.spec.ts`, `e2e/write/origin.spec.ts` (Chips, Ring, Hervorheben), `e2e/read/permissions.spec.ts`, `e2e/read/mobile.spec.ts`, `e2e/write/favorites.spec.ts` (Stern, `data-favorite`, Legende).

### components/OriginChips.tsx

**Zweck:** Bausteine der Herkunft: `OriginChip` (ein Buchstabe im Kreis in der Farbe des Imports; „H“ gestrichelt ohne Farbe), `OriginChips` (Gruppe zu einer Liste von Kennungen, höchstens drei, dann „+n“), `OriginLegend` (Herkunfts-Legende im Baum), `TreeOriginContext`, Hilfen `originListText` und `entryMap`. Regeln für Buchstaben, Farben und Texte stehen in `lib/origin.ts`.

**Wo eingesetzt:** `FamilyTree` (Legende, Kontext), `PersonNode` (Chips an der Karte), `PersonOrigin`, `OriginOverview`, `ImportSources` sowie an den Einträgen der Personenseite: `EventSection`, `NameVariants`, `RelationshipEditor`, `CitationSection` (jeweils über eine optionale Eigenschaft `origin` mit den Chips je Eintrag; fehlt sie, erscheint nichts).

**Verhalten:** Farbe steht nie allein — jeder Chip trägt Buchstaben und Titel („Import A: Name“ bzw. „von Hand erfasst“), jede Gruppe einen Text für Screenreader (abschaltbar mit `decorative`, wenn der umgebende Text die Herkunft schon nennt). Unbekannte Kennungen werden übergangen. Legende: Einträge sind Knöpfe mit `aria-pressed`, ein Statustext sagt, was hervorgehoben ist; Hinweis auf den doppelten Rand nur, wenn es Verbindungspersonen gibt; Hilfe-Link auf die Stammbaum-Hilfe. Telefon: Legendeneinträge mindestens 44 px hoch.

**Server oder Client:** Client.

**Tests:** `e2e/read/origin.spec.ts`, `e2e/write/origin.spec.ts`; Palette und Kontrast in `tests/origin.test.ts`.

### components/MarriageNode.tsx

**Zweck:** Enthält drei kleine Knotentypen: `MarriageNode` (Hochzeit als rundes Ereignis im Zeitstrahl, bewusst kleiner als eine Personenkarte) und `JunctionNode` (Treffpunkt zweier Elternlinien als kleiner Punkt).

**Wo eingesetzt:** in `FamilyTree` als Knotentypen `marriage` und `junction`. Die Jahresachse des Zeitstrahls zeichnet `FamilyTree` als eigenes Overlay (`TimelineAxis`).

**Props/Daten:** Hochzeitsdatum samt Genauigkeit/Qualifier/Enddatum, Partnerschaftsart, Hochzeitsbild, Partnernamen, Dimmung; der Treffpunkt nur Dimmung.

**Verhalten:** Bild oder Symbol je Partnerschaftsart (geschieden/unbekannt gedämpft), darunter das formatierte Datum; Tooltip mit Art, Partnernamen und Datum. Nicht anklickbar, nicht fokussierbar, nicht verschiebbar (in `FamilyTree` so konfiguriert). Bei Suche gedimmt, sofern kein Partner Treffer ist.

**Server oder Client:** Client.

**Ruft auf:** Bild über `/api/media/<id>?variant=thumb`.

**Tests:** `e2e/read/tree-whole.spec.ts` (Hochzeitsknoten nur im Zeitstrahl, mit Jahreszahl). Treffpunkte über `tests/tree-lines.test.ts`; Layout in `tests/layout.test.ts`.

### components/MarriageEdge.tsx

**Zweck:** Kante für eine Ehe/Partnerschaft zwischen zwei getrennt stehenden Knoten. Sie läuft unter der Kartenreihe herum (mit gerundeten Ecken), damit sie keine dazwischenliegenden Karten durchschneidet. Auf einer Doppelkarte beginnt sie unter der Person, die diese Ehe eingeht; ihre Höhe (`drop`) stimmt `layLanes` mit den Abstammungslinien ab.

**Wo eingesetzt:** Kantentyp `marriage` in `FamilyTree` (Generationen und Fokus; im Zeitstrahl durch Ereignis-Kanten ersetzt).

**Props/Daten:** Ehe-Angaben (Beziehungs-ID, Person, Datum mit Genauigkeit, Art, Hochzeitsbild) und Dimmung.

**Verhalten:** Linienbild je Partnerschaftsart; in der Mitte ein anklickbarer Marker (Hochzeitsbild oder Symbol plus Kurzjahr) als Link zur Personenseite mit `?rel=<Beziehung>`, Tooltip mit Art und Datum. Der Marker nimmt Zeigerereignisse gezielt wieder an, obwohl der Beschriftungsbereich von React Flow sie sonst abschaltet. Bei Suche stark gedimmt.

**Server oder Client:** Client.

**Ruft auf:** Bild über `/api/media/<id>?variant=thumb`.

**Tests:** Ansatzpunkt in `tests/tree-lines.test.ts`; der Marker ist nicht gezielt getestet.

### components/ParentEdge.tsx

**Zweck:** Abstammungslinie im klassischen Stammbaumstil (senkrecht – waagerecht – senkrecht) und Anbindung an Hochzeitsereignisse. Exportiert `PARENT_EDGE_STYLE` (Strichmuster und Farbe je Elternschaftsart, auch von der Legende genutzt) und `ParentSubtype`.

**Wo eingesetzt:** Kantentyp `parent` in `FamilyTree`.

**Props/Daten:** Variante (Abstammung oder Ereignis), Elternschaftsart, Höhe des waagerechten Stücks (`drop`), Wegpunkte durch Korridore übersprungener Ebenen, im Zeitstrahl stattdessen alle Ecken (`points`), Dimmung, optional Ahnenlinie.

**Verhalten:** Das waagerechte Stück sitzt dicht unter dem Elternknoten, sodass Geschwister eine gemeinsame „Sammelschiene“ teilen. Die Ecken rechnet `parentLinePoints` (`lib/tree-lines.ts`); die Höhe verschiedener Elternpaare ist so gewählt, dass sich möglichst wenige Linien kreuzen (`layLanes`). Im Zeitstrahl weicht die Linie Karten und Hochzeiten aus (`lib/timeline-lines.ts`). Über Wegpunkte führt die Linie durch reservierte Korridore statt quer durch Zwischenebenen. Steht das Kind direkt darunter, wird eine gerade Linie gezeichnet. Ahnenlinien färben die Linie über die CSS-Variable der Linie und machen sie etwas dicker (2 statt 1,5 px); das Strichmuster bleibt, damit Farbe nie das einzige Merkmal ist. Die Kante trägt `data-line` für Tests.

**Server oder Client:** Client.

**Ruft auf:** nichts.

**Tests:** `e2e/read/reference.spec.ts` (gefärbte Kanten über `data-line`); Linienführung in `tests/tree-lines.test.ts`; Linienzuordnung `edgeLine` über `tests/reference.test.ts`. Elternschaftsarten-Darstellung nur indirekt (Legendentext in `e2e/read/tree-whole.spec.ts`).

### components/ReferenceLines.tsx

**Zweck:** Darstellungsbausteine für Bezugsperson und Ahnenlinien: `ReferenceContext` (Bezugsperson und Schalterzustand), `lineTint` (zarte Kartentönung, mehrere Linien als Streifen nebeneinander), `LineStripe` (Farbstreifen am linken Kartenrand), `LineCodes`/`LineCode` (Kurzzeichen VV/VM/MV/MM, höchstens zwei plus „+n“), `linesText` (Screenreader-Text) und `LineLegend` (Legende mit den Namen der vier Großeltern, „nicht erfasst“ für fehlende/gesperrte, darunter Kontexthilfe „Wie funktioniert das?“ → `/hilfe/stammbaum#linienfarben`).

**Wo eingesetzt:** `FamilyTree` (Kontext, Legende), `PersonNode` (Tönung, Streifen, Kurzzeichen, Text), `MapExplorer` (`LineCode` in Legende, Personen- und Ortsliste), `app/progress/page.tsx` (`LineCode` je Großeltern-Linie).

**Props/Daten:** Liste der Linien einer Person bzw. die Bezugsperson-Sicht mit Großeltern.

**Verhalten:** Tönung höchstens 14 % Linienfarbe über dem Kartenhintergrund, in beiden Farbschemata; Farben ausschließlich über `--line-*`-Variablen, Schrift auf den Kurzzeichen über `--line-*-fg`. Streifen und Kurzzeichen sind für Screenreader ausgeblendet; die Information steht im versteckten Kartentext.

**Server oder Client:** Client.

**Ruft auf:** nichts.

**Tests:** `e2e/read/reference.spec.ts` (`tree-line-codes`, `tree-line-legend`, „nicht erfasst“, keine Linien an Platzhaltern), `e2e/read/map.spec.ts` (Linienlegende der Karte). `tree-line-stripe` wird nicht direkt geprüft.

### components/ReferenceChip.tsx

**Zweck:** Hinweis, aus wessen Sicht Baum, Karte, Fortschritt bzw. Personenseite gerade gezeigt werden, mit „zurück zu mir“; pflegt das Cookie, wenn die Bezugsperson per Adresse (`?bezug=`) kommt.

**Wo eingesetzt:** in `ReferenceBar` (Baum, Karte, Fortschritt; ohne wirksame Bezugsperson nur, damit `?bezug=ich` das Cookie löscht) und in `ReferencePanel` auf `app/people/[id]/page.tsx`.

**Props/Daten:** ID und Name der Bezugsperson, ihre Herkunft (Adresse, Cookie, eigene Person), ob eine eigene Person zugeordnet ist, und der rohe Wert von `?bezug=`.

**Verhalten:** Kommt die Bezugsperson aus der Adresse, wird sie im Cookie gespeichert (ein Jahr); `?bezug=ich` oder eine Adresse, die zur eigenen Person führt, löscht das Cookie. Andere Bezugsperson: deutliche Plakette „Sicht von: <Name> · zurück zu mir“ (ohne eigene Person „aufheben“) mit `role="status"`; der Knopf löscht das Cookie, entfernt `bezug`, `focus` und `person` aus der Adresse und lädt per Router neu — die Bezugsperson ist damit überall zurückgesetzt, im Baum steht die eigene Person in der Mitte. Eigene Person: zurückhaltend „Bezugsperson: <Name> (ich)“, auch auf dem Telefon sichtbar. Ohne Angaben rendert sie nichts. Telefon: Knopf mit 44 px Tippziel.

**Server oder Client:** Client.

**Ruft auf:** keine API; nur Router (`replace`, `refresh`) und `components/reference-cookie.ts`.

**Tests:** `e2e/read/reference.spec.ts` (Quelle `param`/`cookie`/`self`, „zurück zu mir“, Telefonbreite), `e2e/read/map.spec.ts`, `e2e/read/progress.spec.ts`, `e2e/write/reference.spec.ts`.
### components/ReferencePanel.tsx

**Zweck:** Karte „Verwandtschaft“ auf der Personenseite (Überschrift in der Karte wie bei den übrigen Abschnitten, Region über die Überschrift benannt): was diese Person für die Bezugsperson ist, „Das bin ich“ und „Baum aus dieser Sicht“.

**Wo eingesetzt:** `app/people/[id]/page.tsx`.

**Props/Daten:** Berechtigungsbereich des Benutzers, ID und Name der Person, roher Wert von `?bezug=`.

**Verhalten:** Liest das Bezugsperson-Cookie, berechnet über `loadReferenceFor` (nur über sichtbare Personen) die Sicht. Drei Fälle: Person ist selbst Bezugsperson („… ist die Bezugsperson — das bist du.“), Verwandtschaftsbegriff (oder „keine Verwandtschaft über freigegebene Personen bekannt“), keine Bezugsperson (Hinweis auf „Das bin ich“). Bindet `ReferenceChip` (nur bei nicht-eigener Bezugsperson mit Namen) und `SelfPersonButton` ein; „Baum aus dieser Sicht“ führt zu `/tree?bezug=<id>` (macht die Person zur Bezugsperson — überall; der Baum öffnet mit ihr in der Mitte) und fehlt, wenn die Person schon Bezugsperson ist. „Wie sind wir verwandt?“ (`person-kinship-link`) führt immer zu `/kinship?a=<diese Person>&b=<Bezugsperson>` — ohne `b`, wenn es keine Bezugsperson gibt oder die Person selbst sie ist. Oben rechts „Wie funktioniert das?“ (`HelpLink`) zu `/hilfe/stammbaum#bezugsperson`.

**Server oder Client:** Server-Komponente (async, kein `"use client"`).

**Ruft auf:** keine API per fetch; Server-Dienst `loadReferenceFor` direkt. Die Schreibaktion „Das bin ich“ liegt in `SelfPersonButton` (nicht Teil dieses Abschnitts).

**Tests:** `e2e/read/reference.spec.ts` (`person-reference-term`, `-kinship`, `-self`, `-view`), `e2e/write/reference.spec.ts`; Dienstlogik `tests/reference.db.test.ts`.

### components/KinshipPersonField.tsx

**Zweck:** Auswahlfeld „Erste Person“ bzw. „Zweite Person“ auf „Wie sind wir verwandt?“.

**Wo eingesetzt:** `app/kinship/page.tsx` (zweimal).

**Props/Daten:** `slot` (`a`/`b`), Beschriftung, gewählte Person (Kennung, Name, Lebensjahre) oder keine, `notFound`, die Kennung der anderen gewählten Person, die eigene Person (`self`).

**Verhalten:** Gewählt: Name und Lebensjahre mit „ändern“; sonst Suchfeld (`.field`, 16 px/44 px) — ab zwei Zeichen verzögert gesucht (max. 8 Treffer, Name und Lebensdaten über `lifeSpan`), „Niemand gefunden.“; die Treffer stehen als Knopfliste unter dem Feld (kein schwebendes Fenster, auf dem Telefon 44 px). Auswahl schreibt die Person per Router in die Adresse (`kinshipHref`), die andere bleibt erhalten. „mich wählen (Name)“, wenn eine eigene Person gesetzt ist und noch nicht gewählt; „abbrechen“ bzw. Escape beim Ändern. Hinweis „Diese Person wurde nicht gefunden“ (`alert-warning`) für eine nicht sichtbare oder unbekannte Kennung aus der Adresse. Wie `ReferenceChooser` ohne Listbox-Rollen.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons?q=…&limit=8` (nur sichtbare Personen).

**Tests:** `e2e/read/kinship.spec.ts`.

### components/KinshipDiagram.tsx

**Zweck:** Zeichnung der Verbindung auf „Wie sind wir verwandt?“: `KinshipBloodDiagram` (Blutsverwandte), `KinshipPathDiagram` (Weg über Partnerschaften u.ä.), `KinshipLegend` (Zeichenerklärung).

**Wo eingesetzt:** `app/kinship/page.tsx` (Hauptzeichnung und je weitere Verbindung in einem aufklappbaren Bereich).

**Props/Daten:** eine Verbindung bzw. der Weg aus `lib/services/kinship-view.ts`, die Rollennamen („Erste Person“, „Zweite Person“).

**Verhalten:**

- *Blutsverwandte, breit (ab `sm`):* oben die gemeinsamen Vorfahren (eine Karte oder ein Paar, dazwischen ⚭ bei Ehe, sonst „und“), darunter eine Gabel aus Linien und zwei Spalten: links die Linie hinab zur ersten, rechts zur zweiten Person. Ist eine Person selbst der Vorfahr, eine Spalte.
- *Blutsverwandte, schmal:* dieselbe Kette als eine Spalte von der ersten Person hinauf zu den Vorfahren und hinab zur zweiten (Vorfahrenpaar untereinander). Die jeweils andere Fassung ist mit `display: none` ausgeblendet (also auch für Screenreader).
- *Weg:* eine Spalte in Wegreihenfolge.
- *Karten:* jede Karte ist eine sichtbare Person (die Seite rechnet nur über sie) und ein Link zur Personenseite: Name, Lebensjahre, die beiden gewählten Personen mit Messingrahmen und Rollenname. Platzhalter „Nicht freigegeben“ gibt es hier nicht mehr.
- *Zeichenerklärung (`KinshipLegend`):* leibliche Eltern/Kinder, Adoptiv-/Stief-/Pflegeeltern, bei Wegen zusätzlich Ehe/Partnerschaft.
- *Verbindungen:* jede mit ihrer Bezeichnung als Text („Tochter“, „Vater“, „Ehefrau“; Partnerschaften zusätzlich ⚭); die Linienart ist nur Zusatz: durchgezogen leiblich, gestrichelt Adoptiv/Stief/Pflege, doppelt (Akzentfarbe) Partnerschaft.
- *Screenreader:* zusätzlich die Kette als versteckte Textliste („Die Verbindung als Liste“) ohne Links; die Zeichnung ist eine Gruppe „Zeichnung der Verbindung“.

**Server oder Client:** ohne `"use client"`, ohne Hooks und Skript — als Server-Komponente gerendert.

**Ruft auf:** nichts.

**Tests:** `e2e/read/kinship.spec.ts` (Karten, Links, Telefon-Spalte, axe hell/dunkel bei 390 und 1280 px).

### components/kinship-url.ts

**Zweck:** `kinshipHref(a, b)` — Adresse `/kinship?a=…&b=…` (fehlende Teile weggelassen), für Server- und Client-Komponenten (deshalb nicht in der Client-Datei).

**Wo eingesetzt:** `app/kinship/page.tsx` (Tauschen), `KinshipPersonField`, `ReferencePanel`.

### components/MapExplorer.tsx

**Zweck:** Interaktive Karte „Wurzeln nach Jahr“ mit Zeitreise: eigene SVG-Karte ohne fremde Kachelserver, Kreise je Ort für das gewählte Jahr, Zeitstrahl-Regler mit Abspielen, Liste „Wer lebte …?“ mit Alter und Ort, Zeile „In diesem Jahr“, Legende und eine Ortstabelle als zugängliche Alternative.

**Wo eingesetzt:** `app/map/page.tsx` (nicht, wenn „Vorfahren“ ohne Bezugsperson gewählt ist).

**Props/Daten:** Kartendaten aller Jahre (Orte mit Koordinaten und Genauigkeit, Personen mit Lebensspanne, Ortsverlauf, Linienbits und Geburtsjahr-Angaben fürs Alter, Hochzeiten, Jahresbereich, Zahl ohne Lebensdaten), Startjahr, Großeltern der Bezugsperson (bzw. der einmalig per Adresse gezeigten Person) und ob Linien gezeigt werden; `history` (Zeitgeschichte) und `initialHistory` (Schalter aus dem Cookie, Standard an).

**Verhalten:**

- *Zeitgeschichte:* Zeile „Zeitgeschichte <Jahr>: …“ unter der Zählzeile mit den Ereignissen, die das (nachlaufende) Jahr berühren (`eventsInYear` aus `lib/history/events.ts`) — geordnet nach Geltungsbereich (`partitionByArea`): zuerst die zu den Orten passenden, an denen im Jahr Personen der Auswahl lebten (Gebiet je Ort `MapPlace.ar`, einmal mitgeliefert; nur Orte auf der Karte), Ort vor Land, dann „überall“; Ereignisse anderer Gegenden eingeklappt darunter („N Ereignisse anderer Gegenden“, `map-history-foreign`). Ohne Ort mit Gebiet bleibt die Reihenfolge nach der Zeit. Titel mit Jahren, Art/Region/Beschreibung als Tooltip, bei unbestätigten KI-Einträgen der Vermerk „von KI, ungeprüft“ (`HistoryAiNote`, auch im Tooltip der Marke), sonst „kein Ereignis aus der Liste“ (bzw. „kein Ereignis aus der Gegend der Personen“, wenn nur andere Gegenden betroffen sind), Kontexthilfe `zeitgeschichteKarte`; unter dem Balkenband feine Marken je Ereignis (Bahnen wie im Baum, nur Schmuck). Kästchen „Zeitgeschichte“ (`HistoryToggle`) in der ersten Zeile der Zeitreise; aus = weder Zeile noch Marken.

- *Zeitstrahl (Jahr):* über dem Regler ein Balkenband „Lebende je Jahr“ (`aliveByYear`, nur Schmuck, das aktuelle Jahr markiert); Schiebefeld über die ganze Spanne `yearMin`…`yearMax` (44 px hoch; Pfeile ±1, Bild-auf/-ab ±10, Pos1/Ende; `aria-valuetext` mit Jahr und Zahl der Lebenden); Knöpfe −10/−1/+1/+10 (mindestens 44 × 44 px, am Rand gesperrt); Feld „Gehe zu“ (Eingabetaste oder Verlassen übernimmt, `clampYear` begrenzt auf die Spanne, Unsinn stellt das alte Jahr wieder her). Jede Wahl von Hand hält das Abspielen an. Das Jahr wird ohne Neuladen in `?jahr=` geschrieben: ersetzt den Verlaufseintrag (nie ein neuer), nicht während des Abspielens und erst, wenn es 250 ms steht — Safari begrenzt die Zahl der Adressänderungen beim Ziehen. Das Feld „Gehe zu“ hält das Abspielen schon beim Fokus an — sonst überschriebe der nächste Takt Markierung und Eingabe.
- *Abspielen:* „Abspielen“ → „Pause“ → „Weiter“ (ein Jahr je Takt; Tempo langsam 1, normal 2, schnell 5 Jahre je Sekunde — so bleibt jedes Jahr lesbar). Hält am letzten Jahr an, von dort startet es wieder vorn; hält außerdem an, sobald der Tab in den Hintergrund geht (`visibilitychange`, dann „Weiter“). *Last:* keine Anfrage je Jahr — alle Jahre sind geladen, gerechnet wird im Browser; der nächste Takt beginnt erst, wenn das Jahr gezeichnet ist, auf langsamen Geräten stauen sich also keine Jahre. Startet nie von selbst, deshalb auch bei `prefers-reduced-motion: reduce` vorhanden; Kreise wechseln immer ohne Übergang. Kontexthilfe `karteAbspielen` neben „Tempo“.
- *Jahr auf der Karte:* `MapYear` unten links über „heutige Grenzen“, im Vollbild mit der Zahl der Lebenden darunter; Beschriftungen halten die Ecke frei. Nur für das Auge (`aria-hidden`).
- *Ansage:* Beim Abspielen schweigen Jahr (`output` mit `aria-live="off"`) und Zählzeile. Beim Anhalten nennt ein unsichtbarer Status (`map-announce`) Jahr und Zahl der Lebenden; im Vollbild, wo die Zählzeile fehlt, auch jedes von Hand gewählte Jahr.
- *Vollbild:* `useTreeFullscreen` (`?vollbild=1`, Escape, Zurück, übrige Seite `inert`), Knopf `map-fullscreen` oben rechts auf der Karte. Die Komponente selbst wird zur Überlagerung (`data-fullscreen`): oben der Zeitstrahl, darunter die Karte über den ganzen Rest; Zahlen, Zeitgeschichte-Zeile, Legende, Ortstabelle und Schritt-Knöpfe (auf dem Telefon hinter „Mehr“) sind ausgeblendet. Die Liste „Wer lebte …?“ ist zunächst zu; „Liste“ (`map-list-toggle`) oder die Wahl eines Kreises öffnet sie rechts (Telefon: unten, höchstens 40 % der Höhe), „Schließen“ setzt den Fokus auf die Karte. Nach dem Beenden wird `jahr` in der Adresse nachgezogen (der Eintrag davor kennt noch das alte).
- *Zählzeile:* Lebende, davon auf der Karte, „ohne bekannten Ort“ und „Ort nicht auf der Karte“ als anklickbare Auswahl; `aria-live` nur, wenn nicht abgespielt wird.
- *In diesem Jahr:* aufklappbare Zeile (`details`) mit Zahl der Geburten (ersatzweise Taufe), Hochzeiten und Todesfälle (ersatzweise Beerdigung) des Jahres, aufgeklappt drei Namenslisten mit Links (`eventsInYear`).
- *Wer lebte …? (Seitenleiste):* ohne Auswahl alle Lebenden des Jahres (`livedInYear` — dieselben wie die Zählzeile) mit Zahl, Name (Link), Alter (`formatAge`) und Ort bzw. Lebensdaten; „Ordnen“ nach Ort (Standard, Gruppen mit Ortsknopf und Zahl, `groupLivedByPlace`), Name oder Alter (`sortLived`). Zunächst 100 Zeilen, „Alle … zeigen“. Liste und „In diesem Jahr“ rechnen mit `useDeferredValue` und dürfen beim Abspielen kurz nachlaufen. Kontexthilfe „?“ (`HelpLink` „zeitreise“).
- *Karte:* Kartengrund über `MapBackdrop` (Grenzen, Küsten, Gradnetz, Ländernamen), Projektion und Ausschnitte aus `lib/map/projection.ts`. Kreisfläche wächst mit der Zahl (`radiusPx`: gut 8 px für eine Person, höchstens 64 px), ab etwa drei Personen mit Zahl (Schrift mit dem Kreis wachsend); mit Linien als Tortenstücke mit Farbe **und** Muster je Linie. Jeder Kreis hat einen weichen Schatten und einen hellen bzw. im Dunkeln dunklen Rand (`--map-dot-edge`); Zeigen färbt den Rand in `--map-ring`, der gewählte Kreis (`data-selected`) bekommt zusätzlich einen äußeren Ring mit Lichthof. Große Kreise liegen unten, kleine oben. Ortsnamen (`shortPlace`, Kurzform bis zum ersten Komma) stehen neben den Kreisen — für die größten 60 Orte rechts, links, oben oder unten, wo weder ein Kreis noch eine andere Beschriftung noch ein Bedienelement liegt (`placeLabels`), sonst entfallen sie; sie sind nicht anklickbar (`map-place-labels`). Die Ländernamen weichen Kreisen und Ortsnamen aus. Kreise und Beschriftungen erst nach dem Einhängen gezeichnet (Gleitkomma-Unterschiede Server/Browser).
- *Fläche:* füllt die Breite ihres Containers; Höhe über das Seitenverhältnis (Telefon 4:5, ab `sm` 16:10), mindestens 300 px, höchstens 78 % der Bildschirmhöhe — wächst also in breiten Containern mit, ohne zum flachen Streifen zu werden.
- *Bedienung:* Ziehen (Maus/ein Finger), zwei Finger und Mausrad zoomen, Knöpfe +/− oben rechts unter „Vollbild“ (`MapZoomButtons`; unter `md` 44 px, darüber 36 px), Ausschnitte „Orte“ (alle Orte der Auswahl über alle Jahre mit mindestens etwa 13° Länge Umgebung), „Europa“, „Welt“ oben links als zusammenhängende Leiste (`MapToolGroup`, gedrückt in Patina-Grün); unten links „heutige Grenzen“, unten rechts die Maßstabsleiste (`MapScale`). Auf der fokussierten Karte Pfeiltasten und +/−, der Rahmen zeigt dann den Fokus. Ein Klick nach echtem Ziehen wählt keinen Kreis. Größenänderungen behalten den gewählten Ausschnitt; ein selbst verschobener behält Mitte und gezeigte Fläche (`resizeViewBox`), Vollbild an/aus ist also umkehrbar.
- *Startausschnitt:* die Hauptregion der Personen des Startjahres (`startBox` in `lib/map/start-view.ts`: mindestens 80 % der Personen, dazu alle nahen Orte auch anderer Jahre; weg fällt nur weit Entferntes). Dann ist keiner der drei Knöpfe gedrückt; zeigt er ohnehin alle Orte, gilt stattdessen „Orte“. Er ändert nur den Blick — Zahlen, Listen und Filter bleiben. Beim Jahreswechsel und Abspielen bleibt er stehen; bei neuer Auswahl (Vorfahren/alle, andere Bezugsperson) richtet er sich neu aus, solange niemand selbst verschoben oder gezoomt hat. Das Startjahr ist `defaultYear` (die meisten Personen an einem Ort der Karte) bzw. `?jahr=`.
- *Auswahl:* Kreis, Ortszeile oder Ortsüberschrift der Liste filtert die Seitenleiste auf die Personen dort (Überschrift = Ort, Links zur Personenseite, Alter, ggf. Kurzzeichen, Hinweis bei nur Region/Land bekannt; „nach Ort“ wird dann „nach Name“) und setzt den Fokus auf deren Überschrift; „Alle Orte zeigen“ hebt den Filter auf.
- *Ortstabelle:* „Orte im Jahr …“ unter der Legende über die volle Breite, bei genug Platz in mehreren Spalten (`flow-list`), zunächst 30 Zeilen, „Alle … Orte zeigen“.
- *Barrierefreiheit:* SVG mit `role="img"` und ausführlichem `aria-label`, Tooltips je Kreis und Land, Tabelle als gleichwertige Alternative.
- *Breiten:* Telefon (unter 640 px) — über der Karte nur Jahr, „Abspielen“ und Regler; Tempo, Zeitgeschichte, „Gehe zu“ und die Schritt-Knöpfe klappt „Mehr“ auf (`map-tools-toggle`, `PhoneToolsButton`). Die Karte folgt direkt darauf, dann Zählzeile, Zeitgeschichte, „In diesem Jahr“, Seitenleiste, Legende und Ortsliste (Reihenfolge per CSS `order`; im Dokument stehen die Zahlen vor der Karte). Seitenleiste unter der Karte, Auswahlfeld in Viewportbreite begrenzt; ab `lg` Seitenleiste rechts (18rem, ab `2xl` 22rem, Liste dann fast so hoch wie die Karte); darunter Legende und Ortsliste untereinander über die volle Breite.
- Farben der Karte über `--map-*`, Linien über `--line-*` (hell/dunkel, unverändert).

**Server oder Client:** Client.

**Ruft auf:** `fetch("/geo/countries.json")` über `useCountries` (`MapBackdrop`, `loadCountries` aus `lib/map/countries.ts`; statische Datei, keine API-Route; gemeinsamer Zwischenspeicher mit `LifePathMap` und `PlaceMiniMap`). Die Kartendaten liefert die Seite serverseitig (`loadMapView`); keine API-Route aus der Komponente.

**Tests:** `e2e/read/map-fullscreen.spec.ts` (Vollbild an/aus, Escape, Adresse und Verlauf, Liste, Abspielen mit Ende, Tempo, Anhalten von Hand und im Hintergrund, Jahr auf der Karte, Ansage, Telefon, „Bewegung reduzieren“, axe hell/dunkel); `e2e/read/map.spec.ts` (Kreise, Grenzen, Legende, Regler per Tastatur ohne Neuladen, Bild-ab, Schritt-Knöpfe, Jahreseingabe mit Begrenzung, Jahr in der Adresse, „Wer lebte“ mit Zahl gleich Zählzeile, Sortieren nach Alter, Kreis filtert die Liste, „In diesem Jahr“ aufklappen, Abspielen/Pause/Weiter, „Bewegung reduzieren“, Kreis-Auswahl, Ortsliste und Fokus, Startausschnitt, Ausschnitte/Zoom, axe, Telefon: Tippflächen ≥ 44 px, kein Querscrollen). Rechenlogik: `tests/map.test.ts` (`snapshot`, Zeitreise-Helfer, Projektion, `zoomAt`, `fitViewBox`, Kartengrund-Hilfen aus `lib/map/labels.ts`, Laufzeit), `tests/map-start-view.test.ts`, `tests/map.db.test.ts`. Pfeiltasten auf der Karte und „ohne bekannten Ort“-Auswahl sind nicht gezielt getestet. Zeitgeschichte: `e2e/read/history.spec.ts`, `e2e/write/history.spec.ts` (auch Block „Geltungsbereich“: passendes vorn, anderes eingeklappt); Rechenzeit der Ordnung je Jahr im Leistungstest von `tests/map.test.ts`.

### components/MapBackdrop.tsx

**Zweck:** Gemeinsamer Kartengrund und Bedienelemente der SVG-Karten (`MapExplorer`, `LifePathMap`, `PlaceMiniMap`), damit alle drei gleich aussehen.

**Bausteine:**

- `useCountries` — lädt die Ländergrenzen einmal je Seite (`loadCountries`).
- `MapBackdrop` — zeichnet in ein `<svg>` von unten nach oben: Gradnetz (ein Pfad über den sichtbaren Ausschnitt, Abstand nach Zoomstufe über `graticuleStep`, Linie 1 px unabhängig vom Zoom), hellen Küstensaum und feine Küstenlinie (dieselben Länderpfade per `<use>` unter den Ländern, so bleibt nur die Meeresseite sichtbar — an Landgrenzen deckt das Nachbarland sie zu), die Länder (Fläche `--map-land`, Grenzen `--map-border` in der Breite `borderPx` je Zoomstufe; Tooltip mit dem Ländernamen, Test-Kennung über `countriesTestId`, bei `MapExplorer` `map-countries`) und die Ländernamen. Die Länderpfade sind einmal erzeugt (`memo`) und werden beim Verschieben nicht neu angelegt; Linienstärken und Schrift rechnen in Bildschirmpunkten.
- *Ländernamen:* in Großbuchstaben, gesperrt, serif in `--map-label` mit Lichthof in Landfarbe, nur Schmuck (`aria-hidden`, keine Zeigerereignisse). Stehen am Beschriftungspunkt aus `countries.json` (sonst Mitte des größten Teilstücks, `mainBounds`), Schriftgröße 9–14 px nach Größe des Landes auf dem Bildschirm; nur wenn der Name ins größte Teilstück passt, ganz im Bild liegt und nichts berührt: größte Länder zuerst, Abstand 10 px zu anderen Namen und zu den Rechtecken in `avoid` (Kreise, Ortsnamen, Pillen, Bedienelemente).
- `overlayRects` — Bereiche der schwebenden Bedienelemente (oben links Ausschnitt-Leiste, oben rechts Vollbild und Zoom, unten links „heutige Grenzen“ und mit `year` das Jahr, unten rechts Maßstab), die Beschriftungen frei lassen.
- `MapToolGroup`/`MapToolButton` — schwebende Knopfleiste auf halbdurchsichtiger Fläche mit Trennlinien; gedrückte Knöpfe (`aria-pressed`) in Patina-Grün; unter `md` 44 px, darüber 36 px; sichtbarer Fokus.
- `MapFullscreenButton` — „Vollbild“/„Vollbild beenden“ rechts oben, Aussehen wie im Stammbaum (`FULLSCREEN_BUTTON_CLASS`, `FullscreenIcon`); auf dem Telefon kurz „Beenden“, unter 360 px nur das Symbol, der zugängliche Name bleibt voll. `MAP_FULLSCREEN_CLASS` ist die Überlagerung dazu.
- `MapYear` — Jahr groß unten links auf eigenem, fast deckendem Grund (Kontrast über Land, Meer und Kreisen), optional mit einer Zeile darunter; `aria-hidden`, lässt Klicks durch.
- `MapZoomButtons` — „+“/„−“ rechts unter dem Vollbild-Knopf (zugängliche Namen „Hineinzoomen“/„Herauszoomen“).
- `MapScale` — Maßstabsleiste unten rechts (`scaleBar`, für die Mitte des Ausschnitts, runde Strecke 1/2/5 × 10ⁿ km, etwa 90 px), nur Schmuck (`aria-hidden`, `map-scale`); entfällt, wenn sie unsinnig klein oder groß würde.
- `MapBordersNote` — Hinweis „heutige Grenzen“ unten links.

**Regeln:** Farben ausschließlich über `--map-*` (hell und dunkel, `app/globals.css`); die Linienfarben `--line-*` bleiben unberührt. Das Meer ist der Hintergrund des Rahmens `.map-frame`, nicht Teil des SVG. Nichts lädt von fremden Servern.

**Server oder Client:** Client.

**Tests:** Hilfsrechnungen in `tests/map.test.ts` („Kartengrund“); Darstellung indirekt über `e2e/read/map.spec.ts` und `e2e/read/lifepath.spec.ts`.

### components/ReferenceBar.tsx

**Zweck:** Leiste „Bezugsperson“ — eine Komponente für alle Stellen, an denen die Bezugsperson gilt und gewählt wird: Baum (alle vier Ansichten), Karte (Vorfahren, alle, Lebensweg) und Forschungs-Fortschritt. Es gibt nur eine Bezugsperson (Cookie `tree-bezug`, sonst „Das bin ich“); Fachliches: [bezugsperson.md](../fachlich/bezugsperson.md).

**Wo eingesetzt:** `app/tree/page.tsx` (Kopfzeile, ab breiten Bildschirmen rechtsbündig; nicht ohne freigegebene Familie), `app/map/page.tsx` (beide Betriebsarten, in `map-controls`), `app/progress/page.tsx` (in `progress-controls`).

**Props/Daten:** `reference` (`ReferenceSummary` aus `lib/reference.ts`: Kennung, Name, Herkunft, eigene Person; oder null), im Baum der rohe Wert von `?bezug=`, auf Karte und Fortschritt `shown` (einmalige Ansicht, siehe unten).

**Verhalten:**
- Zeigt die Bezugsperson über `ReferenceChip` („Bezugsperson: <Name> (ich)“ bzw. „Sicht von: <Name> · zurück zu mir“/„aufheben“); ohne Bezugsperson „Bezugsperson: keine“ (`reference-none`).
- `ReferenceChooser` („Andere Person …“, ohne Bezugsperson „Person wählen …“): die gewählte Person wird im Cookie gemerkt (die eigene Person löscht es stattdessen), dann zeigt der Router die aktuelle Adresse ohne `bezug`, `focus` und `person` neu (`push` + `refresh`) — im Baum rückt die neue Bezugsperson so in die Mitte, Betriebsart, Tiefe, Ansicht und Vollbild bleiben.
- `shown` — einmalige Ansicht per Adresse (`?person=` auf Karte und Fortschritt; Einstieg „Lebensweg auf der Karte“ der Personenseite, alte Lesezeichen): statt des Chips „Nur hier: <Name> · als Bezugsperson übernehmen · zurück zur Bezugsperson“ (`reference-oneoff`, `-adopt`, `-back`). Übernehmen merkt die Person wie eine Wahl; „zurück“ entfernt nur `person` aus der Adresse (fehlt ohne Bezugsperson). Ob eine Ansicht einmalig ist, entscheidet `oneOffPerson` (`lib/reference.ts`): Person aus der Adresse, sichtbar und nicht ohnehin die Bezugsperson.
- Kontexthilfe „?“ (`HelpLink` mit `testId="reference-help"`) zu `/hilfe/stammbaum#bezugsperson-waehlen`.
- Während der Navigation `aria-busy`, Knöpfe gesperrt. Telefon: alle Knöpfe 44 px hoch, Leiste bricht um.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons?q=…&limit=8` (über `ReferenceChooser`); Router; Cookie über `components/reference-cookie.ts`.

**Datenschutz:** Die Suche liefert nur sichtbare Personen; der Server prüft die gemerkte Kennung bei jedem Aufruf erneut (`resolveReference`) — eine gesperrte oder unbekannte fällt still weg.

**Tests:** `e2e/read/reference.spec.ts` (Wahl im Baum → Karte, Lebensweg, Fortschritt, Ringe, Druckseite zeigen dieselbe; „zurück zu mir“; ohne eigene Person wählen und aufheben), `e2e/read/map.spec.ts` (Wahl auf der Karte → Baum öffnet bei ihr; altes Lesezeichen `?person=`), `e2e/read/lifepath.spec.ts` (Einstieg von der Personenseite, „als Bezugsperson übernehmen“), `e2e/read/progress.spec.ts` (Wahl, „aufheben“, Tiefe bleibt, Tippziele); `tests/reference.test.ts` (`oneOffPerson`), `tests/reference.db.test.ts` (`summarizeReference`, `loadReferenceSummary`).

### components/ReferenceChooser.tsx

**Zweck:** Knopf „Andere Person …“ mit aufklappendem Suchfeld der Leiste `ReferenceBar` (früher `MapPersonChooser`, eigene Ausgangsperson der Karte — entfallen).

**Wo eingesetzt:** nur in `ReferenceBar`.

**Props/Daten:** `label`, `testId` (Standard `reference-choose`; Feld `-input`, Treffer `-hit` mit `data-person-id`), `disabled`, `onPick(id)` — was nach der Wahl geschieht, entscheidet die Leiste.

**Verhalten:** Öffnen setzt den Fokus ins Suchfeld; ab zwei Zeichen verzögert gesucht (max. 8 Treffer, Name und Lebensdaten über `lifeSpan`; auf dem Telefon je 44 px hoch), „Niemand gefunden.“ bei leerem Ergebnis. Schließen bei Klick daneben, Escape oder Fokusverlust (`useDismiss`). Das Suchfeld wird beim Öffnen so verschoben, dass es ganz im Bild bleibt (Knopf links oder rechts, 16 px Rand); Box höchstens Bildschirmbreite minus Rand; Feld nutzt `.field` (16 px, 44 px). Liste mit `aria-busy`; die Trefferliste ist eine einfache Knopfliste ohne Listbox-Rolle.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons?q=…&limit=8`.

**Tests:** über `ReferenceBar` (siehe dort).

### components/reference-cookie.ts

**Zweck:** Browser-Helfer der Bezugsperson: `rememberReference(id | null)` schreibt bzw. löscht das Cookie `tree-bezug` (ein Jahr), `REFERENCE_DROP_PARAMS` (`bezug`, `focus`, `person`) und `addressWithout(names)` (aktuelle Adresse ohne diese Parameter).

**Wo eingesetzt:** `ReferenceBar`, `ReferenceChip`.
### components/LifePathMap.tsx

**Zweck:** Betriebsart „Lebensweg“ der Karte: die Orte eines Lebens bzw. die Geburtsorte einer Vater- oder Mutterlinie als Weg mit nummerierten Punkten und Pfeilen, daneben die Liste der Stationen. Regeln und Datenschutz: [dienste.md](dienste.md#libserviceslife-pathts), Logik `lib/map/life-path.ts`.

**Wo eingesetzt:** `app/map/page.tsx` (`?mode=lebensweg`, nur mit sichtbarer Person).

**Props/Daten:** fertiger Weg vom Server (`LifePath`: Stationen mit Nummer, Titel, Zusatz, Datumstext, Kurzjahr, Ortstext, Ortsstatus, Punkt; Punkte mit Koordinaten, Bezeichnung, Genauigkeit und ihren Stationen; Teilstücke mit „übersprungen“), Art (`person`, `father`, `mother`) und bei Linien der Grund des Endes.

**Verhalten:**

- *Karte:* dieselbe Technik wie `MapExplorer` (Kartengrund `MapBackdrop`, Projektion `lib/map/projection.ts`, Verschieben/Zoomen mit Maus, Finger, Rad, Knöpfen +/− und Pfeiltasten — eigener, schlanker Code für die Bedienung; Bedienelemente, Maßstab und Rahmen wie dort). Fläche wie bei `MapExplorer` (4:5 bzw. 16:10, höchstens 78 % der Bildschirmhöhe). Ausschnitt „Ganzer Weg“ passt sich dem Weg an (Standard; rechts bleibt geschätzt Platz für die Beschriftungen, höchstens 45 % der Breite; ein einzelner Ort mit etwa 9° Länge Umgebung, ein Weg mit mindestens etwa 3,5°, ohne Punkte Europa); bis zum ersten Verschieben bleibt der Weg bei Größenänderungen eingepasst.
- *Weg:* Teilstücke als leicht gewölbte Kurve (quadratisch, Wölbung 16 % der Länge nach rechts in Wegrichtung) mit heller/dunkler Kontur und Pfeil in der Kurvenmitte (nur bei genug Länge), gestrichelt, wenn dazwischen Stationen ohne Ort auf der Karte liegen. Hin und zurück zwischen denselben Orten wölben sich dadurch gegeneinander; zusätzlich sind beide Teilstücke leicht versetzt. Punkte als Pillen mit den Nummern („3“, „1–2“, „2, 4“) und weichem Schatten (als Linie mit runden Enden gezeichnet — je Punkt bleibt genau ein `rect`, daran hängen die Tests), gewählt mit äußerem Ring in `--map-ring`. Überdecken sich Pillen naher Orte auf dem Bildschirm, rücken sie auseinander (`separate`); ein feiner Strich mit kleinem Punkt führt dann zum echten Ort. Die Beschriftung (Person: Jahr bzw. Jahresspanne; Linie: Name und Jahr) steht rechts, links, über oder unter der Pille — die erste Lage, die keine Pille, keine andere Beschriftung und kein Bedienelement berührt; passt keine, rechts. Punkte mit gleichen Koordinaten (Rückkehr an einen früheren Ort) zeichnet die Komponente als eine Marke mit allen Nummern („1–2, 5–6“) und allen Beschriftungen; Antippen geht deren Stationen reihum durch. Unsichtbare Tippfläche 44 px. Gezeichnet erst nach dem Einhängen (Gleitkomma).
- *Auswahl:* Station in der Liste antippen hebt sie und ihren Punkt hervor (`aria-pressed`, Ring), erneut antippen hebt auf; Punkt antippen wählt seine erste Station (bei zusammengefassten Punkten reihum) und scrollt sie ohne Animation in Sicht. Ein Klick nach echtem Ziehen wählt nichts.
- *Liste:* „Stationen“ bzw. „Generationen“ als nummerierte Liste (Knöpfe mindestens 44 px); Nummernkreis gestrichelt, wenn die Station nicht auf der Karte ist; ungenaue Daten ohne eigenen Hinweis (die Unsicherheit steht in der Angabe selbst: „um 1858“, „vor 1900“; reine Jahres- oder Monatsangaben ohne Zusatz); Hinweise „Ort nicht zugeordnet“, „Ort nicht zuordenbar“, „nur die Region/das Land bekannt“; bei Linien daneben der Link „Personenseite“ und oben der Grund des Endes („Weiter hinauf nicht freigegeben.“ …). Darunter „ohne Datum“ (ohne Nummer, nicht Teil des Wegs).
- *Barrierefreiheit:* nichts nur über Farbe (Nummern, Liste, Legendensatz zu Pfeilen und Strichelung); SVG mit `role="img"` und `aria-label`; Liste als gleichwertige Alternative.
- *Breiten:* Telefon Karte oben, Liste darunter; ab `lg` Liste rechts (22rem, ab `2xl` 26rem).
- Farben über `--path-*` (hell/dunkel, `app/globals.css`) und `--map-*`. Kein „Abspielen“ und keine Jahresanzeige (es gibt keinen Jahresregler).
- *Vollbild:* wie bei `MapExplorer` (`useTreeFullscreen`, `MapFullscreenButton`); die Karte füllt das Fenster, die Liste ist zunächst zu und geht über „Stationen“ bzw. bei Linien „Liste“ (`lifepath-list-toggle`) oder einen angetippten Punkt auf.

**Server oder Client:** Client.

**Ruft auf:** nur `useCountries` bzw. `loadCountries` (statische Datei); den Weg liefert die Seite serverseitig.

**Tests:** `e2e/read/lifepath.spec.ts`, Vollbild in `e2e/read/map-fullscreen.spec.ts`; Logik `tests/life-path.test.ts`, Dienst `tests/life-path.db.test.ts`.

### components/Avatar.tsx

**Zweck:** Rundes Porträt mit dezentem Geschlechtsring; ohne Bild die Initialen. Verstorbene leicht entsättigt.

**Wo eingesetzt:** `app/people/page.tsx` (Personenliste) und `app/people/[id]/page.tsx` (`lg` im Kopf bzw. in der Seitenleiste der Personenseite, `md` bei den Verwandten).

**Props/Daten:** Person (Vor-/Familienname, Geschlecht, Porträt-ID, optional Todesdatum und `deceased` — entsättigt wird bei einem von beiden), Größe `md`/`lg`. Geladen wird immer die Vorschau (`?variant=thumb`).

**Verhalten:** Bild mit leerem `alt` (dekorativ, der Name steht daneben), verzögert geladen; Initialen sind `aria-hidden`. `lg` gibt es nur für die Personenseite: ab `sm` etwas größer (Kopf über die volle Breite), ab `lg` wieder kleiner (schmale Seitenleiste, damit die Familie Platz hat). Ringe und Initialfarben kommen wie bei `PersonNode` aus `components/gender-style.ts` (`GENDER_RING`, `GENDER_INITIALS_BG`).

**Server oder Client:** ohne `"use client"` — läuft als Server-Komponente, ist aber auch im Client verwendbar (keine Hooks).

**Ruft auf:** Bild über `/api/media/<id>?variant=thumb`.

**Tests:** `e2e/write/media.spec.ts` („Porträt erscheint auf der Baumkarte und in der Personenliste“); sonst nur indirekt über Seitentests der Personenliste/-seite.

### components/gender-style.ts

**Zweck:** Gemeinsame Tailwind-Klassen für die dezente Geschlechtsmarkierung an Porträts: `GENDER_RING` (Ring) und `GENDER_INITIALS_BG` (Initialen ohne Bild), dazu der Typ `Gender`. Liegt unter `components/`, weil Tailwind nur `app/` und `components/` nach Klassen durchsucht.

**Wo eingesetzt:** `Avatar`, `PersonNode` — beide Darstellungen sehen dadurch gleich aus.

## Gestaltungssystem: app/globals.css

Globale Styles plus wenige gemeinsame Bausteinklassen statt einer Komponentenbibliothek; die Seiten bleiben dadurch einfache Server-Komponenten. `tailwind.config.ts` benennt die Variablen als Tailwind-Farben.

**Farben und Tokens**

- Farbwerte als RGB-Kanäle in CSS-Variablen, damit Tailwind Deckkraftstufen bilden kann (`rgb(var(--x) / <alpha-value>)` in `tailwind.config.ts`).
- `--paper` (warmer Seitenhintergrund) und `--surface` (Karten/Felder) → Tailwind `bg-paper`, `bg-surface`.
- `--accent-50` … `--accent-900`: gedecktes Patina-Grün (Hauptakzent, Knöpfe, aktive Zustände) → `accent-*`.
- `--brass-100` … `--brass-700`: Messing für Hervorhebungen (Suchtreffer, Bezugsperson, Warnungen, Fokusrahmen) → `brass-*`.
- `--footer-h`: Höhe der Fußzeile mit Build-Angabe, von der Baumseite für ihre Höhenberechnung genutzt.
- `--safe-top`, `--safe-right`, `--safe-bottom`, `--safe-left`: sichere Bereiche (`env(safe-area-inset-*)`, sonst 0) für `viewport-fit=cover` in der installierten App; Kopfzeile oben, Fußzeile unten, `body` seitlich, Baumseite in ihrer Höhe ([pwa.md](pwa.md)).
- Schriften über `--font-sans`/`--font-serif` (in `tailwind.config.ts` als `font-sans`/`font-serif`); Überschriften `h1`–`h3` serif.
- Schatten `shadow-card` und `shadow-lift` (in `tailwind.config.ts`).
- Karten: `--map-*` (Kartengrund, Kreise, Beschriftungen) und `--path-*` (Lebensweg), je hell und dunkel; dazu die Klassen `.map-frame` (Rahmen der Kartenfläche: Meer mit Tiefe zum Rand, weiche Innenschattierung, Fokusrahmen, sobald das SVG per Tastatur fokussiert ist) und `.map-dot`/`.map-dot-edge` (Rand eines Kreises beim Zeigen, Übergang aus bei „Bewegung reduzieren“). Siehe [`MapBackdrop`](#componentsmapbackdroptsx).

**Grundregeln**

- `html` und `body` in Papierfarbe (kein heller/dunkler Streifen beim Überziehen). `body` mindestens sichtbare Höhe (`100dvh`, mit `100vh` als Rückfall davor — bewusst nicht als Tailwind-Klassen, wegen deren Reihenfolge).
- Sichtbarer Tastaturfokus überall über `:focus-visible` (Messing-Umriss), Mausklicks ohne Rahmen.
- `html.tree-fullscreen`: kein Scrollen der Seite, solange Stammbaum oder Karte im Vollbild ist (`useTreeFullscreen`).

**Knopf- und Feldklassen (`@layer components`)**

- `.btn` (Basis), `.btn-primary` (Akzent gefüllt), `.btn-secondary` (Fläche mit Rand), `.btn-danger`, `.btn-sm`, `.btn-link` (Textknopf in Listen), `.btn-link-danger`. Deaktiviert: halbe Deckkraft, Sperrcursor.
- **Auswählen — Regel:** eine Form je Art von Bedienelement, und „ausgewählt“ ist überall gefülltes Akzentgrün (hell `accent-700` mit weißer, dunkel `accent-300` mit dunkler Schrift). `.segmented` mit `.segment`: eines von wenigen, die zusammengehören, als verbundene Leiste (Baumansicht, Richtung und Färbung der Ringe, Druckansicht, Vorfahren/Alle/Lebensweg, Art des Wegs, „Orte/Europa/Welt“ über `MapToolButton`, „nach Land/Region“, Generationen im Fortschritt, Art der Auswahl im GEDCOM-Export). `.chip`: Filter und Mehrfachauswahl, rund, darf umbrechen (Klassen der Dubletten, KI-Prüfung, Status der Orte, Klassen in „Importe verbinden“, Arten in der Import-Vorschau, Familien einer Person). Kontrollkästchen: etwas an- oder ausschalten. Den Zustand liest das CSS aus `aria-pressed`, `aria-current`, `aria-selected` bzw. einem angekreuzten Feld darin — keine eigenen Klassen je Stelle. Fokusrahmen im Segment innen, weil die Leiste außen abschneidet.
- Kontrollkästchen, Auswahlpunkte und Regler tragen überall `accent-color` in Akzentgrün und dieselbe Größe (1rem, Telefon 1,25rem); keine `accent-*`-Klassen an einzelnen Feldern. Nicht umgestellt: der Favoriten-Stern (Messing, eigenes Zeichen), gewählte Zeilen in Listen (heller Grund mit grünem Ring) und die Seitenzahlen (Knöpfe). Test: `tests/gestaltung.test.ts`.
- **Textlinks — Regel:** Was sich anklicken lässt, ist Akzentgrün. `.link`: Verweis im Fließtext, auch Namen und Orte in Sätzen — unterstrichen, in der Schriftgröße des Satzes. `.link-title`: Name oder Titel, der allein in Zeile, Liste oder Tabelle steht — halbfett, Strich erst beim Zeigen. `.btn-link`: Aktion oder Weg zu einer anderen Seite. In farbigen Hinweisen (`.alert-*`) nehmen `.link` und `.link-title` deren Schriftfarbe an. Ganze Karten als Link (Personenliste, Verwandte, Einstieg) bleiben wie sie sind. Ausnahmen: der Oberbegriff über dem Titel (`.eyebrow`) und die abweichende Angabe (Messing).
- **Hilfe-Kreis — Regel:** steht immer in derselben Zeile hinter dem, was er erklärt (Überschrift, Beschriftung, Satz; im Satz mit geschütztem Leerzeichen davor, damit er nie allein umbricht), und ist überall gleich groß: `.help-circle` 18 px, auf dem Telefon 24 px; allein stehend (`.help-dot`) mit 44 px Tippfläche, deren Überstand ein negativer Außenabstand ausgleicht. Nie eigene Größen oder Abstände je Stelle.
- `.field`, `.field-invalid`, `.field-label`, `.field-error`.
- `.card`, `.badge`, `.badge-accent`, `.badge-alt` (abweichende Zweitangabe), `.alert` mit `-error`, `-warning`, `-success`, `-info`.
- `.file-input`: Dateiauswahl (`BackupImport`, `GedcomImport`) samt Knopf des Browsers. Der Rahmenstil `solid` steht ausdrücklich da — Tailwinds Grundstile setzen ihn für `::file-selector-button` nicht, der Browser zeichnet sonst `outset` (zwei Seiten scheinen zu fehlen).
- `.disclosure` (Zeile zum Aufklappen) und `.disclosure-icon`: siehe [`DisclosureIcon`](#componentsdisclosureicontsx).
- Text: `.muted`, `.page-title`, `.section-title`, `.eyebrow`; `.keep-together` hält eine kurze Angabe zusammen (Lebensdaten in Klammern: `RecordCards`, `DuplicateBanner`, `FollowUpDuplicates`, Titel der Suchtreffer) — sie rückt als Ganzes in die nächste Zeile und bricht nur, wenn sie allein breiter als die Zeile ist.

**Telefon-Regeln (unter 768 px)**

- `.btn` und `.field` mindestens 44 px hoch; `.field` 16 px Schrift (verhindert Zoom beim Antippen auf iOS).
- `.btn-link` mit größerer Schrift und 44 px Tippfläche, die per negativem Außenabstand das Layout nicht verändert; `.btn-sm` etwas größer.
- Kontrollkästchen und Auswahlpunkte 1,25 rem (sonst 1 rem); `.segment` und `.chip` mindestens 44 px hoch.
- React-Flow-Zoomknöpfe 44 × 44 px nebeneinander am unteren Rand statt übereinander.

**React Flow**

- Attribution ausgeblendet, Bedienknöpfe abgerundet, Übersichtskarte auf `--surface`; im dunklen Schema Bedienknöpfe in Flächenfarbe mit hellem Symbol.

**Linienfarben**

- `--line-ff` (Blau, Großvater väterlicherseits), `--line-fm` (Grün), `--line-mf` (Rot), `--line-mm` (Gelb), angelehnt an die farbfehlsichtigen-freundliche Okabe-Ito-Palette; je `--line-*-fg` als Schriftfarbe auf der Linienfarbe. Nie allein verwendet — Kurzzeichen (und auf der Karte Muster) kommen immer hinzu.
- Karte: `--map-sea`, `--map-land`, `--map-border`, `--map-neutral` (Personen ohne Ahnenlinie), `--map-ring` (gewählter Kreis).
- Lebensweg (`LifePathMap`): `--path-stroke` (Weg, Pfeile, Punkte), `--path-casing` (Kontur und Schrifthof), `--path-fg` (Nummern auf den Punkten), `--path-label` (Beschriftung); je hell und dunkel. Nie allein — Nummern und Liste.
- Diagramme (`DonutChart`): `--chart-1` … `--chart-8` (unterscheidbare Kategorienfarben, die ersten drei wie die Ahnenlinien, hell mit mindestens 3:1 Kontrast zur Kartenfläche) und Grautöne `--chart-other` („Sonstige“), `--chart-unassigned`, `--chart-unknown`, `--chart-restricted`; im dunklen Schema hellere Töne. Nie allein — Legende mit Bezeichnung und Prozent.
- Ringe (`AncestorRings`): `--rings-strength` (Dämpfung der Flächenfarben, im Dunklen 0,82), `--rings-ink` (Schrift auf den Flächen), `--rings-restricted` und `--rings-hatch` (Schraffur „nicht freigegeben“), `--rings-gap` (leere Plätze); je hell und dunkel.

**Dunkles Schema**

- Ausschließlich über `prefers-color-scheme: dark` (kein Umschalter): dunkle Werte für `--paper`, `--surface`, alle `--line-*` (hellere Töne, dunkle Schrift darauf), `--map-*`, `--path-*`, `--chart-*` und `--rings-*`; Fließtext hell. Die `accent`- und `brass`-Skalen haben keine dunklen Werte; Komponenten wählen im Dunklen über `dark:`-Klassen andere Stufen.
- `color-scheme: light dark` auf `:root`, damit Browser-Bedienelemente mitziehen.

**Tests:** `e2e/read/mobile.spec.ts` (Tippziele, 16-px-Feld, `dvh`-Mindesthöhe, kein Querscrollen), `e2e/read/quality.spec.ts` (axe auf Desktop- und Telefonbreite, dazu alle Hauptseiten im dunklen Schema).

## Personen, Ereignisse, Quellen und Medien

Diese Komponenten bilden die Bearbeitungsoberfläche rund um eine Person
(`app/people/[id]/page.tsx`, `app/people/new`, `app/people/[id]/edit`) und um
Quellen (`app/sources/...`). Bis auf `CitationLink` sind alle
Client-Komponenten (`"use client"`). Gemeinsames Muster der Abschnitte auf der
Personenseite:

- Schreibzugriffe laufen über `apiFetch`/`jsonBody` aus
  `components/api-client` gegen die REST-Routen unter `app/api/`; Server
  Actions werden nirgends verwendet.
- Nach Erfolg `router.refresh()` – die Server-Seite lädt die Daten neu, die
  Komponente hält keinen eigenen Datenbestand. Bis die Liste neu geladen ist,
  sind die „ändern“-Knöpfe gesperrt: Sonst begänne ein Formular mit dem alten
  Stand.
- Ändern eines Eintrags läuft über [`useEditForm`](#componentsuseeditformts):
  nur Geändertes senden, bei gleichzeitigen Änderungen nachfragen. Die Zeile
  bringt dafür die Stand-Kennungen mit (`base`, nur für Bearbeiter). Meldungen
  dazu stehen im Formular selbst. Speichern ohne Änderung sendet nichts und
  schließt das Formular ohne Meldung.
- Zustände `busy` (sperrt Knöpfe, verhindert Doppelklick), `error`
  (Gesamtmeldung mit `role="alert"`), `fields` (Feldfehler vom Server,
  Rückgabe `res.fields`), `notice` (Erfolgsmeldung). Meldungen stehen in einem
  `aria-live="polite"`-Bereich.
- Löschen immer mit Rückfrage über `useConfirm()` ([ConfirmDialog](#componentsconfirmdialogtsx)),
  die die Folgen nennt; Rückfragen des Browsers (`window.confirm`) sind nicht
  erlaubt.
- Rechte entscheidet der Server; die Komponenten blenden Bedienelemente nur
  anhand übergebener Flags (`canEdit` u. ä.) aus.
- Telefonbreite: Tippziele per `max-md:min-h-11` bzw. `max-md:py-3`,
  Formulare einspaltig unter `sm`.

### components/useEditForm.ts

**Zweck:** Zustand eines Bearbeitungsformulars mit Schutz vor gleichzeitigen
Änderungen (Hook `useEditForm(regeln, initial, leer)`), gemeinsam für alle
Formulare, die einen bestehenden Eintrag ändern. Regeln je Feld:
`lib/form-state.ts`.

**Verhalten:**
- `save(url, id)` sendet nur, was der Benutzer geändert hat, samt den
  Stand-Kennungen (`base`). Ohne Änderung wird nichts gesendet (Ergebnis
  `changed: false`). `create(url, zusatz)` legt mit allen Feldern an. Nach
  Erfolg bleibt `saving` gesetzt, bis das Formular verschwindet.
- Antwortet der Server mit einem neueren Stand (409 mit `conflicts` und
  `current` oder 400 mit `current`), bleiben eigene Eingaben, unberührte
  Felder zeigen den heutigen Stand und werden genannt; gespeichert wird danach
  gegen den neuen Stand. Eine weitere Änderung dazwischen führt also wieder
  zur Rückfrage.
- `set` in einem strittigen Feld zählt als „Meine Eingabe behalten“;
  `decide` setzt den gewählten Wert ins Feld, die eigene Eingabe bleibt für
  ein Umentscheiden erhalten. „Heutigen Wert übernehmen“ gilt auch für ein
  Feld, das eine andere Auswahl gerade ausblendet: Es wird nicht geleert.
- 404 setzt `gone` (den Eintrag gibt es nicht mehr).

**Benutzt von:** `PersonForm`, `EventSection`, `RelationshipEditor`,
`SourceForm`, `NameVariants`, `CitationSection`; Anzeige in `EditConflict`.

**Tests:** über die Formulare, `e2e/write/person-conflict.spec.ts` und
`e2e/write/entry-conflict.spec.ts`.

### components/EditConflict.tsx

**Zweck:** Meldungen zu `useEditForm`.

- `EditConflict` — Kasten „Inzwischen von jemand anderem geändert“: nennt die
  Felder mit heutigem Wert und eigener Eingabe; der Text darin ist
  `role="alert"` und bekommt bei jeder neuen Meldung den Fokus. Je Feld
  (`conflict-<feld>`) ist „Heutigen Wert übernehmen“ oder „Meine Eingabe
  behalten“ zu wählen, nichts ist vorausgewählt. Kontexthilfe „Wie
  funktioniert das?“ (`gleichzeitigGeaendert`). `fixedText` erklärt ein Feld,
  bei dem nur der heutige Wert bleibt; `show` liefert Anzeigewerte, die der
  Dienst nicht kennt.
- `EditMessages` — Fehler, Konfliktkasten oder, wenn es den Eintrag nicht mehr
  gibt, der Hinweis „Diesen Eintrag gibt es nicht mehr“ mit „Eingaben
  verwerfen“ (`<testId>-gone`, bekommt den Fokus). Die Eingaben bleiben bis
  dahin lesbar; neu angelegt wird nie etwas.

**Server oder Client:** Client.

**Benutzt von:** `PersonForm` (nur der Kasten), alle Formulare für einzelne
Einträge (`EditMessages`).

### components/PersonForm.tsx

**Zweck:** Formular zum Anlegen und Bearbeiten der Stammdaten einer Person
(Name, Geschlecht, Geburt, Tod, weitere Namensangaben, Notizen; beim Anlegen
auch die Familienzuordnung).

**Wo eingesetzt:** `app/people/new/page.tsx` (mit `families`),
`app/people/[id]/edit/page.tsx` (mit `initial`, ohne `families`).

**Props/Daten:** `personId` und `initial` (dann Bearbeiten-Modus) – `initial`
ist der gespeicherte Stand aus `personFormState`: Werte in Formularform
(Datumsfelder als Eingabetext in gespeicherter Genauigkeit, dazu je Datum ein
Flag „als Wortlaut“ und ein gespeicherter Wortlaut neben dem Datum, nur
Anzeige) und je Feld eine Stand-Kennung. `families` – Familien, denen der
Benutzer eine neue Person zuordnen darf. Typen und Regeln: `lib/person-form.ts`.

**Verhalten:**
- Gruppen „Name“ (Vorname Pflicht, Nachname, Geburtsname, Geschlecht),
  „Lebensdaten“ (Geburts-/Sterbedatum über `DateInput` mit Wortlaut-Option,
  Geburts-/Sterbeort mit `PlaceHint` darunter), aufklappbare „Weitere Angaben“ (Rufname,
  Namenszusätze vorn/hinten, Todesursache – automatisch offen, wenn eines
  davon belegt ist oder einen Fehler hat), Notizen.
- Häkchen „verstorben“ (`person-deceased`) unter den Sterbeangaben, mit
  Hinweis darunter: für Verstorbene ohne bekannte Sterbedaten. Steht ein
  Sterbedatum, Sterbeort oder eine Todesursache im Formular, ist es
  angehakt und gesperrt (die Person gilt ohnehin als verstorben); werden
  diese Felder wieder geleert, ist es abwählbar. Gesendet wird `deceased`;
  der Server speichert es nur ohne Sterbeangabe (`updatePerson`).
- **Beim Bearbeiten geht nur Geändertes an die API**, zusammen mit den
  Stand-Kennungen ([`useEditForm`](#componentsuseeditformts)). Ein Datum samt
  Genauigkeit, Zusatz, Ende und Wortlaut ist ein Feld. Ohne Änderung wird
  nichts gesendet, das Formular führt direkt zur Person zurück.
- **Konflikt:** Kasten [`EditConflict`](#componentseditconflicttsx)
  (`person-conflict`). Ist „verstorben“ abgewählt und inzwischen eine Sterbeangabe eingetragen,
  gibt es nichts zu wählen, nur einen Hinweis. Verstößt eine Eingabe gegen ein
  inzwischen ergänztes Datum (400 mit `current`), wird der heutige Stand
  ebenso übernommen.
- Vorabprüfung im Browser mit denselben Regeln wie der Server: Vorname
  gesetzt, Datumstext lesbar (oder bewusst Wortlaut), Datumslogik über
  `personDateIssues` (z. B. Tod vor Geburt). Fehler stehen am Feld
  (`aria-invalid`, `aria-describedby`), dazu eine Gesamtmeldung.
- Leere Textfelder werden als `null` gesendet, damit Bearbeiten wirklich
  leert; Datumsfelder baut `datePayload`.
- Kontexthilfe „Wie funktioniert das?“ im Konfliktkasten öffnet das
  Hilfe-Fenster ([HelpWindow](#componentshelpwindowtsx)) über dem Formular;
  Eingaben und offene Entscheidungen bleiben stehen.
- Nur beim Anlegen: Familien als Umschaltknöpfe (`aria-pressed`), die erste
  ist vorausgewählt; ohne Auswahl Warnung „nur für Administratoren sichtbar“.
- Ortsauswahl (`savePlaceChoices`) erst nach der Person. Klappt sie nicht,
  geht es mit `?ortswahl=birthPlace,deathPlace` (betroffene Felder) weiter;
  die Personenseite zeigt dort die Meldung — kein `alert()`.
- Nach Erfolg Weiterleitung auf `/people/<id>`; `saving` bleibt bis dahin
  gesetzt. „Abbrechen“ führt zur Person bzw. zur Personenliste.
- Telefon: Familienknöpfe mit 44 px Mindesthöhe; Felder einspaltig.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/persons` (mit `familyIds`), `PATCH /api/persons/<id>`.

**Tests:** `tests/person-form.test.ts`, `tests/person-form.db.test.ts`,
`e2e/write/person-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/deceased.spec.ts` (Häkchen „verstorben“), `e2e/write/person-lifecycle.spec.ts` („anlegen: Prüfungen stehen auf
Deutsch am Feld“, „bearbeiten“), `e2e/write/dates.spec.ts` (Datumshinweise,
Rundreise durch das Bearbeitungsformular), `e2e/write/genealogy.spec.ts`
(Rufname, Zusätze, Todesursache über `person-more`),
`e2e/read/mobile.spec.ts` und `e2e/read/quality.spec.ts` (Seite
`/people/new`), `e2e/read/permissions.spec.ts` (Betrachter ohne Zugriff).
Unit: `tests/validation.test.ts` (`personDateIssues`), `tests/dates.test.ts`
(`parseFuzzyDate`).

### components/DateInput.tsx

**Zweck:** Textfeld für (auch ungenaue) Daten statt des nativen Datumsfelds –
Jahr, Monat, Tag, „um/vor/nach/geschätzt“, Bereiche („zwischen … und …“,
„von … bis …“, „ab“, „bis“), optional ein frei formulierter Wortlaut.

**Wo eingesetzt:** keine Seite direkt; in `PersonForm`, `EventSection`
(Ereignisformular), `RelationshipEditor` (Hinzufügen und Ändern) und
`SourceForm`. Reicht außerdem `dateInputError`, `dateFieldFrom` und
`datePayload` aus `lib/date-fields` weiter.

**Props/Daten:** Beschriftung, Wert und Änderungs-Callback; optional `id`
(sonst `useId`), `error` (Server- oder Formularmeldung), `className`,
`compact` (ohne Beispieltext bei leerem Feld, kürzerer Platzhalter),
`allowPhrase`/`asPhrase`/`onAsPhraseChange` (Wortlaut-Häkchen) und `phrase`
(gespeicherter Wortlaut neben einem Datum).

**Verhalten:**
- Parst bei jeder Eingabe mit `parseFuzzyDate` und zeigt darunter „Verstanden
  als: …“, bei leerem Feld Beispiele (`DATE_INPUT_EXAMPLES`), sonst den
  Fehler. Fremder `error` hat Vorrang vor dem eigenen.
- Unlesbarer Text: mit `allowPhrase` erscheint das Häkchen „Als Wortlaut
  speichern“; erst angehakt verschwindet der Fehler und der Hinweis erklärt,
  dass der Text ohne Einordnung in Zeitleiste und Prüfungen gespeichert wird.
- Ein Wortlaut neben einem gültigen Datum wird nur als Hinweis angezeigt
  („bleibt erhalten, solange das Datum gleich bleibt“).
- Barrierefreiheit: Hinweis/Fehler per `aria-describedby` verknüpft und
  `aria-live="polite"`; `aria-invalid` bei Fehler; Rechtschreibprüfung und
  Autovervollständigen aus.

**Server oder Client:** Client.

**Ruft auf:** nichts (reine Eingabe).

**Tests:** `e2e/write/dates.spec.ts` („Hinweis beim Tippen und Ablehnung von
Unsinn“, „um 1850“/„vor 1900“, Rundreise), `e2e/write/genealogy.spec.ts`
(„Unlesbarer Wortlaut bleibt erhalten und bearbeitbar“, Testids
`date-as-phrase`, `date-phrase`, `date-hint`), `e2e/read/quality.spec.ts`
(axe mit sichtbarem Wortlaut-Häkchen), `e2e/write/sources.spec.ts` (Datum der
Quelle). Unit: `tests/dates.test.ts` (Parser/Formatierung); die Helfer aus
`lib/date-fields` (`dateInputError`, `datePayload`, `dateFieldFrom`) haben
keinen eigenen Unit-Test.

### components/EventSection.tsx

**Zweck:** Abschnitt „Lebensereignisse“ der Personenseite: Ereignisse der
Person und ihrer Partnerschaften (Taufe, Beruf, Wohnort, Beerdigung, eigene
Ereignisse …) anzeigen, anlegen, ändern, löschen; abweichende zweite Angaben
zu Geburt/Tod/Heirat/Scheidung als eigene Gruppe.

**Wo eingesetzt:** `app/people/[id]/page.tsx`.

**Props/Daten:** `personId`; `events` (fertig aufbereitete Zeilen: Art,
Bezeichnung, Titel, Datum in allen Teilen plus fertigem Anzeigetext, Ort,
Anschrift, Wert, Ursache, Alter, Institution, Notizen, Kennzeichen
„abweichend“, eigenes Bearbeitungsrecht, Träger „person“ oder
Beziehungs-ID mit Beschriftung, Belege, eigene Bilder und geerbte
Belegbilder); `owners` (wählbare Träger für neue Ereignisse: Person oder
Partnerschaften); `canEdit`; `mediaCandidates` (Bilder der Seite zum
Verknüpfen). Exportiert `EventRow`, `EventOwnerOption`.

**Verhalten:**
- Eine Karte wie die übrigen Abschnitte der Personenseite (Überschrift und
  Untertitel in der Karte, „Ereignis hinzufügen“ oben rechts); Datumsspalte
  der Zeilen 8,5rem, damit die Karte ab 34rem Spaltenbreite nicht gequetscht
  wird.
- Liste in der vom Server gelieferten Reihenfolge; Ereignisse mit Art aus
  `ALTERNATIVE_ONLY_TYPES` und Kennzeichen „abweichend“ stehen getrennt unter
  „Abweichende Angaben zu Hauptdaten“. Ohne Ereignisse und ohne Recht wird
  nichts gerendert.
- Jede Zeile hat den Anker `ereignis-<id>`; beim Laden mit diesem Hash wird
  sie in die Mitte gescrollt. Zeile zeigt Datum (oder „ohne Datum“), Titel,
  Präzisierung, Wert, Badge „abweichende Angabe zur …“, Träger, Details,
  Notizen, Belege mit Link zur Quelle und eine `AttachedMedia`-Leiste.
- Bearbeiter sehen je Zeile „Beleg (n)“/„Beleg hinzufügen“ (Sprung
  `#beleg-event:<id>`, den `CitationSection` auswertet), „ändern“ (Formular
  inline unter der Zeile) und „entfernen“ (Rückfrage nennt mitgelöschte
  Belege; Quellen bleiben).
- Formular (`EventForm`, intern): „Gehört zu“ nur beim Anlegen und bei
  mehreren Trägern (Wechsel setzt die Art auf die erste passende zurück);
  Art gruppiert in häufige, „Eigenes Ereignis …“, „Weitere“ und „Abweichende
  Angabe“ (`eventTypeGroups`); Bezeichnung Pflicht bei eigenem Ereignis
  (ein GEDCOM-Kürzel erscheint übersetzt; unverändert gespeichert bleibt der
  Text der Datei);
  Datum mit Wortlaut-Option; Ort; Wertfeld mit artabhängiger Beschriftung
  (`valueCaption`); Häkchen „Abweichende Angabe“ (bei Nur-abweichend-Arten
  fest gesetzt und gesperrt); aufklappbare weitere Felder (Ursache, Alter,
  Institution, Anschrift, Notizen – offen, wenn belegt oder fehlerhaft).
  Lokale Prüfung von Datum und Bezeichnung vor dem Senden. Konflikt beim
  Ändern: Kasten `event-conflict`.
- Ist beim Ändern der Träger nicht in `owners` (z. B. Eltern-Kind-Beziehung),
  wird er per Fallback ergänzt.
- Aktionsknöpfe tragen sprechende `aria-label` („<Titel> ändern/entfernen“);
  Überschrift per `aria-labelledby`. Telefon: Zusammenfassung der weiteren
  Felder mit größerem Tippziel.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/persons/<id>/events` bzw.
`POST /api/relationships/<id>/events`, `PATCH /api/events/<id>`,
`DELETE /api/events/<id>`; Bilder über `AttachedMedia`.

**Tests:** `e2e/write/entry-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/genealogy.spec.ts` (Ereignisse anlegen inkl. Bereich und
Verlobung an der Ehe, ändern und löschen, abweichende Geburtsangabe, Wortlaut,
Beleg an einem Ereignis, Betrachter ohne Bedienelemente),
`e2e/read/quality.spec.ts` (axe mit offenem Ereignisformular, auch auf dem
Telefon), `e2e/write/import.spec.ts` (importierte Ereignisse),
`e2e/write/attached-media.spec.ts` (Bild am Ereignis),
`e2e/read/export.spec.ts`.

### components/CitationSection.tsx

**Zweck:** Abschnitt „Quellen“ der Personenseite: Belege nach belegter Angabe
gruppiert anzeigen, ändern, entfernen und neue hinzufügen – für die Person,
ihre Beziehungen und ihre Lebensereignisse; bei Bedarf gleich eine neue
Quelle anlegen.

**Wo eingesetzt:** `app/people/[id]/page.tsx`.

**Props/Daten:** `personId`; `citations` (Beleg mit Angabe, Fundstelle,
geprüfter Internetadresse, Verlässlichkeit, Quelle mit Titel und Art, Bezug
auf Beziehung oder Ereignis samt Beschriftung, Bearbeitungsrecht, eigenen
Bildern und Bildern der Quelle); `targets` (wählbare Ziele: „person“,
Beziehungs-IDs, `event:<id>`, jeweils mit erlaubten Angaben); `hasSources`
(gibt es schon sichtbare Quellen? Sonst beginnt das Formular mit „Neue
Quelle“); `canEdit`; `canCreateSource`;
`mediaCandidates`. Exportiert `CitationRow`, `CitationTargetOption`.

**Verhalten:**
- Eine Karte wie die übrigen Abschnitte (Überschrift in der Karte, „Beleg
  hinzufügen“ oben rechts), Gruppen durch Linien getrennt.
- Gruppen in der Reihenfolge von `CITATION_FACTS`; Zeile mit Link zur Quelle,
  Art-Badge, Bezug, Fundstelle, `CitationLink`, Verlässlichkeits-Badge. Bei
  abgeleiteten Quellarten (`DERIVED_SOURCE_KINDS`, z. B. Online-Stammbaum)
  statt Verlässlichkeit der Hinweis „keine unabhängige Quelle“.
- Je Beleg eine `AttachedMedia`-Leiste; Bilder der Quelle erscheinen dort als
  geerbte Bilder mit Vermerk „Bild der Quelle“. **Ausnahme Ereignis-Belege**
  (Entscheidung des Eigentümers, 22.11.: „nur am Eintrag + Sammlung“): Belegt
  der Beleg ein Ereignis, stehen seine eigenen und geerbten Bilder nur in der
  Ereigniszeile (`EventSection`); hier steht dann nur ein Hinweis wie „1 Bild
  beim Ereignis“, „Bild hinzufügen“ bleibt möglich. Kein Bild steht zugleich
  in Ereigniszeile und Quellen-Abschnitt; der Abschnitt „Belegbilder“ zeigt
  jedes Bild genau einmal.
- Inline-Editor (`CitationEditor`, intern): Angabe (bei Ereignis-Belegen nur
  „Ereignis“), Fundstelle, Verlässlichkeit. Konflikt: Kasten
  `citation-conflict`.
- Hinzufügen: Auswahl „Was wird belegt?“ (Optgroups je Ziel, Ereignisse unter
  „Lebensereignisse“), Quelle (`SourcePicker`; oder „+ Neue Quelle anlegen…“,
  nur mit `canCreateSource`: dann Titel — vorbelegt mit dem Suchtext — und
  Art, zurück mit „vorhandene wählen“), Fundstelle, Verlässlichkeit. Bei
  neuer Quelle wird zuerst die Quelle angelegt, dann der Beleg; scheitert der
  Beleg, bleibt die neue Quelle ausgewählt und die Meldung sagt das.
- Hash `#beleg-<Ziel>` (aus `RelationshipEditor` bzw. `EventSection`) öffnet
  das Formular mit diesem Ziel vorbelegt und scrollt sanft zum Abschnitt; der
  Abschnitt hört auch auf `hashchange`. Abschnitt hat Anker `quellen`.
- Barrierefreiheit: Formulare mit `aria-label`, „ändern“ mit
  `aria-expanded`, „entfernen“ mit sprechendem `aria-label`.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/sources` (neue Quelle), `POST /api/citations`,
`PATCH /api/citations/<id>`, `DELETE /api/citations/<id>`; Bilder über
`AttachedMedia`.

**Tests:** `e2e/write/entry-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/sources.spec.ts` („für eine Geburt und eine Heirat
zitieren“, „Beleg ändern“, „Beleg entfernen“, „neue Quelle direkt beim
Zitieren anlegen“), `e2e/write/genealogy.spec.ts` („Beleg an einem
Ereignis“), `e2e/write/import-sources.spec.ts` (Link und Hinweis statt
Verlässlichkeit), `e2e/write/attached-media.spec.ts` (Belegbilder),
`e2e/read/permissions.spec.ts`. Unit (Dienste dahinter):
`tests/sources.db.test.ts`.

### components/CitationLink.tsx

**Zweck:** Link „Eintrag öffnen · <Host>“ zum Eintrag eines Belegs bei einem
Online-Anbieter.

**Wo eingesetzt:** `CitationSection` (Personenseite) und
`app/sources/[id]/page.tsx` (Belegliste der Quelle).

**Props/Daten:** `url` (kann fehlen), optional `className`.

**Verhalten:** Die Adresse gilt als nicht vertrauenswürdig (oft aus Importen):
`safeHttpUrl` lässt nur http/https durch, sonst rendert die Komponente nichts.
Öffnet in neuem Fenster mit `noopener noreferrer`, volle Adresse im `title`,
Host über `urlHost`. Wird nie serverseitig abgerufen.

**Server oder Client:** keine `"use client"`-Direktive – Server-Komponente,
funktioniert aber auch eingebettet in Client-Komponenten.

**Ruft auf:** nichts.

**Tests:** `e2e/write/import-sources.spec.ts` (Testid `citation-link`, auf
Quellen- und Personenseite). `safeHttpUrl`/`urlHost` sind in
`tests/source-classify.test.ts` nicht direkt getestet.

### components/NameVariants.tsx

**Zweck:** Abschnitt „Weitere Namen“ (Ehename, Schreibvariante, „auch bekannt
als“ …) anzeigen und bearbeiten.

**Wo eingesetzt:** `app/people/[id]/page.tsx`.

**Props/Daten:** `personId`, `names` (Art mit Beschriftung, Vorname,
Nachname, Zusätze, Rufname, freie Bezeichnung, Notiz, fertiger
Anzeigename), `canEdit`. Exportiert `NameRow`.

**Verhalten:**
- Karte wie die übrigen Abschnitte (Überschrift, Untertitel, Aktion „Namen
  hinzufügen“ oben rechts). Ohne Namen und ohne Recht nichts; ohne Namen mit
  Recht der Hinweis „Keine weiteren Namen erfasst.“
- Liste mit Anzeigename, Art-Badge, Notiz; Bearbeiter: „ändern“ (inline,
  `aria-expanded`) und „entfernen“ (Rückfrage), beide mit sprechendem
  `aria-label`.
- Formular (`NameForm`, intern): Art (`PERSON_NAME_TYPES`, Vorgabe
  Ehename), bei „Sonstiges“ zusätzlich Bezeichnung; Vorname, Nachname,
  Zusätze, Rufname, Notiz. Lokale Prüfung: mindestens Vorname, Nachname oder
  Rufname. Leere Felder gehen als `null`. Konflikt beim Ändern: Kasten
  `name-conflict`.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/persons/<id>/names`, `PATCH /api/names/<id>`,
`DELETE /api/names/<id>`.

**Tests:** `e2e/write/entry-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/genealogy.spec.ts` („Weitere Namen, Rufname, Zusätze
und Todesursache“), `e2e/read/quality.spec.ts` (axe mit offenem
Namensformular), `e2e/write/import.spec.ts` (importierter Name sichtbar),
`e2e/read/export.spec.ts`.

### components/PersonFamilies.tsx

**Zweck:** Familienzuordnung einer Person im Verwaltungsbereich der
Personenseite – sie entscheidet, wer die Person sieht.

**Wo eingesetzt:** `app/people/[id]/page.tsx` (Abschnitt „Verwaltung“, nur
für Bearbeiter).

**Props/Daten:** `personId`, `assigned` (zugeordnete Familien), `available`
(alle Familien), `editableFamilyIds` (Familien mit Bearbeitungsrecht; für
Admins alle), `canEdit`, `isAdmin`.

**Verhalten:**
- Je Familie ein Umschaltknopf (`aria-pressed`, ✓/+), gesperrt ohne Recht
  in dieser Familie (mit erklärendem `title`).
- Schutz gegen Selbstaussperren: Nicht-Admins können die letzte zugeordnete
  Familie mit eigenem Bearbeitungsrecht nicht abwählen; der Knopf ist
  gesperrt und per `aria-describedby` mit einer Erklärung verknüpft (Testid
  `person-families-last`). Der Dienst (`setPersonFamilies`) lehnt das
  ebenfalls ab.
- Admins dürfen die letzte Familie entfernen, aber erst nach Rückfrage
  („nur noch für Administratoren sichtbar“).
- Ohne Zuordnung Warnhinweis; ohne Familien „Noch keine Familien angelegt“.
- Sendet immer die vollständige neue Liste. Telefon: Knöpfe mit 44 px
  Mindesthöhe. Der laufende Knopf pulsiert.

**Server oder Client:** Client.

**Ruft auf:** `PUT /api/persons/<id>/families`.

**Tests:** `e2e/read/person-families.spec.ts` (gesperrte letzte Familie,
Beschreibung per `aria-describedby`), `e2e/write/person-lifecycle.spec.ts`
(„Familienzuordnung: Bearbeiter nur in eigenen Familien, Admin frei“),
`e2e/write/import.spec.ts` (Warnung „keiner Familie zugeordnet“).

### components/RelationshipEditor.tsx

**Zweck:** Beziehungen einer Person (Elternteil, Kind, Partner) im
Verwaltungsbereich auflisten, ändern, entfernen und neue hinzufügen. Die
Ansicht der Verwandten als Karten steht davon getrennt auf der Seite.

**Wo eingesetzt:** `app/people/[id]/page.tsx` (Abschnitt „Verwaltung“).

**Props/Daten:** `personId`; `relations` (Rolle der anderen Seite, Untertyp,
Start-/Enddatum mit Genauigkeit, Zusatz, Bereichsende und Wortlaut, Orte,
andere Person mit Name, Flag „nicht freigegeben“, Zahl der Belege);
`canEdit`;
`newPersonFamilies` (die für den Benutzer bearbeitbaren Familien der
Ausgangsperson — dorthin kommt eine im Wähler neu angelegte Person).
Exportiert `RelationRow`.

**Verhalten:**
- Zeile: Rolle, Name (Link; bei nicht freigegebener Person kursiv ohne Link),
  Kurzbeschreibung aus Untertyp, Zeitraum und Orten. Bearbeiter: „Belege (n)“
  springt zu `#beleg-<id>` im Abschnitt Quellen, „ändern“ (`aria-expanded`),
  „entfernen“ (Rückfrage; nennt eine nicht freigegebene Person neutral).
- Welche Datums-/Ortsfelder erscheinen, hängt vom Untertyp ab
  (`relationDetailLabels`): Ehe – Hochzeitsdatum/-ort; unverheiratet bzw. Ehestand
  unbekannt – „Zusammen seit“/Ort; geschieden – zusätzlich
  Scheidungsdatum/-ort; Adoption und Pflege – nur Datum; leiblich und
  Stief – keine.
- Ändern (`RelationDateEditor`, intern): Untertyp innerhalb der Gruppe
  (Partner bzw. Eltern), Daten mit Wortlaut-Option und angezeigtem
  gespeicherten Wortlaut. Felder, die durch einen Wechsel des Untertyps
  verschwinden, werden beim Speichern geleert; ein gespeicherter Wert, den das
  Formular nie gezeigt hat, bleibt. Konflikt: Kasten `relation-conflict`.
  Speichern gesperrt, solange ein Datum ungültig ist.
- Hinzufügen: Art (Kind/Elternteil/Partner – Wechsel setzt Untertyp und
  Formular zurück), Person per `PersonPicker` (inkl. Neuanlage; neue Personen
  kommen in die Familien der Ausgangsperson — der Anlege-Eintrag nennt sie,
  bei einer familienlosen Ausgangsperson steht dort „ohne Familie – danach nur
  für Administratoren sichtbar“), Untertyp, Daten und Orte. Vorher bekamen Administratoren hier
  Personen ganz ohne Familie, die danach nur Administratoren sahen. Die
  Richtung wird aufgelöst: `PARENT_OF` zeigt immer vom Elternteil zum Kind.
  Erfolgsmeldung nennt die Person.
- Telefon: Formularfelder unter `sm` volle Breite.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/relationships`, `PATCH /api/relationships/<id>`,
`DELETE /api/relationships/<id>`; indirekt `POST /api/persons` über den
`PersonPicker`.

**Tests:** `e2e/write/entry-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/person-lifecycle.spec.ts` („Beziehungen: Eltern, Grenze
für leibliche Eltern, Adoption, Partner, Kind“, „Beziehung ändern und
entfernen“), `e2e/write/genealogy.spec.ts` („Beziehung: Orte, Ehestand
unbekannt und Datumsbereich“), `e2e/write/sources.spec.ts`
(`relation-citations-link`), `e2e/read/quality.spec.ts` (axe mit offenem
Änderungsformular), `e2e/read/permissions.spec.ts`.

### components/PersonChanges.tsx

**Zweck:** Abschnitt „Änderungen“ der Personenseite: wer hat wann was
geändert, neueste zuerst.

**Wo eingesetzt:** `app/people/[id]/page.tsx`, nur wenn der Benutzer die
Person bearbeiten darf.

**Props/Daten:** nur `personId`.

**Verhalten:** Zugeklappt; lädt erst beim ersten Aufklappen 20 Einträge,
danach „Ältere Änderungen laden“ per Cursor (hängt an). Darstellung über
`ChangeEntryList`. Knopf mit `aria-expanded`/`aria-controls`, Panel mit
`hidden`; Ladezustand und Anzahl werden über eine unsichtbare
`aria-live`-Zeile angesagt. Leere Liste: „Noch keine Änderungen erfasst“.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons/<id>/changes?limit=20&cursor=…`.

**Tests:** `e2e/write/changelog.spec.ts` („Personenseite: Änderungen mit
vorher → nachher …“, Betrachter: „kein Abschnitt ‚Änderungen‘, API
verweigert“). Unit (Dienst): `tests/changelog.test.ts`,
`tests/changelog.db.test.ts`.

### components/PersonRoots.tsx

**Zweck:** Abschnitt „Wurzeln“ der Personenseite: aus welchen Ländern bzw.
Regionen die Vorfahren stammen — Ring (`DonutChart`) und Legende
(`DonutLegend`) mit Bezeichnung und ganzen Prozent. Nicht zu verwechseln
mit „Herkunft“ (`PersonOrigin`, Import-Herkunft).

**Wo eingesetzt:** `app/people/[id]/page.tsx`, nach „Familie“ — für jeden,
der die Person sehen darf, aber nur, wenn sie mindestens einen leiblichen
Elternteil hat (sonst entfällt der Abschnitt ganz, wie „Notizen“ ohne
Notiz).

**Props/Daten:** `personId`, `initial` (`PersonRootsDto` mit Standard
4. Generation, nach Land — von der Seite gleich mitgeliefert, daher kein
Ladeflackern und kein Hydration-Unterschied).

**Verhalten:** Auswahl „Bis Generation“ (2–8, mit Namen und Platzzahl, z.B.
„4 – Ururgroßeltern (16)“) und Umschalter „nach Land“/„nach Region“
(`aria-pressed`) laden über die API nach; nur die letzte Anfrage zählt
(schnelles Umschalten). Während des Ladens gedimmt mit `aria-busy` und
unsichtbarer `aria-live`-Ansage; Fehler als `alert-error`. In der Mitte des
Rings die Generation. Stücke unter einem halben Prozent heißen „unter 1 %“;
„Sonstige“ nennt darunter die zusammengefassten Gebiete (höchstens vier,
dann „und n weitere“). Darunter der Satz, was gezählt wurde („Gerechnet
aus den Geburtsorten der Vorfahren (fehlt er, aus dem Ort der Taufe) bis
zur 4. Generation (Ururgroßeltern); 4 von 16 Linien reichen bis dorthin“).
Kontexthilfe „?“ (`HelpLink` `wurzeln`). Bei 390 px Ring über der Legende.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons/<id>/roots?generations=…&level=…`.

**Tests:** `e2e/read/roots.spec.ts` (Desktop und 390 px, axe). Dienst und
Rechnung: `tests/roots.db.test.ts`, `tests/roots.test.ts`.

### components/PersonBiography.tsx

**Zweck:** Abschnitt „Lebenslauf“ der Personenseite: der aus den erfassten
Daten gebaute Text in ganzen Sätzen (`lib/biography.ts`).

**Wo eingesetzt:** `app/people/[id]/page.tsx`, direkt nach dem Kopf (vor
Bezugsperson, Notizen und den Detailabschnitten) — für jeden, der die
Person sehen darf; ohne Satz über den Namen hinaus entfällt er.

**Props/Daten:** `biography` (`Biography`: Absätze aus Textstücken, Namen
anderer Personen mit `personId`; reiner Text) — fertig vom Server, nur
Sichtbares. `history` (`LifetimeHistory` aus `getLifetimeHistory` oder
`null`) und `initialHistory` (Schalter aus dem Cookie, Standard an).

**Verhalten:** Absätze in Serifenschrift, Namen als Links auf die
Personenseiten. Knopf „Text kopieren“ legt den reinen Text (ohne Links,
Absätze durch Leerzeilen getrennt) in die Zwischenablage und meldet „Text
kopiert.“ (`role="status"`); ohne Zwischenablage-Recht wird der Text
markiert und ein Hinweis auf Strg+C gezeigt. Darunter dezent „Automatisch
aus den erfassten Daten erstellt.“ mit Kontexthilfe „Wie entsteht der
Text?“ (`HelpLink` `lebenslauf`). Hell/dunkel über die üblichen Klassen;
bei 390 px bricht der Knopf unter die Überschrift.

*Zeitgeschichte:* Zwischen Text und Hinweis, abgesetzt (Randlinie,
`aside` „Zeitgeschichte“, außerhalb von `#biography-text`, also nie Teil
des Texts oder von „Text kopieren“), die Zeile „In diese Lebenszeit
fielen: …“ — die wichtigsten Ereignisse (höchstens vier) mit Jahren, Art,
Region und Beschreibung als Tooltip; der Rest in „… weitere Ereignisse“
(`details`); darunter „Allgemeine Zeitgeschichte <von>–<bis bzw. heute>,
keine Angabe über die Person“ — mit regionalem Bezug ergänzt um „— Ereignisse
aus der Gegend der erfassten Orte zuerst.“ — und Kontexthilfe
`zeitgeschichteLebenslauf`. Regionaler Bezug (`lib/history/lifetime.ts`):
Ereignisse, die die Region der Person treffen, tragen in der Klammer dezent
die Region („1989 · Sachsen“, `biography-history-near`); Ereignisse anderer Gegenden
stehen nur aufgeklappt unter „Andere Gegenden: …“
(`biography-history-other`); passt nichts, heißt die Zeile „In diese
Lebenszeit fielen keine Ereignisse aus der Gegend der erfassten Orte.“ Kein Satz behauptet, die Person sei betroffen
gewesen. Unbestätigte Einträge der KI tragen hinter den Jahren den Vermerk
„von KI, ungeprüft“ (`HistoryAiNote`). Das Kästchen „Zeitgeschichte“ (`HistoryToggle`) steht in der
Hinweiszeile, nur wenn es eine solche Zeile gibt.

**Server oder Client:** Client (wegen „Text kopieren“).

**Ruft auf:** —

**Tests:** `e2e/read/biography.spec.ts` (Abschnitt, Links, Kopieren,
eingeschränkter Benutzer, 390 px, axe), `e2e/read/history.spec.ts`
(Zeitgeschichte: Inhalt, nicht im Text und nicht kopiert, Schalter, 390 px,
dunkel). Text und Rechte: `tests/biography.test.ts`,
`tests/biography.db.test.ts`; Lebenszeit: `tests/history.test.ts`;
regionaler Bezug: `tests/history-areas.test.ts`,
`tests/history-areas.db.test.ts`, `e2e/read/history.spec.ts` (zwei
Personen aus verschiedenen Gegenden), `e2e/write/history.spec.ts` (Block „Geltungsbereich“).

### components/DonutChart.tsx

**Zweck:** Allgemeines Ringdiagramm als eigenes Inline-SVG — keine
Diagramm-Bibliothek, kein Skript, verträglich mit der
Content-Security-Policy (`lib/csp.ts`; Farben über `fill`-Attribute bzw.
`style`, die `style-src 'unsafe-inline'` erlaubt). Für „Wurzeln“ gebaut,
auch für die Seite „Statistik“ benutzt.

**Wo eingesetzt:** `components/PersonRoots.tsx`, `app/statistics/page.tsx`
(Geburtsorte, Geschlecht).

**Props/Daten:** `DonutChart`: `slices` (je `key`, `label`, `value`,
`color` als CSS-Farbe, optional `valueText`), `label` (Titel für
Screenreader), `size`, `thickness` (Ringbreite als Anteil des Radius),
`center` (Text in der Mitte), `testId`. `DonutLegend`: `items` (Farbe,
Bezeichnung, optionale Zusatzzeile, Wert als Text), `caption`,
`valueHeader`. Außerdem `ringSegmentPath` (Pfad eines Ringstücks).

**Verhalten:** Anteile aus den Werten (Summe beliebig); Stück 0 entfällt,
ein einziges Stück wird ein voller Ring, ohne Werte ein grauer Ring.
Stücke beginnen oben und laufen im Uhrzeigersinn, getrennt durch eine
dünne Linie in Flächenfarbe. Das SVG hat `role="img"` und ein
`aria-label` mit allen Stücken und Werten, jedes Stück einen Tooltip;
die Legende ist eine Tabelle (unsichtbare Überschrift und Spaltenköpfe),
damit nichts nur über Farbe erkennbar ist. Keine Hooks — in Server- und
Client-Komponenten nutzbar.

**Server oder Client:** beides.

**Tests:** über `e2e/read/roots.spec.ts` und `e2e/read/statistics.spec.ts`.

### components/StatisticsCharts.tsx

**Zweck:** Bausteine der Seite „Statistik“ (`app/statistics/page.tsx`):
Karte mit Überschrift und Grundlage, waagerechte Balken,
Durchschnittstabelle, Kennzahl, Hinweis für leere Auswertungen. Reines
HTML/CSS ohne Diagramm-Bibliothek und ohne Skript; die Balkenbreite steht
im `style`-Attribut (CSP: `style-src 'unsafe-inline'`).

**Wo eingesetzt:** `app/statistics/page.tsx`; `StatsCard`, `EmptyHint` und
`formatCount` auch auf `app/records/page.tsx` bzw. in `RecordCards`;
`StatsCard`, `KeyFigure`, `EmptyHint` und `formatCount` auf
`app/progress/page.tsx` (Forschungs-Fortschritt; dessen gestapelte Balken
„gefunden | nicht freigegeben“ sind seitenintern);
`PresumedDeceasedNote` und `formatCount` auf `app/research/page.tsx`.

**Props/Daten:** `StatsCard` (`id`, `title`, `basis` = Grundlage als Text,
`testId`, optional `actions` rechts neben der Überschrift), `BarList`
(`bars` aus `lib/statistics.ts`, `caption`, Spaltenköpfe, `wideLabels` für
Namen), `AverageTable` (`rows` mit Bezeichnung, Durchschnitt oder `null`,
Anzahl; `unit`), `KeyFigure`, `EmptyHint`, `PresumedDeceasedNote` (`count`,
`testId`; Hinweis „Als verstorben zählen auch … ohne Sterbeangabe“,
gleicher Wortlaut auf Statistik und Recherche, bei 0 nichts); Hilfen `formatCount`
(Tausenderpunkt), `formatAverage` (eine Nachkommastelle), `basisText`
(„aus 812 von 1.240 Personen mit …“).

**Verhalten:** Balken und Tabellen sind echte Tabellen mit unsichtbarer
Überschrift; jede Zahl steht als Text in der letzten Spalte, der Balken ist
`aria-hidden`. Der längste Balken füllt die Breite, Nullzeilen bleiben
sichtbar. Feste Spaltenaufteilung (`table-fixed`), lange Namen werden
gekürzt (voller Name im Tooltip) — bei 390 px nichts über dem Rand. Ein
Durchschnitt `null` erscheint als „zu wenige“. Helles und dunkles Schema
über Tailwind-Klassen.

**Server oder Client:** beides (keine Hooks); eingesetzt als
Server-Komponente.

**Tests:** `e2e/read/statistics.spec.ts` (Desktop, 390 px hell/dunkel, axe).

### components/RecordCards.tsx

**Zweck:** Bausteine der Seite „Rekorde“ (`app/records/page.tsx`):
`RecordPlaces` (Bestwert groß mit den Einträgen darunter, dann die Plätze
2–5 als nummerierte Liste) und `NamesByCentury` (Tabelle häufigster Vorname
je Jahrhundert, Spalten Mädchen/Jungen). Reines HTML/CSS ohne Hooks und
ohne Skript (CSP); die Karte selbst ist `StatsCard`.

**Wo eingesetzt:** `app/records/page.tsx`.

**Props/Daten:** `RecordPlaces` — `places` (`RecordPlace[]` aus
`lib/records.ts`), `empty` (Text ohne Treffer, erscheint als `EmptyHint`);
`NamesByCentury` — `rows` (`NameRow[]`).

**Verhalten:** Jeder Eintrag ist ein Satz aus Teilen (Vorwort wie „bei der
Geburt von“, „von … bis …“, „Kinder von“) mit Personen als Links zur
Personenseite (`records-person`), Lebensjahre klein dahinter (die Klammer
bricht nicht in sich um, `.keep-together`); mehrere Personen mit „und“. Zusätze: Einzelwerte (`detail`, etwa beide Heiratsalter)
und Plakette (`note`, „besteht noch“). Gleichstand: alle Einträge eines
Platzes untereinander, darüber hinaus „und N weitere Einträge mit demselben
Wert“. Unter md vergrößert ein Innenabstand die Tippfläche der Namen auf
44 px, ohne die Zeilenhöhe zu ändern (wie `TodayList`); lange Namen brechen
um (`overflow-wrap:anywhere`). Die Personen-Links laden nicht vorab
(`prefetch={false}`): Bei Dutzenden Links belegt das Vorabladen die
Verbindungen des Browsers, und die angeklickte Seite wartet dahinter. Vornamenzelle ohne genug Träger: „zu wenige“.
Helles und dunkles Schema über Tailwind-Klassen.

**Server oder Client:** beides (keine Hooks); eingesetzt als
Server-Komponente.

**Tests:** `e2e/read/records.spec.ts` (Links, Desktop, 390 px hell/dunkel,
Tippflächen, axe).

### components/TodayList.tsx

**Zweck:** Bausteine der Startseite „Heute in der Familie“ (`app/page.tsx`):
Jahrestage als Sätze in Anwendersprache, die Personen darin als Links auf
ihre Personenseite.

**Wo eingesetzt:** `app/page.tsx` (Karten „Geburtstage“, „Geburtstage deiner Favoriten“, „Jahrestage“, „Demnächst“).

**Props/Daten:** `AnniversaryList` (`items` = `Anniversary`-Einträge aus
`lib/today.ts`, `isRealToday` für „heute“/„morgen“, `testId`, `label` als
Listenname für Screenreader, `markToday` für die Karte „Geburtstage“:
Einträge am gewählten Tag selbst farbig hinterlegt und mit dem Abzeichen
„heute“ bzw. „an diesem Tag“ (`today-mark`); jeder Eintrag trägt
`data-days-away`), `AnniversarySentence` (ein Satz, auch für den
Hinweis „Der nächste: …“ auf einem leeren Tag).

**Verhalten:** Je Eintrag ein genealogisches Zeichen (* Geburt, ⚭ Hochzeit
bzw. Partnerschaft, † Tod, ~ Ereignis; `aria-hidden`, Art als Tooltip), der
Satz aus `anniversarySentence` und bei runden Einträgen ein Hinweis aus
`roundLabel` („Goldene Hochzeit“, „runder Geburtstag“, „100. Jahrestag“);
runde Einträge haben ein messingfarbenes Zeichen. Höchstens
`SECTION_LIMIT` (10) Einträge sichtbar, der Rest in einem `<details>` mit
„Weitere … anzeigen“ / „Weniger anzeigen“ — ohne eigenes Skript (CSP).
Namenslinks sind Inline-Links; unter `md` vergrößert ein senkrechter
Innenabstand die Tippfläche auf 44 px, ohne die Zeilenhöhe zu ändern. Sie
laden nicht vorab (`prefetch={false}`, Grund wie bei `RecordCards`); der
„Einstieg“ und die Tage daneben laden weiter vor.
Lange Namen brechen um (`overflow-wrap: anywhere`), bei 390 px nichts über
dem Rand. Helles und dunkles Schema über Tailwind-Klassen.

**Server oder Client:** Server-Komponente (keine Hooks).

**Tests:** `e2e/read/today.spec.ts` (Desktop, Rechte, 390 px hell/dunkel, axe).

### components/PersonOrigin.tsx

**Zweck:** Block „Herkunft“ auf der Personenseite: aus welchen Importen die
Person stammt und ob sie aus mehreren Einträgen zusammengeführt wurde.

**Wo eingesetzt:** `app/people/[id]/page.tsx`, vor „Änderungen“ — nur wenn
`getPersonOrigin` Daten liefert (also nur für Benutzer, die die Person
bearbeiten dürfen). Dieselben Daten liefern die Chips an Ereignissen,
weiteren Namen, Beziehungen und Belegen der Seite.

**Verhalten:** Je Import Chip, Name, „importiert am …“, ggf. „zuletzt
aktualisiert am …“, Zahl der Einträge dieses Imports und „durch
Zusammenführen dazugekommen“. Ohne Import: „Von Hand erfasst — diese Person
stammt aus keinem Import.“ Bei Zusammenführungen ein Satz „Zusammengeführt
am … aus 2 Einträgen“ bzw. „… aus n Einträgen, zuletzt am …“. Ein Hinweis
sagt ehrlich, dass es für Name, Geburt, Tod und Geschlecht keine Herkunft
je Angabe gibt, und verweist auf „Änderungen“. Hilfe-Link auf die
Personen-Hilfe (Abschnitt „Herkunft“).

**Server oder Client:** Server-Komponente (keine Interaktion).

**Tests:** `e2e/read/origin.spec.ts` (von Hand erfasst, fehlt bei nur
lesbaren Personen und für Betrachter), `e2e/write/origin.spec.ts` (zwei
Importe, „zusammengeführt am … aus 2 Einträgen“, Chips an Einträgen).

### components/SearchPicker.tsx

**Zweck:** Gemeinsamer Unterbau der Auswahlfelder `PersonPicker` und
`SourcePicker`: Suchfeld mit Trefferliste, gesucht wird auf dem Server. Die
Seiten laden dafür keine Listen vorab.

**Props/Daten:** `searchUrl` (Adresse zu einem Suchtext; Antwort
`{ items, more }`), `value` (gewählter Eintrag als Objekt — er bringt seine
Anzeige selbst mit, die Liste ist dafür nicht nötig), `onPick`, `onClear`,
Darstellung von Auswahl und Zeile, `emptyText`, `action` (zusätzliche letzte
Zeile, z. B. „Neu anlegen“), `labelledBy`, `invalid`.

**Verhalten:**
- Beim Öffnen die ersten Treffer, beim Tippen 200 ms nach dem letzten
  Tastendruck. Jede Eingabe bricht die vorige Anfrage ab.
- **Treffer gelten nur für den Text, zu dem sie gehören:** Solange die Antwort
  aussteht, steht „Suche …“ da, und weder Enter noch Klick wählen etwas oder
  legen etwas an. So wählt schnelles Tippen mit Enter nie den Treffer der
  vorigen Eingabe und legt niemanden doppelt an.
- Ohne Treffer der `emptyText`, bei `more` „Es gibt weitere Treffer — bitte
  genauer suchen.“ (`picker-more`), bei einem Fehler dessen Meldung (dann auch
  kein Anlege-Eintrag).
- Tastatur: Pfeile bewegen die Markierung (und öffnen die geschlossene
  Liste), Enter wählt, Escape schließt; auch Klick daneben und Tab
  (`useDismiss`). Die Maus markiert nur bei echter Bewegung — eine Liste, die
  unter der ruhenden Maus erscheint, ändert die Markierung nicht.
- Gewählt: Anzeige mit „ändern“; danach steht der Fokus wieder im Suchfeld.
- Barrierefreiheit: `combobox` mit `aria-activedescendant`, `listbox` und
  `option`; Suche, Trefferzahl und „nichts gefunden“ in einem `status`.

**Server oder Client:** Client.

**Tests:** `e2e/read/picker.spec.ts` (Tastatur, späte Antworten, Fehler,
Hinweis auf weitere Treffer, Axe, Seitenbreiten).

### components/PersonPicker.tsx

**Zweck:** Suchfeld zur Personenauswahl statt Drop-Down (bei vielen Personen
und gleichnamigen Verwandten), optional mit Neuanlage aus dem Suchtext.
Bedienung und Suche: `SearchPicker`.

**Wo eingesetzt:** nicht direkt in `app/`; in `RelationshipEditor`
(Personenseite, mit Neuanlage), `MergeDialog` (Personenseite, Dubletten
zusammenführen) und `UserAdmin` (`app/admin/users`, Person einem Benutzer
zuordnen).

**Props/Daten:** `value` (gewählte Person, `PickerPerson` aus
`lib/picker.ts`, oder `null`), `onChange`, `excludeId` (Ausgangsperson nicht
anbieten), `allowCreate` (schaltet Neuanlage frei), `createFamilyIds`
(Familien der neuen Person; ohne Angabe entscheidet `createPerson`:
Bearbeiter → erste bearbeitbare Familie, Administratoren → keine),
`createNote` (Hinweis im Anlege-Eintrag, Testkennung `picker-create-note`),
`placeholder`, `labelledBy` (ID der sichtbaren Beschriftung).

**Verhalten:**
- Gewählt: Name und Lebensdaten. Jede Trefferzeile mit Geburtsdatum bzw.
  Lebensspanne; passt der angezeigte Name nicht zum Suchtext, steht darunter,
  über welchen die Person gefunden wurde („geb. Vogt“, „auch Meier“).
- Neuanlage ab 2 Zeichen: „Neu anlegen: <Text>“ – erstes Wort Vorname, Rest
  Nachname; die neue Person ist gleich gewählt.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/persons/pick`; `POST /api/persons` (nur bei Neuanlage).

**Tests:** `e2e/read/picker.spec.ts`, `e2e/write/person-lifecycle.spec.ts`
(Auswahl und „Neu anlegen: …“), `e2e/write/reference.spec.ts` und
`e2e/write/admin.spec.ts` (Benutzerverwaltung), `e2e/write/merge.spec.ts`
(`MergeDialog`, Suche mit Jahr). Suche: `tests/picker.db.test.ts`,
`tests/picker.test.ts`.

### components/SourcePicker.tsx

**Zweck:** Quellenauswahl beim Belegen — Suche nach Titel, Verfasser, Archiv
oder Signatur, damit auch in einem großen Bestand jede sichtbare Quelle
wählbar ist. Bedienung und Suche: `SearchPicker`.

**Wo eingesetzt:** `CitationSection`.

**Props/Daten:** `value` (`PickedSource`: Titel, Art; aus der Suche auch
Verfasser, Archiv, Signatur) oder `null`, `onChange`, `onNew` (optional:
letzte Zeile „+ Neue Quelle anlegen…“, bekommt den Suchtext), `labelledBy`,
`invalid`.

**Server oder Client:** Client.

**Ruft auf:** `GET /api/sources/pick`.

**Tests:** `e2e/read/picker.spec.ts`, `e2e/write/sources.spec.ts`,
`e2e/write/genealogy.spec.ts`; Suche: `tests/picker.db.test.ts`.

### components/AttachedMedia.tsx

**Zweck:** Kleine Bildleiste an einem Ereignis, Beleg oder einer Quelle:
Vorschauen, für Bearbeiter Hochladen, Verknüpfen vorhandener Bilder und
Lösen.

**Wo eingesetzt:** `EventSection` und `CitationSection` (Personenseite);
`app/sources/[id]/page.tsx` („Bilder zur Quelle“ und – nur lesend – an den
Belegen der Quelle).

**Props/Daten:** `target` (Art `event`/`citation`/`source` und ID);
`items` (eigene Bilder mit Beschriftung, ggf. Kennzeichen Hauptscan);
`inherited` (geerbte Belegbilder mit Herkunftsvermerk, nur Anzeige);
`canEdit`; `candidates` (verknüpfbare Bilder der Seite); `label` (wofür –
für Beschriftungen der Bedienelemente); `fallbackAlt`; `testId`. Exportiert
`AttachedItem`, `InheritedItem`, `MediaCandidate`, `AttachTarget`.

**Verhalten:**
- Ohne Bilder und ohne Recht nichts. Vorschau 64 px (`?variant=thumb`), Klick
  öffnet das Bild groß in neuem Tab. Alt-Text: Beschriftung, sonst
  `fallbackAlt`. Hauptscan wird markiert; geerbte Bilder tragen ihren Vermerk.
- Bearbeiter: aufklappbares „Bild hinzufügen“ mit „Datei hochladen“
  (mehrere Dateien, nacheinander; bricht beim ersten Fehler mit Dateinamen
  ab) und „Vorhandenes Bild“ + „Verknüpfen“ (nur Kandidaten, die hier noch
  nicht hängen). „entfernen“ löst das Bild nach Rückfrage; hing es sonst
  nirgends, meldet der Server die Löschung und die Meldung sagt das.
- Barrierefreiheit: Liste mit `aria-label` „Bilder zu …“, Vorschau-Links und
  Entfernen-Knöpfe mit sprechenden Labels, Zusammenfassung mit
  Screenreader-Zusatz „zu <label>“. Telefon: Tippziele mindestens 44 px.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/media` (Formular mit `eventId`/`citationId`/
`sourceId`), `POST /api/media/<id>/links`,
`DELETE /api/media/<id>/links?<feld>=<id>`; Bilder über
`GET /api/media/<id>`.

**Tests:** `e2e/write/attached-media.spec.ts` (Bild am Ereignis, Bild an der
Quelle als Belegbild, Verknüpfen an einen Beleg, Betrachter ohne
Bedienelemente, Telefonbreite mit 44-px-Tippzielen und axe, Entfernen mit
Löschen). Unit (Dienst): `tests/media-links.test.ts`,
`tests/media-links.db.test.ts`, `tests/media-cleanup.db.test.ts`.

### components/MediaGallery.tsx

**Zweck:** Bildergalerie einer Person (Porträt) oder einer Partnerschaft
(Hochzeitsbilder) mit Hochladen, Hauptbild festlegen und Löschen.

**Wo eingesetzt:** `app/people/[id]/page.tsx` – einmal für die Person, je
Partnerkarte in einem aufklappbaren Bereich für die Beziehung (`compact`,
Titel „Hochzeitsbilder“ bzw. „Bilder zur Partnerschaft“; per `?rel=…`
vorgeöffnet).

**Props/Daten:** `owner` (Person oder Beziehung mit ID), `items` (Bild-ID,
Beschriftung, Hauptbild-Kennzeichen), `canUpload`, `canDelete`, `title`,
`compact`. Exportiert `GalleryItem`, `MediaOwner`.

**Verhalten:**
- Überschrift mit Anzahl (bei `compact` als `h4`, sonst `h2`). Raster
  2–5 Spalten (kompakt 3–4). Klick öffnet das Bild groß in neuem Tab.
- Hauptbild heißt bei Personen „Porträt“, bei Beziehungen „Hauptbild“;
  Badge auf dem Bild, Knopf „Als Porträt/Hauptbild“ an den übrigen.
- Hochladen mehrerer Dateien nacheinander (stabile Reihenfolge, kein
  Speicherstoß); Dateifeld danach geleert, damit dieselbe Datei erneut
  wählbar ist.
- Löschen löscht das Bild endgültig (Rückfrage), nicht nur die Zuordnung.
- Aktionen: auf dem Desktop bei Zeiger oder Tastaturfokus eingeblendet
  (`group-focus-within`), auf dem Telefon immer sichtbar und unter dem Bild
  mit 44 px Tippziel.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/media` (mit `personId` bzw. `relationshipId`),
`POST /api/media/<id>/primary`, `DELETE /api/media/<id>`.

**Tests:** `e2e/write/media.spec.ts` („hochladen und als Porträt
festlegen“, „Bild löschen“, Porträt in Baum und Liste),
`e2e/write/import.spec.ts` und `e2e/write/attached-media.spec.ts`
(`gallery-person`), `e2e/read/permissions.spec.ts` (Betrachter sieht kein
„Bilder hinzufügen“). Die Beziehungsgalerie (`gallery-relationship`) hat
keinen eigenen UI-Test.

### components/DeletePersonButton.tsx

**Zweck:** Person löschen mit zweistufiger Bestätigung.

**Wo eingesetzt:** `app/people/[id]/page.tsx` (Abschnitt „Verwaltung“).

**Props/Daten:** `personId`, `personName`.

**Verhalten:** Erste Rückfrage („nicht rückgängig“). Antwortet der Server mit
409 (Person hat noch Beziehungen, Anzahl im Antwortkörper), folgt eine zweite
Rückfrage, die die getrennten Verbindungen im Baum benennt; erst dann Löschen
mit `?force=true` („Trotzdem löschen“). Danach Weiterleitung auf
`/people?deleted=<Name>`. „Abbrechen“ bei der zweiten Rückfrage löscht nichts
und gibt den Fokus an den Knopf zurück (dafür wird er vorher wieder
freigegeben).
Fehler als `role="alert"`.

**Server oder Client:** Client.

**Ruft auf:** `DELETE /api/persons/<id>` (ggf. mit `?force=true`).

**Tests:** `e2e/write/person-lifecycle.spec.ts` („löschen mit
Bestätigung“), `e2e/write/media.spec.ts` (Löschen entfernt das Bild),
`e2e/read/permissions.spec.ts` (Knopf fehlt für Betrachter, API 403/404).

### components/PersonManage.tsx

**Zweck:** Block „Verwaltung“ am Ende der Personenseite (Beziehungen,
Familien, Löschen) — eingeklappt, eine Zeile zum Aufklappen.

**Wo eingesetzt:** `app/people/[id]/page.tsx`, nur für Bearbeiter; Inhalt
sind `RelationshipEditor`, `PersonFamilies` und `DeletePersonButton`.

**Props/Daten:** `personId`, Inhalt als `children`.

**Verhalten:** Natives `<details id="verwaltung">` (Tastatur: Enter bzw.
Leertaste auf der Zeile), Überschrift „Verwaltung“ (`manage-h`) in der
Zeile. Anfangs zu. Bleibt offen, wenn der Bearbeiter ihn öffnet: Speichern
darin ruft nur `router.refresh` (der Zustand bleibt), und nach einem
vollständigen Neuladen derselben Person stellt `sessionStorage`
(`verwaltung-offen:<id>`, nur diese Sitzung) ihn wieder her. Zeigt der
Anker der Adresse auf ein Element darin, öffnet er sich (auch bei
`hashchange`).

**Server oder Client:** Client.

**Ruft auf:** keine API.

**Tests:** über die Verwaltungs-Abläufe in `e2e/write/person-lifecycle.spec.ts`,
`e2e/read/person-families.spec.ts`, `e2e/read/permissions.spec.ts`; zum
Aufklappen der Helfer `openPersonManage` (`e2e/support/person.ts`).

### components/FlowSections.tsx

**Zweck:** Abschnittskarten der Personenseite in ausgewogenen Spalten.

**Wo eingesetzt:** `app/people/[id]/page.tsx` (rechts neben der Seitenleiste).

**Props/Daten:** die Karten als `children` (Reihenfolge = Lesereihenfolge).

**Verhalten:** Mehrspaltensatz `flow-panels flow-sections` (Spalten ab
34rem, so viele, wie passen; Karten brechen nicht um). Weil der Satz eine
Karte nicht teilt, blieben bei wenigen großen Karten auf sehr breiten
Fenstern Spalten fast leer. Deshalb begrenzt die Komponente nach dem ersten
Zeichnen die Spaltenzahl: höchstens so viele, wie die höchste Karte in die
Summe aller Kartenhöhen passt (gerundet), mindestens aber gut die Hälfte
(55 %) der Spalten, die die Breite zuließe. Ist eine Karte dann höher als
eine ausgeglichene Spalte und als 1,2 Fensterhöhen, bekommt sie
`data-flow-break` und darf über Spalten umbrechen. Neu gerechnet wird bei
geänderter Breite und geänderter Zahl der Karten — nicht bei jeder
Höhenänderung, damit Karten beim Bearbeiten nicht die Spalte wechseln. Ohne
JavaScript gilt die reine CSS-Regel. `data-testid="person-sections"`.

**Server oder Client:** Client.

**Ruft auf:** keine API.

**Tests:** `e2e/read/biography.spec.ts` (Lebenslauf als erste Karte neben der
Seitenleiste); Aussehen per Bildschirmfotos geprüft.

### components/SelfPersonButton.tsx

**Zweck:** Knopf „Das bin ich“ / „Das bin ich nicht“ zum Setzen bzw.
Aufheben der eigenen Person (Bezugsperson).

**Wo eingesetzt:** in `ReferencePanel` auf `app/people/[id]/page.tsx`.

**Props/Daten:** `personId`, `personName`, `isSelf`, `currentSelfName` (Name
der bisherigen eigenen Person, falls eine andere gesetzt und sichtbar ist).

**Verhalten:** Ist bereits eine andere Person gewählt, fragt er vor dem
Ersetzen nach. Aufheben ohne Rückfrage. Testids `self-person-set` bzw.
`self-person-clear`. Fehler als `role="alert"` in voller Zeilenbreite.

**Server oder Client:** Client.

**Ruft auf:** `PUT /api/me/person` (mit `personId` oder `null`).

**Tests:** `e2e/write/reference.spec.ts` („Betrachter: ‚Das bin ich‘ auf der
Personenseite …; wieder aufheben“, API nur für sichtbare Personen),
`e2e/read/reference.spec.ts`. Unit (Dienst): `tests/reference.test.ts`,
`tests/reference.db.test.ts`.

### components/FavoriteButton.tsx

**Zweck:** Stern zum An- und Abwählen eines Favoriten (persönliche
Markierung „nahe Verwandtschaft“, `lib/services/favorites.ts`). Exportiert
außerdem `StarIcon` (gefüllt bzw. Umriss), den auch Baumkarte, Legende und
Personenliste verwenden.

**Wo eingesetzt:** `app/people/[id]/page.tsx` (Knopf „Favorit“ bei den
Aktionen im Kopf), `app/people/page.tsx` (Symbol oben rechts an jeder
Karte — neben dem Link der Karte, nicht darin, weil ein Knopf in einem Link
ungültig wäre).

**Props/Daten:** `personId`, `personName`, `initial` (Zustand vom Server),
`variant` (`button` mit Text „Favorit“ bzw. `icon` nur mit Stern),
`className`.

**Verhalten:** Umschalter mit `aria-pressed`; der zugängliche Name bleibt
fest („Favorit“ bzw. „Favorit: Name“), der Zustand steckt in
`aria-pressed`, dazu `data-favorite` und `title`. Der Stern wechselt sofort;
während des Speicherns ist der Knopf gesperrt, danach `router.refresh()`
(Filter, Startseite und Baum lesen den Stand beim Server). Schlägt das
Speichern fehl, springt der Stern zurück: beim Knopf eine Meldung
`role="alert"` in voller Breite, beim Symbol ein roter Ring, die Meldung
als Titel und für Screenreader. Symbol auf dem Telefon ≥ 44 × 44 px.
Testid `favorite-toggle`.

**Server oder Client:** Client.

**Ruft auf:** `PUT /api/me/favorites` (`personId`, `favorite`).

**Tests:** `e2e/write/favorites.spec.ts` (Personenseite, Liste, Tippfläche,
axe); Dienst: `tests/favorites.db.test.ts`.

### components/SourceForm.tsx

**Zweck:** Quelle anlegen oder bearbeiten (Titel, Art, Datum, Verfasser,
Internetadresse, Archiv, Signatur, Abschrift/Notizen, beim Bearbeiten
Hauptscan).

**Wo eingesetzt:** `app/sources/new/page.tsx` (ohne Props),
`app/sources/[id]/edit/page.tsx` (mit `sourceId`, `initial` und
`scanCandidates`).

**Props/Daten:** `sourceId` und `initial` (dann Bearbeiten-Modus; Stand aus
`getSourceForm`: Werte in Formularform und Stand-Kennungen);
`scanCandidates` (Bilder, die schon an Personen/Ehen hängen, für die die
Quelle zitiert ist – mit Beschriftung und Besitzer). Typen
und Felder: `lib/source-form.ts`.

**Verhalten:**
- Gruppen „Quelle“ (Titel Pflicht, Art aus `SOURCE_KINDS`, Datum über
  `DateInput` mit Wortlaut-Option, Verfasser/Herkunft, Internetadresse) und
  „Fundort“ (Archiv, Signatur), dazu Abschrift und Notizen.
- Vorabprüfung: Titel und Datum; Feldfehler mit `aria-invalid`/
  `aria-describedby`, Gesamtmeldung als `role="alert"`.
- Scan nur beim Bearbeiten: Auswahl aus den Kandidaten; ein bisheriger Scan,
  der nicht unter den Kandidaten ist, bleibt als „bisheriger Scan“ wählbar.
  Ohne Kandidaten nur ein
  Hinweistext (die zugehörige `label` zeigt dann auf kein Feld).
- Beim Bearbeiten geht nur Geändertes an die API
  ([`useEditForm`](#componentsuseeditformts)); Konflikt: Kasten
  `source-conflict`, beim Scan mit der Beschriftung des Bilds.
- Leere Felder gehen als `null`. Nach Erfolg Weiterleitung auf
  `/sources/<id>?saved=1`, ohne Änderung auf `/sources/<id>`. Gibt es die
  Quelle nicht mehr, führt „Eingaben verwerfen“ zur Quellenliste.

**Server oder Client:** Client.

**Ruft auf:** `POST /api/sources`, `PATCH /api/sources/<id>`.

**Tests:** `e2e/write/entry-conflict.spec.ts` (gleichzeitige Änderungen),
`e2e/write/sources.spec.ts` („Quelle anlegen (mit Prüfung am
Feld)“, „Scan aus einem vorhandenen Bild wählen“, Datum der Quelle),
`e2e/write/dates.spec.ts`, `e2e/read/mobile.spec.ts` und
`e2e/read/quality.spec.ts` (`/sources/new`), `e2e/read/permissions.spec.ts`
(Betrachter: kein „Quelle anlegen“). Unit (Dienst):
`tests/sources.db.test.ts`.

### components/DeleteSourceButton.tsx

**Zweck:** Quelle samt aller Belege löschen.

**Wo eingesetzt:** `app/sources/[id]/page.tsx` (nur wenn der Server
`canDelete` meldet).

**Props/Daten:** `sourceId`, `title`, `citationCount`.

**Verhalten:** Rückfrage nennt die Zahl der mitverschwindenden Belege. Nach
Erfolg Weiterleitung auf `/sources?deleted=<Titel>`. Fehler als
`role="alert"`.

**Server oder Client:** Client.

**Ruft auf:** `DELETE /api/sources/<id>`.

**Tests:** `e2e/write/sources.spec.ts` („Quelle löschen“),
`e2e/read/permissions.spec.ts` (Knopf fehlt, API 403/404),
`e2e/write/attached-media.spec.ts` (Löschen räumt Bilder mit ab).

## Rahmen und Helfer

### components/NavBar.tsx

- **Zweck:** Kopfzeile mit Hauptnavigation, Untermenü „Verwaltung“, Benutzername und Abmelde-Knopf; dazu der Inhaltsrahmen und das Logo. Das Logo („Stammbaum — Startseite“) führt auf `/`, die Startseite „Heute in der Familie“; einen eigenen Menüpunkt dafür gibt es nicht (die Hauptzeile ist voll).
- **Wo eingesetzt:** `app/layout.tsx` (`NavBar`, `MainContainer`, Typ `NavItem`); `BrandMark` zusätzlich in `app/login/page.tsx` und `app/tree/page.tsx`.
- **Exporte / Props:**
  - `NavBar`: `items` (Liste von `NavItem` = Ziel, Beschriftung, optional `group: "admin"` und `hideWhenInstalled` — in der installierten App ausgeblendet, Stand aus `useInstallMode`; seit der Suche mit „Suche“ nach „Personen“), `userLabel` (Anzeigename), `signOut` (fertiges Element, kommt vom Layout).
  - `BrandMark`: stilisiertes Stammbaum-Zeichen als SVG, Größe über `className`, für Screenreader ausgeblendet.
  - `MainContainer`: `<main id="inhalt">` (Ziel des Sprunglinks im Layout); Breite nach der Breitenstufe der Seite (siehe unten); auf der Druckansicht `/tree/print` (`RINGS_PRINT_PATH` aus `lib/rings-print-path.ts`) ohne Innenabstand. Dort zeigt `NavBar` gar nichts (das Blatt kommt ohne Kopfzeile aus); die Fußzeile des Layouts blendet `app/globals.css` über `body:has([data-print-page])` aus, im Druck alles außer `<main>`.
- **Breitenstufen** (`components/pageWidth.ts`, `pageWidthFor(pathname)`, Klassen in `PAGE_WIDTH_CLASS`): `MainContainer` nimmt die Stufe der Seite. Die Kopfzeile (`<nav>`) steht dagegen auf jeder Seite an derselben Kante (`NAV_WIDTH_CLASS` = ganze Breite mit dem mitwachsenden Rand von `breit`) — früher folgte sie der Stufe und sprang beim Seitenwechsel zwischen links und zentriert. Auf `standard`-Seiten stehen Logo und Seitentitel dadurch auf sehr breiten Bildschirmen nicht mehr auf einer Kante; das ist gewollt.
  - `schmal` — höchstens 48rem (768 px) Inhalt, mittig (`max-w-[50rem]` samt Rand). **Regel:** Besteht eine Seite aus einem einzigen Formular oder einem kurzen Text, steht sie mittig auf Lesebreite; Überschrift, Einleitung und Formular teilen sich dieselben Kanten, und das Formular bekommt keine eigene Höchstbreite (sonst klebt es links in einer breiteren Fläche). Person und Quelle anlegen bzw. bearbeiten, Einstellungen, Benachrichtigungen, App installieren, Neuigkeiten. Hilfethemen folgen derselben Regel von sich aus (`max-w-3xl`, ab `2xl` mit Inhaltsverzeichnis `max-w-[66rem]`).
  - `standard` — höchstens `max-w-6xl` (1152 px), Innenabstand 1rem. Zusammenführen (`/people/merge`), Hilfe, Suche (rangierte Treffer mit Textauszügen liest man von oben nach unten), Verwandtschaft, Ortsseite, Daten, Zeitgeschichte, KI-Zugang, „Importe verbinden“, dazu die chronologische Liste der Änderungen (aufklappbare Änderungssätze) und die Tabelle „Orte zuordnen“ (breiter würden dort nur die Zeilen länger) — alles, was nicht ausdrücklich `breit` ist.
  - `breit` — ganze Fensterbreite **ohne Obergrenze**; der Seitenrand wächst mit (`px-[clamp(1rem,3vw,4rem)]`: 1rem auf dem Telefon, 3 % der Breite, höchstens 4rem). Übersichten mit Rastern, Listen und Diagrammen: Startseite, Personenliste und Personenseite, Quellenliste und Quellenseite, Recherche, Mögliche Dubletten, Statistik, Rekorde, Forschungs-Fortschritt, Benutzer (Inhalt dort höchstens 90rem). Einzelheiten je Seite in [seiten-und-api.md](seiten-und-api.md).
  - `voll` — ganze Fensterbreite: `/tree` (samt Unterseiten) und `/map`; die Kopfzeile geht dort ebenfalls über die volle Breite.
  - **Fließende Spalten** (`app/globals.css`, Abschnitt nach `.eyebrow`): Auf `breit`-Seiten ergibt sich die Spaltenzahl aus dem Platz, nicht aus Breakpoints. Je Inhaltsart eine benannte Mindestbreite; Raster `repeat(auto-fill|auto-fit, minmax(min(100%, X), 1fr))`, eine Spalte ist also höchstens knapp doppelt so breit wie X, auf dem Telefon eine Spalte. `auto-fill` für Listen wechselnder Länge (eine einzelne Karte bleibt schmal), `auto-fit` für wenige feste Blöcke (füllen die Zeile). Abstände setzt die Seite mit `gap-*`.
    - `cols-person` 18rem (auto-fill) — Personenkarten (Personenliste, Verwandte, Einstieg der Startseite).
    - `cols-source` 20rem (auto-fill) — Quellenkarten, Belegsgruppen der Quellenseite.
    - `cols-metric` 10rem (auto-fit) — Kennzahlen (Statistik, Recherche, Fortschritt).
    - `cols-hint` 20rem (auto-fit) — wenige feste Hinweise und Gruppen (Hinweiskarten der Recherche, Familiengruppen der Personenseite, „Demnächst“).
    - `cols-card` 20rem (auto-fill) — Aufklappkarten in wechselnder Zahl (Datenlücken, Widersprüche).
    - `cols-panel` 25rem (auto-fit) — wenige feste Auswertungskarten (Forschungs-Fortschritt).
    - `cols-entry` 32rem (auto-fill) — mehrzeilige Listeneinträge (Dubletten-Paare).
    - `flow-panels` — Mehrspaltensatz (`columns: 25rem`) für Karten unterschiedlicher Höhe (Statistik, Rekorde, Startseite): so viele Spalten, wie passen, ohne Lücken, Reihenfolge spaltenweise. `flow-panels-4` (Startseite) wird per Container-Query (`flow-host`) zu einer Reihe, sobald alle vier Karten nebeneinander passen — sonst blieben Spalten leer. `flow-sections` (Personenseite, mit `FlowSections`) setzt die Spalten auf 34rem; `[data-flow-break]` lässt eine sehr lange Karte darin umbrechen (Rahmen je Teil).
    - `flow-list` — **Regel: Nebeneinander steht nur, was ähnlich lang ist; eine lange Liste bekommt die volle Breite und bricht in sich in Spalten um** (`columns: 24rem`, Einträge und Tabellenzeilen ungeteilt; der Tabellenkopf wiederholt sich je Spalte, wo der Browser das kann). Vorschläge des Forschungs-Fortschritts, „Orte im Jahr …“ der Karte. Auf der Recherche stehen Datenlücken, Dubletten und Widersprüche aus demselben Grund untereinander, jeder Abschnitt mit eigenem Raster.
    - `person-layout` / `person-aside` — Personenseite: ab 64rem (1024 px) links eine Seitenleiste fester Breite (`clamp(20rem, 16vw, 24rem)`), die stehen bleibt (`sticky`) und, wenn sie höher als das Fenster ist, in sich scrollt; `person-family-bar` (Zeile „Familie“) haftet dabei an ihrem unteren Rand, bis die Familie erreicht ist, `person-actions-more` macht die weiteren Knöpfe dort kleiner; darunter eine Spalte (Spur `minmax(0, 1fr)`, sonst Querscrollen durch innere Raster).
    - `split` mit `split-main` (ab 36rem, wächst) und Randspalte `split-side` (18rem) oder `split-side-wide` (28rem; mit `split-side-read` 30 % der Breite, höchstens 48rem): Flex-Umbruch — die Randspalte steht daneben, sobald beide Mindestbreiten passen, sonst darunter. DOM-Reihenfolge = Lesereihenfolge.
  - **Lesebreite** (`max-w-3xl`, bei Seiteneinleitungen auch `max-w-2xl`, Lebenslauf `max-w-[75ch]`): keine eigene Stufe, sondern innerhalb jeder Stufe für Fließtext — Einleitungen unter Seitentiteln, Hilfetexte, Erklärungen. Zeilen sollen nicht über etwa 90 Zeichen wachsen; breite Seiten nutzen den Platz für Spalten, nicht für längere Zeilen. Formulare (Filter, Einladen, „Verwaltung“ der Personenseite) werden nicht in die Breite gezogen.
  - Neue Seiten sind automatisch `standard`; eine reine Formularseite wird `schmal`, eine Übersicht `breit`, indem man ihren Pfad in `pageWidth.ts` aufnimmt und ihre Raster auf die Klassen oben umstellt (keine festen `2xl:grid-cols-N`). Die Druckansicht `/tree/print` bleibt unberührt (eigener Zweig in `MainContainer`). Test: `tests/page-width.test.ts` (Stufen je Pfad, keine Obergrenze für `breit`, Klassen in `globals.css`).
- **Welche Punkte erscheinen** (entscheidet `app/layout.tsx`, nicht die Komponente): Baum, Karte, Personen, Recherche, Statistik, Quellen, Daten in der Hauptzeile; im Untermenü „Verwaltung“ KI-Zugang (nur bei KI-Recht oder noch nicht widerrufenen Schlüsseln), Familien, Benutzer, Änderungen, Einstellungen, Zeitgeschichte (je nach Rechten), für alle „App installieren“ (`/als-app`, nicht in der installierten App), „Benachrichtigungen“ und „Hilfe“. Ohne Anmeldung ist die Liste leer.
- **Verhalten:**
  - Aktiver Bereich: der zugehörige Menüpunkt bekommt `aria-current="page"`, auch auf Unterseiten, am Computer wie im Telefon-Menü. Die Zuordnung macht `navSectionFor` ([bibliotheken.md](bibliotheken.md#libnav-sectionts)): exakter Pfad oder Unterpfad, dazu Seiten außerhalb (Verwandtschaft und Fortschritt → Recherche, Rekorde → Statistik, Ortsseite → Karte, „Orte zuordnen“ → Daten); auf Startseite und Neuigkeiten ist nichts markiert. Der Knopf „Verwaltung“ trägt `data-active`, solange man in einem seiner Bereiche ist.
  - Ab Breite `lg`: Hauptpunkte als eine Zeile; „Verwaltung“ als Knopf mit `aria-expanded`/`aria-controls`, der eine Liste aufklappt. Der Benutzername wird gekürzt (vollständig im Tooltip).
  - Unter `lg`: Knopf „Menü“ (☰/✕, unter `md` 44 px hoch) öffnet ein Ausklappmenü. Darin stehen die Verwaltungspunkte als beschriftete Gruppe (kein zweites Aufklappen), unten Name und Abmelden. Die Kopfzeile bleibt unter `md` 55 px hoch; laut Kommentar rechnet die Baumseite mit dieser Höhe. In der installierten App kommt oben der sichere Bereich dazu (`pt-[var(--safe-top)]`, sonst 0; die Baumseite zieht ihn ebenfalls ab, [pwa.md](pwa.md)).
  - Schließen über `useDismiss`: Klick daneben, Escape (Fokus zurück auf den Auslöser), Tab aus dem Menü heraus. Nach jedem Seitenwechsel schließen beide Menüs.
- **Server oder Client:** Client (`"use client"`; braucht `usePathname`).
- **Ruft auf:** `navSectionFor` (lib/nav-section.ts), `useInstallMode` (components/pwa/install-state.ts). Navigiert nur über `next/link`.
- **Tests:** `e2e/read/pwa.spec.ts` (Eintrag „App installieren“, fehlt in der installierten App); `e2e/read/navigation.spec.ts` (Menüpunkte je Rolle, `aria-current` auch auf Unterseiten, Untermenü mit Escape und Fokusrückgabe, mobiles Menü); `e2e/read/mobile.spec.ts`; Hilfsfunktionen in `e2e/support/nav.ts`, die `e2e/write/admin.spec.ts`, `ai-access.spec.ts` und `changelog.spec.ts` benutzen; `e2e/read/auth.spec.ts`.

### components/pwa/PwaRegister.tsx

- **Zweck:** Meldet den Service Worker `/sw.js` an (Geltungsbereich `/`, `updateViaCache: "none"`) und hält das Installationsangebot des Browsers (`beforeinstallprompt`) für den Hinweis bereit. Gesamtbild: [pwa.md](pwa.md).
- **Wo eingesetzt:** `app/layout.tsx`, auf jeder Seite (auch `/login`).
- **Verhalten:** Nur im Produktions-Build; im Entwicklungsserver meldet sie vorhandene Worker ab. `beforeinstallprompt` wird abgefangen (`preventDefault`, keine Mini-Infoleiste) und in `window.__stammbaumInstallPrompt` gemerkt, `appinstalled` leert es; beide melden sich mit dem Ereignis `INSTALL_PROMPT_EVENT` (`stammbaum-install-prompt`). Rendert nichts.
- **Server oder Client:** Client.
- **Tests:** `e2e/read/pwa.spec.ts`.

### components/pwa/InstallHint.tsx

- **Zweck:** Hinweis „Als App installieren“ — Knopf **Installieren** (Chrome/Edge mit Angebot des Browsers) bzw. Anleitung „Teilen → Zum Home-Bildschirm“ (iPhone/iPad), dazu **Nicht mehr zeigen** und die Kontexthilfe (`HELP_LINKS.alsApp`).
- **Wo eingesetzt:** `app/page.tsx` (Startseite) unter der Überschrift.
- **Verhalten:** Stand aus `useInstallMode` (install-state), gemeinsam mit `InstallApp`. Erst nach dem Laden sichtbar (anfangs nichts — gleich auf Server und Client). Unsichtbar in der installierten App (`display-mode: standalone`/`fullscreen`, `navigator.standalone`), nach „Nicht mehr zeigen“ (`localStorage`-Schlüssel `stammbaum-installieren-hinweis`, ohne Speicher nur für den Aufruf) und in Browsern ohne Angebot außer iOS. Nach **Installieren** (`prompt()`, ein Angebot gilt einmal) verschwindet er. `data-testid="install-hint"`, `data-mode` = `prompt` oder `ios`; Knöpfe auf dem Telefon 44 px hoch.
- **Server oder Client:** Client.
- **Tests:** `e2e/read/pwa.spec.ts` (Installieren, Nicht mehr zeigen, iPhone, installierte App).

### components/pwa/InstallApp.tsx

- **Zweck:** Inhalt der Seite „Als App installieren“ (`/als-app`): die Installation jederzeit von Hand anstoßen, unabhängig vom Hinweis auf der Startseite. Gesamtbild: [pwa.md](pwa.md#installation-von-hand-als-app).
- **Wo eingesetzt:** `app/als-app/page.tsx`.
- **Verhalten:** je Stand aus `useInstallMode` (`data-testid="install-app"`, `data-mode`): `installed` → nur „Bereits installiert.“; `prompt` → Knopf **Installieren** (`promptInstall`), die Anleitungen aller Geräte zum Aufklappen; `ios`/`android`/`desktop` → Anleitung für dieses Gerät (`data-testid="install-guide-…"`), bei Android und Rechner der Satz zum schon installierten Stammbaum, die übrigen Geräte unter „Andere Geräte“; `unknown` (vor der Hydration) → leerer Platzhalter. Nach dem Dialog des Browsers: „Installiert …“ bzw. „Nicht installiert …“ (`install-app-result`). Tippflächen auf dem Telefon 44 px.
- **Server oder Client:** Client.
- **Tests:** `e2e/read/pwa.spec.ts`.

### components/pwa/install-state.ts

- **Zweck:** gemeinsamer Stand der Installation für `InstallHint`, `InstallApp` und `NavBar`: Typ `InstallMode` (`unknown`, `installed`, `prompt`, `ios`, `android`, `desktop`), `currentInstallMode()`, Hook `useInstallMode()` (folgt `INSTALL_PROMPT_EVENT` und `display-mode: standalone`; bis zur Hydration `unknown`) und `promptInstall()` (öffnet den Dialog, verbraucht das Angebot, meldet das über `INSTALL_PROMPT_EVENT`; Ergebnis `accepted`/`dismissed`/`null`).
- **Server oder Client:** Client.

### components/pwa/platform.ts

- **Zweck:** `isStandalone()` (installierte App: `display-mode: standalone`/`fullscreen` oder `navigator.standalone`), `isIos()` (iPhone/iPad, iPadOS als Mac mit Touch) und `isAndroid()`. Nur clientseitig aufrufen.
- **Wo eingesetzt:** `install-state`, `PushSettings`.

### components/PageLoading.tsx

- **Zweck:** Platzhalter, solange eine Seite lädt: ruhig pulsierende Balken und Kärtchen statt eines Spinners.
- **Wo eingesetzt:** `app/research/loading.tsx` und als `Suspense`-Platzhalter in `app/tree/page.tsx`, sonst nirgends.
- **Props:** `label` (optional; Standard „Wird geladen…“). Der Text ist nur für Screenreader sichtbar.
- **Verhalten:** Hülle mit `role="status"` und `aria-live="polite"`; die Platzhalterformen sind `aria-hidden`. Das Kachelraster hat 1, 2 bzw. 3 Spalten je nach Breite.
- **Server oder Client:** kein `"use client"`. Reine Darstellung, als Server-Komponente nutzbar.
- **Ruft auf:** nichts.
- **Tests:** keine gezielten. Kein Test sucht den Ladetext.

### components/WhatsNewDialog.tsx

- **Zweck:** Fenster „Was ist neu?“ — zeigt nach einer neuen Version einmal die Neuigkeiten seit dem zuletzt gesehenen Release (`CHANGELOG.md`, [neuigkeiten.md](../entwicklung/neuigkeiten.md)). Nicht zu verwechseln mit der Änderungsgeschichte der Daten.
- **Wo eingesetzt:** nur in `app/layout.tsx`, und nur für Angemeldete mit ungesehenen Releases (Auswahl `releasesSince` auf dem Server).
- **Props:** `releases` (höchstens drei, neueste zuerst), `more` (Zahl weiterer ungesehener), `latestId` (neueste Kennung, wird als gesehen gespeichert).
- **Verhalten:**
  - Echtes `<dialog>` mit `showModal` beim ersten Rendern (nicht auf `/login`): Fokus im Fenster auf „Gelesen“, Escape und Klick auf den Hintergrund schließen; danach Fokus zurück auf das vorher fokussierte Element, sofern es eines gab.
  - Jedes Schließen — „Gelesen“, Escape, Hintergrund, Link „Alle Neuigkeiten“ (führt zu `/neuigkeiten`) — speichert genau einmal `latestId`. Scheitert das (Netz), gibt es keine Meldung; das Fenster erscheint beim nächsten Laden wieder.
  - Titel über `aria-labelledby`; Releases als `h3` unter dem `h2` „Was ist neu?“. Gibt es mehr als drei, nennt ein Hinweis die Zahl und verweist auf die Seite.
  - Telefon: Breite und Höhe auf den Bildschirm begrenzt, der Inhalt scrollt, Knöpfe mindestens 44 px hoch; dunkles Farbschema über die üblichen Klassen.
  - Nach dem Schließen rendert die Komponente nichts mehr; das Layout bleibt bei Seitenwechseln stehen, das Fenster kommt also erst nach einem neuen Laden mit neuem Release wieder.
- **Server oder Client:** Client.
- **Ruft auf:** `PUT /api/me/release-seen` (über `apiFetch`).
- **Tests:** `e2e/write/whats-new.spec.ts` (eigener eingeladener Benutzer: kein Fenster nach Einladung; Lesemarke zurückgesetzt → Fenster, Fokus, axe, Escape speichert; drei plus Hinweis; „Alle Neuigkeiten“; 360 px ohne Überlauf). Die Auswahl prüft `tests/release-notes.test.ts`.

### components/ReleaseNoteList.tsx

- **Zweck:** Darstellung von Releases (Kurztitel als Überschrift, Datum ausgeschrieben, ab der zweiten Version des Tages mit Nummer, Stichpunkte).
- **Wo eingesetzt:** `app/neuigkeiten/page.tsx` (Überschriften `h2`) und `WhatsNewDialog` (`h3`).
- **Props:** `releases`, `headingLevel` (2 oder 3).
- **Verhalten:** je Release ein `<section>` mit `data-testid="release"` und `data-release-id`; lange Wörter brechen um. `**fett**` in Stichpunkten wird `<strong>` (`releaseItemParts` in `lib/release-notes.ts`), alles andere — auch HTML — bleibt Text.
- **Server oder Client:** kein `"use client"`, in beiden Welten nutzbar.
- **Tests:** Fettdruck in `tests/release-notes.test.ts`; sonst über `e2e/read/neuigkeiten.spec.ts` und `e2e/write/whats-new.spec.ts`.

### components/DisclosureIcon.tsx

- **Zweck:** Der gemeinsame Aufklapp-Pfeil für `<details>`/`<summary>` und für Knöpfe mit `aria-expanded` (SVG-Winkel; zeigt zu nach rechts, offen nach unten).
- **Wo eingesetzt:** in allen `<summary>` der App (Recherche, Fortschritt, Karte, Verwandtschaft, Personenseite und -formular, Startseite, KI-Zugang, Daten/Import, „Als App installieren“, Zusammenführen in `MergeView` — dort am Ende der Zeile); in den Knöpfen „Verwaltung“ (`NavBar`) und „… aktiv“ (Schlüssel in `UserAdmin`), dort klein hinter dem Text.
- **Props:** `className` (optional, etwa zur Ausrichtung).
- **Verhalten:** Das `<summary>` trägt die Klasse `.disclosure` (blendet die Marke des Browsers aus, ordnet Pfeil und Text in einer Zeile an); mehrteiliger Text steht darin in einem gemeinsamen `<span className="min-w-0">`. Der Pfeil steht vorn, bei den Karten mit Zähler (Recherche) und in der Verwandtschaft am Ende. Die Drehung hängt am eigenen `<details>`, nicht an `group`: ein offener äußerer Bereich dreht innere Pfeile nicht mit. Ohne `<details>` dreht er sich auch als direktes Kind eines `<button aria-expanded>` (Legende im Baum, `PhoneDisclosure`, „Verwaltung“ in der Kopfzeile, Schlüssel in der Benutzerverwaltung). Bei „Bewegung reduzieren“ ohne Übergang. Für Screenreader verborgen — „auf/zu“ sagt der Browser an.
- **Server oder Client:** kein `"use client"`, in beiden Welten nutzbar.
- **Tests:** keine gezielten; das Aufklappen prüfen die Specs der Seiten.

### components/PhoneDisclosure.tsx

- **Zweck:** Bedienelemente, die nur auf dem Telefon (unter 640 px) eingeklappt sind, damit Baum bzw. Karte beim Öffnen zu sehen ist; ab `sm` steht alles offen da und der Knopf fehlt.
- **Bausteine:** `PhoneToolsButton` (Knopf mit `DisclosureIcon`, `aria-expanded`, `aria-controls`, mindestens 44 px hoch), `phoneToolsClass(open)` (Klassen des eingeklappten Teils; `contents`, damit die Anordnung der Leiste gleich bleibt), `PhoneDisclosure` (ganze Leiste mit Kurzfassung als Knopf; klappt wieder zu, wenn sich `resetKey` ändert, `defaultOpen` für den Fall, dass eine Wahl nötig ist).
- **Wo eingesetzt:** `FamilyTree` („Mehr“), `MapExplorer` („Mehr“), `app/map/page.tsx` (Bezugsperson und Auswahl, beide Ansichten).
- **Regeln:** Allein über CSS — kein Sprung beim Laden, am Computer keine Änderung. Der Zustand wird nicht gemerkt.
- **Server oder Client:** Client.
- **Tests:** `e2e/read/mobile.spec.ts`, `e2e/read/quality.spec.ts` (Lage der Baumfläche), `e2e/read/map.spec.ts` („Karte auf dem Telefon“); Helfer `openPhoneTools` in `e2e/support/fixtures.ts`.

### components/AutoSubmit.tsx

- **Zweck:** `AutoSubmitSelect` ist ein Auswahlfeld, das sein Formular beim Ändern sofort abschickt (über `requestSubmit`); `AutoSubmitCheckbox` dasselbe für ein Kontrollkästchen. Ohne JavaScript bleibt der Absenden-Knopf des Formulars der Weg.
- **Wo eingesetzt:** `app/people/page.tsx` (Felder Familie und Sortierung, Kästchen „Nur Favoriten“), `app/sources/page.tsx` (Feld Art der Quelle).
- **Props:** alle Attribute eines `<select>` bzw. eines `<input>` (ohne `type`, immer `checkbox`). Ein mitgegebenes `onChange` wird zuerst aufgerufen.
- **Verhalten:** Die Bedienung per Tastatur ist die eines normalen `<select>`. Jede Änderung schickt das Formular ab, auch beim Durchblättern mit den Pfeiltasten, sofern der Browser dabei `change` auslöst.
- **Server oder Client:** Client.
- **Ruft auf:** nichts direkt. Die GET-Formulare der Seiten laden mit neuen Suchparametern.
- **Tests:** `e2e/read/people-list.spec.ts` (Familienfilter und Sortierung per `selectOption`, wartet auf die Hydrierung von `#people-sort`). Für den Filter auf der Quellenseite ist kein Test erkennbar.

### components/api-client.ts

- **Zweck:** Einheitliche Aufrufe der eigenen API aus Client-Komponenten, mit deutschen Fehlermeldungen.
- **Wo eingesetzt:** nur in Komponenten, aus diesem Abschnitt in `GedcomImport`, `ImportLinkSuggestions`, `BackupImport`, `ImportHistory`, `ConnectImports`, `DuplicateList`, `MergeView`, `ChangeSetList`, `UserAdmin`, `FamilyAdmin`, `PlaceAdmin`, `SettingsAdmin` und `AiAccessManager`, dazu viele Komponenten zu Personen, Quellen und Medien. Keine Seite unter `app/` importiert die Datei direkt.
- **Exporte:**
  - `apiFetch(url, init)` gibt entweder `{ ok: true, status, data }` oder `ApiFailure` zurück. `ApiFailure` enthält `status`, `message`, `fields` und den rohen `body`.
  - `jsonBody(method, data)` baut Methode, JSON-Kopf und Inhalt zusammen.
  - Typen `ApiFailure` und `ApiSuccess`.
- **Verhalten:**
  - Netzwerkfehler werden nicht geworfen, sondern als `status: 0` mit der Meldung „Keine Verbindung zum Server“ zurückgegeben.
  - Bei einer Fehlerantwort gilt das `error` des Servers. Fehlt es, kommt ein fester deutscher Text für 401, 403, 404, 409 und 413, sonst „Unerwarteter Fehler (Status)“.
  - Aus Validierungsfehlern (`issues`) entsteht je Feld eine Meldung, aus dem ersten Pfadelement; die erste Meldung je Feld zählt.
  - Ein leerer oder ungültiger JSON-Inhalt wird zu `null` bzw. `{}`.
- **Server oder Client:** kein `"use client"`. Gedacht für den Browser, die Datei selbst ist neutral.
- **Ruft auf:** die jeweils übergebene URL.
- **Tests:** keine eigenen Unit-Tests. Indirekt prüfen alle e2e-Tests mit Fehlermeldungen die Funktion mit.

### components/useDismiss.ts

- **Zweck:** Gemeinsames Schließverhalten für Menüs und Aufklapplisten.
- **Wo eingesetzt:** `NavBar`, dazu `FamilyTree`, `ReferenceChooser` und `SearchPicker` (andere Bereiche).
- **Export:** `useDismiss(open, close, inside, trigger?)`.
  - `inside`: Refs aller Elemente, die als „innen“ gelten (Menü und Auslöser).
  - `trigger`: optional; erhält bei Escape den Fokus zurück.
- **Verhalten:**
  - Nur aktiv, solange `open` gilt.
  - Schließt bei einem Zeigerdruck außerhalb. Der Hook lauscht dafür in der Capture-Phase, weil die Baumfläche (React Flow) die Weitergabe ihrer Zeigerereignisse stoppt.
  - Schließt bei Escape und setzt den Fokus auf den Auslöser zurück.
  - Schließt, wenn der Fokus per Tab nach außen wandert (`focusin`).
- **Server oder Client:** Client.
- **Ruft auf:** nichts.
- **Tests:** indirekt über `e2e/read/navigation.spec.ts` und `e2e/read/mobile.spec.ts` (Escape mit Fokusrückgabe), `e2e/read/tree-whole.spec.ts` (Menü im Baum). Kein Unit-Test.

### components/LocalTime.tsx

- **Zweck:** Zeitpunkt in der Zeitzone des Betrachters, als `<time dateTime=…>` mit dem eindeutigen Zeitpunkt.
- **Wo eingesetzt:** `UserAdmin` (letzte Anmeldung), `ApiTokenList`, `PushSettings`, `DuplicateList` (KI-Einschätzung), `SearchIndexAdmin` (letzter Abgleich), `ChangeSetList` und `ChangeEntryList` (Änderungsverlauf).
- **Props:** `iso`; `dateOnly` (nur der Tag).
- **Verhalten:** Server und Hydration zeigen deutsche Zeit (`APP_TIME_ZONE`), gleich danach gilt die Zeitzone des Browsers (`useSyncExternalStore`) — keine Abweichung zwischen Server- und Browser-Darstellung, für Betrachter in Deutschland kein sichtbarer Wechsel. Der Änderungsverlauf bleibt bewusst bei deutscher Zeit (`formatChangeTime`).
- **Server oder Client:** Client.
- **Ruft auf:** nichts; Schreibweise aus `lib/change-time.ts`.
- **Tests:** `e2e/read/timestamps.spec.ts` (zwei Zeitzonen), `tests/change-time.test.ts`.

### components/ai-access-labels.ts

- **Zweck:** Gemeinsame deutsche Bezeichnungen und kleine Hilfen rund um den KI-Zugang. Nur Darstellung; die Regeln stehen in `lib/services/ai-access.ts`.
- **Wo eingesetzt:** `UserAdmin`, `AiAccessManager`, `ApiTokenList`.
- **Exporte:**
  - Typen: `AiAccessLevel` (NONE, READ, WRITE), `ApiTokenLevelName`, `ApiTokenStatusName` und `TokenRow` (eine Zeile der Schlüsselliste ohne Besitzer).
  - Beschriftungen: `AI_ACCESS_LABEL` und `TOKEN_LEVEL_LABEL` („kein Zugang“, „lesen“, „lesen und schreiben“), `TOKEN_STATUS_LABEL` („aktiv“, „widerrufen“, „abgelaufen“), `TOKEN_STATUS_CLASS` (Abzeichen-Klassen).
  - Stufen: `aiRank` (Rangfolge der Stufen) und `effectiveLevel` (wirksame Stufe = die kleinere von Schlüssel und Benutzerrecht).
  - Formatierung: `countKeys` (zum Beispiel „1 aktiver Schlüssel“ bzw. „3 aktive Schlüssel“).
- **Server oder Client:** neutral (kein `"use client"`).
- **Ruft auf:** nichts.
- **Tests:** keine eigenen. `tests/ai-access.test.ts` prüft die Serverregel `effectiveAiLevel`, nicht diese Datei. `e2e/write/ai-access.spec.ts` deckt die angezeigten Texte ab (`ai-token-effective`, Status).

### components/HelpLink.tsx

- **Zweck:** Kontexthilfe — kleiner Link, der die passende Stelle der Anwender-Hilfe im Fenster über der Seite zeigt ([HelpWindow](#componentshelpwindowtsx)); `HelpAnchor`, derselbe Link mit eigenem Aussehen (Dubletten-Hinweis, „Zusammenführen …“); `FooterHelpLink`, der Link „Hilfe“ in der Fußzeile (führt immer zur Hilfeseite).
- **Wo eingesetzt:** `HelpLink` auf `/map` (in „Wie wird gezählt?“, beim Lebensweg in „Wie entsteht der Weg?“ und am Admin-Hinweis „Orte zuordnen“), `/admin/data` (Orte zuordnen), `/research/duplicates`, `/ai-access`, `/admin/settings`, `/admin/history`, im Installationshinweis (`InstallHint`), in `ReferencePanel` und `LineLegend`, Zeitgeschichte in der Legende des Zeitstrahls, in der Zeile der Zeitreise und neben „Tempo“ (`MapExplorer`) und im Lebenslauf (`PersonBiography`), im Konfliktkasten von `PersonForm`; `FooterHelpLink` in `app/layout.tsx` (nur angemeldet).
- **Props:** `to` (Schlüssel aus `HELP_LINKS` in `lib/help/links.ts` — nie eine freie Adresse, damit der Test alle Ziele kennt), `label` (Standard „Wie funktioniert das?“), `compact` (nur „?“ im Kreis; Text dann als `sr-only` und Tooltip; Größe, Tippziel und Stelle siehe „Hilfe-Kreis — Regel“ im Gestaltungssystem), `className` (nur für die Reihenfolge in Werkzeugleisten), `testId`. Eine Eigenschaft für „neuer Tab“ gibt es nicht mehr: Das Fenster lässt Eingaben überall stehen.
- **Verhalten:** Bleibt ein echter Link (`next/link`, `href` zur Hilfeseite, `data-testid="help-link"`, `aria-haspopup="dialog"`): Nur der gewöhnliche Klick öffnet das Fenster; ohne JavaScript, mit Strg-, Cmd-, Umschalt- oder mittlerem Klick geht es zur Hilfeseite. `prefetch={false}` — weder Hilfeseite noch Abschnitt werden vorab geladen. Hilfe-Links in der App nie als eigenen `next/link` bauen, sondern über `HelpLink` bzw. `HelpAnchor`. Neue Stellen: Ziel in `HELP_LINKS` ergänzen (Anker aus der Überschrift, siehe `slugify`).
- **Server oder Client:** Client; in Server-Komponenten einsetzbar.
- **Tests:** `e2e/read/help-window.spec.ts`, Fußzeile und Menü in `e2e/read/help.spec.ts`, Ziele in `tests/help.test.ts`.

### components/HelpWindow.tsx

- **Zweck:** Das Hilfe-Fenster: zeigt genau den Abschnitt, auf den ein Hilfe-Link zeigt, über der Seite. Die Seite dahinter bleibt, wie sie ist (Eingaben, Aufgeklapptes, Rollposition).
- **Exporte:** `HelpWindowProvider` (einmal in `app/layout.tsx`, hält die einzige Instanz), `useHelpWindow` (Öffnen; `null` ohne Provider), `isPlainClick`. Benutzt von `HelpLink`/`HelpAnchor`.
- **Inhalt:** erst beim Klick über `GET /api/help/[topic]` geladen (Syntaxbaum, kein HTML), ausgegeben mit `renderHelpBlocks` wie die Hilfeseite. Ein Ziel ohne Anker zeigt das ganze Thema. Während des Ladens „Die Hilfe wird geladen …“; scheitert es, eine kurze Meldung mit Hinweis auf den Link zur Hilfeseite.
- **Verweise im Text:** auf andere Hilfestellen blättern im Fenster weiter, „← Zurück zu „…““ führt zur vorigen Stelle samt Rollposition. Alles, was aus dem Fenster hinausführt (Seiten der App, externe Seiten, „Ganze Hilfeseite öffnen“), öffnet einen neuen Tab — sonst gingen Eingaben dahinter verloren.
- **Verlauf:** Jede Erklärung hat einen eigenen Verlaufseintrag mit derselben Adresse; in `history.state` steht der Weg bis zu ihr (`lib/help/trail.ts`), und das Fenster zeigt, was am aktuellen Eintrag steht.
  - „Zurück“ (Taste, Geste) führt zur vorigen Erklärung, bei der ersten schließt es das Fenster. „← Zurück zu „…““ geht denselben Schritt im Verlauf.
  - „Vor“ zeigt die nächste Erklärung wieder und öffnet dafür auch ein geschlossenes Fenster.
  - „Schließen“, Escape und Klick daneben gehen alle eigenen Einträge auf einmal zurück (`history.go`); das nächste „Zurück“ verlässt die Seite.
  - `history.go` läuft asynchron: Solange ein Schritt unterwegs ist, ändert sich nur die Anzeige; danach gleicht `syncHistory` den Verlauf an. So überholt sich nichts bei schnellem Klicken oder sofortigem Wiederöffnen.
  - Neuladen bei offenem Fenster (auch: dieselbe Adresse erneut aufrufen) öffnet dieselbe Erklärung wieder. Wechselt die App die Seite dahinter, schließt das Fenster; „Zurück“ führt wieder zu der Erklärung.
  - Grenzfall: Lädt Next.js die Seite hinter dem offenen Fenster neu (`router.refresh`), verliert der aktuelle Eintrag seinen Vermerk. Schließen und Blättern stimmen trotzdem; nur ein Neuladen genau dann öffnet das Fenster nicht wieder und lässt „Zurück“ einmal scheinbar wirkungslos.
- **Fokus:** auf „Schließen“, sobald der Text da ist auf der Überschrift (Pfeiltasten rollen); danach zurück auf den Hilfe-Link.
- **Größe:** höchstens 46rem breit, mittig, rollt selbst; auf dem Telefon fast bildschirmfüllend mit fester Höhe. Kopf und Fuß bleiben stehen. Liegt auch über anderen Fenstern (`MergeDialog`, `GedcomExportDialog`) und dem Vollbild des Baums; Escape schließt nur die Hilfe.
- **Server oder Client:** Client. Testkennungen `help-window`, `help-window-page`, `help-window-back`.
- **Tests:** `e2e/read/help-window.spec.ts`, `e2e/write/person-conflict.spec.ts` (Formular mit offenem Konflikt), Abschnitte in `tests/help.test.ts`, Weg und Verlaufsschritte in `tests/help-trail.test.ts`.

### components/ModalDialog.tsx

- **Zweck:** gemeinsames Fenster von `ConfirmDialog` und `HelpWindow`: echtes `<dialog>`, öffnet sich beim Einhängen (`showModal`), Fokus auf `initialFocus`.
- **Verhalten:** Escape und Klick auf den Hintergrund schließen, danach `onClose`. Der Klick muss auf dem Hintergrund beginnen und enden — Markieren über den Rand hinaus schließt nicht. Escape erreicht die Seite dahinter nicht (deren Vollbild bleibt). Größe und Innenabstände gibt `className` vor.
- **Nicht umgestellt:** `MergeDialog`, `GedcomExportDialog` und `WhatsNewDialog` haben ihr eigenes `<dialog>`.
- **Server oder Client:** Client. **Tests:** über die Specs der beiden Fenster.

### components/help-render.ts

- **Zweck:** Gibt den Syntaxbaum der Anwender-Hilfe (`lib/help/markdown.ts`) als React-Elemente aus (`renderHelpBlocks`, `hrefOf`).
- **Wo eingesetzt:** `app/hilfe/[thema]/page.tsx`, `HelpWindow`.
- **Optionen (Hilfe-Fenster):** `link` stellt Verweise anders dar; `baseLevel` (Ebene der Abschnittsüberschrift, die als `<h2>` schon darüber steht) schließt Unterüberschriften daran an und lässt ihre `id` weg, weil die Seite dahinter denselben Anker haben kann. Das Aussehen bleibt gleich.
- **Verhalten:** Ohne JSX (`createElement`), damit Vitest die Ausgabe mit `renderToStaticMarkup` prüfen kann; liegt unter `components/`, damit Tailwind die Klassen findet. Kein `dangerouslySetInnerHTML` — aller Text wird von React maskiert. Hilfe- und App-Links über `next/link`, externe (nur https) mit `target="_blank"` und `rel="noopener noreferrer"`. Überschriften mit `id` (Anker) und `scroll-mt`; `>`-Blöcke als Hinweiskasten (`alert-info` mit Akzentrand); Tabellen in einem eigenen, per Tastatur erreichbaren Scrollrahmen, damit die Seite auf dem Telefon nicht seitlich scrollt; Farben über die Klassen des Gestaltungssystems mit `dark:`-Varianten.
- **Server oder Client:** neutral.
- **Tests:** `tests/help.test.ts` (rohes HTML bleibt Text, gefährliche Links werden Text), `e2e/read/help.spec.ts` (axe hell/dunkel, Telefonbreite).

## Import, Export, Dubletten und Zusammenführen

**Ergänzung (22.11.):** `HISTORY_PARAM`, `isHistoryToken`, `canDeleteToken` (Spiegel von `apiTokenDeletable`), `deleteTokenQuestion(t, owner?)` (fertige Rückfrage für `useConfirm`: Überschrift, Folgen je Status, „Änderungsgeschichte bleibt“, „nicht rückgängig“, „Endgültig löschen“).

### components/GedcomImport.tsx

- **Zweck:** GEDCOM-Import mit Vorschau in den Schritten Datei → Vorschau → Entscheidungen → Ausführen → Ergebnis. Die Vorschau ändert nichts.
- **Wo eingesetzt:** `app/admin/data/page.tsx`, nur bei Recht `data:import`.
- **Props / Exporte:**
  - `GedcomImport({ families })`: `families` ist die Liste der wählbaren Familien (ID und Name).
- **Verhalten:**
  - **Datei:** Erlaubt sind `.ged`, `.gedcom` und `.zip`. Knopf „Vorschau der GEDCOM-Datei“.
  - **Kopf der Vorschau:** Dateiname, Herkunftsprogramm, Version, Zeichensatz und Zahl der Datensätze.
  - **Quell-Baum:** zeigt, ob die Datei als Aktualisierung eines früheren Imports oder als neuer, unabhängiger Baum erkannt wurde. Tragen Personen Kennungen, die schon in einem anderen importierten Baum vorkommen, erscheint eine Warnung. Ein Auswahlfeld legt fest: automatisch erkennen, neuer Baum oder Aktualisierung eines bestimmten Baums. Nach dieser Wahl berechnet der Server die Vorschau neu, und die Einzelentscheidungen werden zurückgesetzt.
  - **Datei passt nicht zum Baum** (`gedcom-mismatch`, Plan-Feld `treeMismatch`, nur bei `warn`): direkt unter der Baumwahl, rot mit `role="alert"`, mit Zahlen, Beispielen (Datei ↔ App), Hilfe-Link `importFalscherBaum` und Pflicht-Kästchen. Es bestätigt nur den Baum, nicht die Personen. Eine neue Baumwahl nimmt das Häkchen zurück.
  - **Bitte entscheiden:** `ImportDoubtful` darunter, sobald es Zweifelsfälle gibt (Plan-Feld `doubtful`). „GEDCOM-Import ausführen“ bleibt gesperrt, bis der Baum bestätigt **und** jede Person entschieden ist; die Gründe stehen unter dem Knopf (`gedcom-blocked`), mit Sprung zur nächsten offenen Entscheidung. Zustand: `suggestions` (verknüpfen) und `different` (andere Person), nie beides für dieselbe Person (`decide`).
  - **Übersicht:** Kacheln je Gruppe (neu, in der Datei geändert, in der App geändert, fehlt in der Datei, nicht übernehmbar, unverändert) und eine Tabelle Art × Gruppe. Die Tabelle steht in einem waagerecht verschiebbaren Bereich mit Fokus und Beschriftung.
  - **Gruppenlisten:** je Gruppe ein `<details>`. „In der App geändert“, „Fehlt in der Datei“ und „Nicht übernehmbar“ sind anfangs offen.
    - Reiter je Art (`role="tablist"`); ab mehr als 20 Einträgen ein Suchfeld.
    - Einträge werden seitenweise zu je 50 nachgeladen („Weitere laden“).
    - „In der App geändert“: eine Vorgabe für alle (App-Version behalten oder Dateiversion übernehmen) und je Eintrag eine Ausnahme.
    - „Fehlt in der Datei“: Einträge einzeln oder alle angezeigten zum Löschen vormerken (mit Rückfrage).
    - Neue Personen mit Vorschlag: kurzer Hinweis „Ähnlich: … — wird neu angelegt, solange du oben nichts anderes wählst“ bzw. „Wird mit … verknüpft“. Gewählt wird im Abschnitt „Zusammenhang mit vorhandenen Daten“ (`ImportLinkSuggestions`).
  - **Zusammenhang mit vorhandenen Daten:** `ImportLinkSuggestions` direkt unter der Baumwahl, vor der Übersicht (siehe dort). Nach einer neuen Baumwahl wird die Auswahl zurückgesetzt.
  - **Familienzuordnung neuer Personen:** keine Familie (dann nur für Administratoren sichtbar), vorhandene Familien (Mehrfachauswahl) oder neue Familie mit Name. Ein Haken lässt Personen ohne Familie, die in der Datei als privat bzw. lebend markiert sind; er ist voreingestellt. Hinweis auf Personen ohne Sterbeangabe, die vor weniger als 100 Jahren geboren sind.
  - **Fotos:** optional jetzt von fremden Servern herunterladen. Lokale Bildpfade werden nie gelesen.
  - **Hinweise:** Vollständigkeit (wie viele Zeilen gedeutet, als Rohdaten erhalten oder verloren sind), Prüfmeldungen, Übernahmehinweise, Lesewarnungen und nicht gedeutete Tags.
  - **Kasten „Was der Import tut“:** fasst die Entscheidungen in Sätzen zusammen, bei Zweifelsfällen deren Stand, bei Vorschlägen auch, wie viele Personen verknüpft werden bzw. dass ohne Wahl alle neu angelegt werden.
  - **Ausführen:**
    - Zuerst werden die Familienangaben geprüft (`familyIssue`): mindestens eine vorhandene Familie bzw. ein Name, den es noch nicht gibt. Fehlt etwas, steht die Meldung am Feld (`family-error`) und das Feld bekommt den Fokus; die Rückfrage erscheint nicht.
    - Danach kommt eine Rückfrage („Import jetzt ausführen?“, Knopf „Import ausführen“). Sie nennt entschiedene Zweifelsfälle und die Zahl der Verknüpfungen und Fotos, die heruntergeladen werden. Sie warnt (rot, `danger`), wenn Einträge gelöscht werden oder die Dateiversion in der App Geändertes ersetzt — jeweils mit Zahl (`countOverwrites`: Vorgabe für alle und Ausnahmen je Eintrag).
    - Antwortet der Server mit `linkIssues` (Nachprüfung der Verknüpfungen, sofort als 409 oder aus dem Hintergrund), zeigt die Komponente sie im Abschnitt „Zusammenhang mit vorhandenen Daten“ bzw. bei Zweifelsfällen unter „Bitte entscheiden“, setzt genau diese Auswahl zurück und scrollt dorthin — es wurde nichts importiert.
    - Dann wird der Import gestartet; der Stand wird einmal je Sekunde abgefragt (`waitForImportJob` in `components/import-job.ts`, gemeinsam mit `ImportHistory`).
    - Wurde der Lauf nach dem Schreiben der Daten unterbrochen (`interrupted`), nennt eine Meldung die offenen Löschungen und Fotos und verweist auf „Nacharbeiten fortsetzen“ im Importverlauf.
  - **Vorschau, Zusatz:** Gibt es Einträge, die an wiedererkannten Personen schon genau gleich vorhanden sind (Plan-Feld `reused`), steht unter der Zahlentabelle „Schon genau gleich an vorhandenen Personen, wird wiederverwendet …“ (`gedcom-reused`); sie zählen in der Gruppe „Schon vorhanden“.
- **Ergebnis:** Zahlen je Art (auch „mit vorhandenen Personen verknüpft“ und „schon vorhanden (wiederverwendet)“), gelöschte Einträge, Fotos; Links „Zum Importverlauf“ (Anker `#importe`) und „Weitere Datei importieren“.
  - **Abbrechen:** verwirft die Vorschau auf dem Server.
  - **Fensterereignisse:** löst `import-finished` aus und hört auf `import-preview-started`. Über dieses Ereignis übernimmt die Komponente eine Vorschau aus `ImportHistory`.
  - **Bedienbarkeit:** Status- und Fehlerzeilen haben `role="status"` bzw. `role="alert"`. Auf dem Telefon ist das Dateifeld mindestens 44 px hoch.
- **Server oder Client:** Client.
- **Ruft auf:**
  - `POST /api/import/gedcom` (Vorschau aus der hochgeladenen Datei)
  - `POST` und `DELETE /api/import/gedcom/[id]` (Baumwahl neu berechnen bzw. Vorschau verwerfen)
  - `GET /api/import/gedcom/[id]/items` (Einträge einer Gruppe, seitenweise)
  - `POST` und `GET /api/import/gedcom/[id]/apply` (Import starten bzw. Stand abfragen)
- **Tests:** `e2e/write/gedcom-import.spec.ts` (Kacheln, Gruppen, Einträge, Familienwahl, App-Version, Vorschlag „unklar“ annehmen, Ergebnis), `e2e/write/import-suggestions.spec.ts` (neuer Ablauf), `e2e/write/import-falscher-baum.spec.ts` (Warnung, Zweifelsfälle, Sperre). Die Logik dahinter prüfen `tests/gedcom-import.db.test.ts`, `tests/import-suggestions.db.test.ts` und die übrigen `tests/gedcom-*.test.ts`.

### components/ImportDoubtful.tsx

- **Zweck:** Abschnitt „Bitte entscheiden“ der GEDCOM-Vorschau: Personen der Datei, unter deren Nummer in der App jemand anderes steht. Jede verlangt eine ausdrückliche Wahl.
- **Wo eingesetzt:** `components/GedcomImport.tsx`, zwischen Baum-Warnung und „Zusammenhang mit vorhandenen Daten“.
- **Props / Exporte:** `ImportDoubtful` (Fälle, Entscheidungen `choices`/`different`, `decide`, `decideRestNew`, `reset`, Abweichungen, `jump` als Zähler für den Sprung); Typen `DoubtfulCases`, `Decide`.
- **Verhalten:**
  - Je Fall eine Tabelle Datei ↔ App (Name mit Link, Geburtsname falls vorhanden, Lebensdaten, Geschlecht); Abweichendes trägt den Text „weicht ab“, nicht nur Farbe. Darunter Auswahlknöpfe: „Dieselbe Person — aktualisieren“ (bei mehreren Personen unter der Nummer je eine), ggf. „Eine andere vorhandene Person — verknüpfen“ (Vorschläge), „Andere Person — neu anlegen“.
  - Nichts ist vorausgewählt. Einziger Sammelknopf ist „Alle als andere Person“; er ändert nur offene Fälle. „Entscheidungen zurücksetzen“ macht alle wieder offen.
  - Nicht wählbar mit Begründung: vorhandene Person gehört schon zu einer anderen Person der Datei oder ist für eine andere gewählt.
  - Statuszeile (`role="status"`) mit entschieden/offen. Ähneln Fälle einer weiteren vorhandenen Person, rät ein Hinweis, diese zuerst zu entscheiden.
  - Seitenweise je 50. Ab sechs Fällen scrollt die Liste in sich (beschrifteter, fokussierbarer Bereich). Der Sprung lädt bei Bedarf nach und setzt den Fokus auf die erste Wahl des Falls.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/import/gedcom/[id]/items` mit `doubtful=1`.
- **Tests:** `e2e/write/import-falscher-baum.spec.ts` (390 und 1440 px, axe, Tastatur).

### components/ImportLinkSuggestions.tsx

- **Zweck:** Abschnitt „Zusammenhang mit vorhandenen Daten“ der GEDCOM-Vorschau: neue Personen der Datei, die vorhandenen Personen ähneln (von Hand erfasst oder aus anderen Importen), mit der Wahl „Neu anlegen“ oder „Mit vorhandener Person verknüpfen“.
- **Wo eingesetzt:** nur in `GedcomImport` (Vorschau), unter der Baumwahl.
- **Props / Exporte:** `ImportLinkSuggestions({ batchId, links, choices, setChoices, doubtful, different, decide, issues, disabled })` — `links` ist die Zusammenfassung des Servers (Personen je Klasse, verglichene Personen, ggf. `skipped`), `choices` ref → vorhandene Person (ohne Eintrag: neu anlegen), `issues` die gemeldeten Abweichungen der Nachprüfung. Typen `SuggestionClass`, `LinkSuggestion`, `LinkSummary`, `LinkIssue`, `CLASSES`, `CLASS_INFO`.
- **Verhalten:**
  - Überschrift prominent „Dieser Import hängt über N Personen mit vorhandenen Daten zusammen“, darunter die Zahlen je Klasse (sicher, sehr wahrscheinlich, wahrscheinlich, unklar), der Hinweis „Standard ist immer „Neu anlegen““ und was Verknüpfen bewirkt; Kontexthilfe `importVorschlaege`. Ohne Treffer: „hängt mit keiner vorhandenen Person zusammen“ mit der Zahl der verglichenen Personen; ausgelassener Abgleich als Warnung mit Grund. Ohne neue Personen erscheint der Abschnitt nicht.
  - Zähler der gewählten Verknüpfungen (`role="status"`) und „Alle Auswahlen aufheben“.
  - Je Klasse ein `<details>`; „sicher“ ist offen, die übrigen eingeklappt. Einträge seitenweise zu 50 (`suggest=<Klasse>`), „Weitere laden“.
  - Je Person ein `<fieldset>` mit Radioknöpfen: „Neu anlegen“ (Standard, auch bei „sicher“) und je Vorschlag „Mit vorhandener Person verknüpfen: Name *Jahr †Jahr“ (Link zur Person in neuem Tab), Klasse, „einzige Verbindung zweier Familien“, Herkunft, Übereinstimmung, Widerspruch, Abweichungen. Eine vorhandene Person, die schon für eine andere Person der Datei gewählt ist, ist dort gesperrt.
  - „Alle sicheren auswählen (N)“ in der Gruppe „sicher“: lädt alle Personen dieser Klasse und wählt je Person ihren sicheren Vorschlag (keine vorhandene Person doppelt, Bestehendes bleibt); jede Wahl bleibt einzeln sichtbar und abwählbar.
  - Ist eine Person zugleich ein Zweifelsfall (`ImportDoubtful`), teilen sich beide Abschnitte die Wahl: „Neu anlegen“ ist hier dann nicht vorausgewählt („noch zu entscheiden“), die Person unter derselben Nummer steht nur dort, und „dieselbe Person“ zählt hier nicht mit.
  - Abweichungen der Nachprüfung als `role="alert"`: Datei-Person ↔ vorhandene Person: Grund.
  - Tippflächen auf dem Telefon mindestens 44 px (Radiozeilen, Knöpfe, Gruppenköpfe).
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/import/gedcom/[id]/items?kind=persons&group=new&suggest=<Klasse>`.
- **Tests:** `e2e/write/import-suggestions.spec.ts` (Zusammenhang, Standard, Sammelknopf, Abwahl, Nachprüfung mit 409, Verknüpfen; 390 px, axe hell und dunkel), `e2e/write/gedcom-import.spec.ts`.

### components/GedcomExportDialog.tsx

- **Zweck:** Knöpfe „GEDCOM“ und „GEDCOM mit Bildern (ZIP)“ mit einem Dialog zur Auswahl vor dem Herunterladen — „Nach Familien“ oder „Ab einer Person“.
- **Wo eingesetzt:** nur in `DataExport`, also auf `/admin/data`.
- **Props:** `overview` (`ExportFamilyOverview` aus `lib/export-selection`): die Familien des Benutzers, Personen je Familienkombination und die Zahl der Personen ohne Familie. Ist dieser Wert `null`, ist die Option „Personen ohne Familie“ nicht möglich. `self` (eigene Person „Das bin ich“, falls gesetzt und sichtbar) belegt „Ab einer Person“ vor; `initialPerson` (Einstieg von der Personenseite über `/admin/data?gedcomPerson=<id>`) öffnet den Dialog gleich „Ab einer Person“ mit dieser Person (Format GEDCOM).
- **Verhalten:**
  - Echtes `<dialog>` mit `showModal`: Der Fokus bleibt im Dialog, Escape schließt, danach kehrt der Fokus zum auslösenden Knopf zurück. Ein Klick auf den abgedunkelten Hintergrund schließt ebenfalls.
  - Titel und Hinweis sind über `aria-labelledby` und `aria-describedby` verbunden.
  - Oben ein Umschalter (zwei Optionsfelder als Segmente, je mindestens 44 px): „Nach Familien“ (Standard) und „Ab einer Person“. Es wird nur der Inhalt der gewählten Art gezeigt.
  - Nach Familien: Kontrollkästchen je Familie mit Personenzahl, dazu „Personen ohne Familie“; Knöpfe „Alle auswählen“ und „Keine auswählen“. Die Zahl rechnet der Browser aus der Übersicht. Bei voller Auswahl erklärt die Live-Zeile, dass derselbe Export wie bisher entsteht; dann wird auch keine Auswahl an die URL gehängt.
  - Ab einer Person: Personenwahl im Muster von `KinshipPersonField` (Suche über `/api/persons?q=`, „mich wählen“, gewählt mit Lebensdaten und „ändern“; Treffer und Auswahl zeigen die Lebensdaten über `personCard`/`lifeSpan`, also „1865 – vor 1939“ und bei Lebenden „* 1956“); Kästchen „Partner“, „Geschwister“, „Partner und Kinder der Geschwister“ (nur mit „Geschwister“ wählbar), „Nachkommen der Person“, „Auch Adoptiv-, Stief- und Pflegeeltern“, je mit erklärendem Halbsatz, alle aus; Feld „Generationen hinauf“ (leer = alle); unter dem Hinweis die Kontexthilfe „Wie funktioniert das?“ (`HelpLink` `gedcomAbPerson` → Anwender-Hilfe „GEDCOM ab einer Person“). Die Zahl holt der Dialog bei jeder Änderung entprellt (250 ms) von `GET /api/export/count` — nur Zahlen, aufgeschlüsselt nach Vorfahren, Nachkommen, Geschwistern, Partnern und Familien der Geschwister.
  - Eine Live-Zeile (`role="status"`, `data-testid="export-count"`) nennt die Personenzahl im Export.
  - Ist nichts ausgewählt (keine Familie bzw. keine Person, ungültige Generationenzahl, Person nicht verfügbar), ist „Herunterladen“ deaktiviert. Sonst ist es ein Link, damit der Browser auch große Dateien selbst herunterlädt.
  - Telefon: Breite und Höhe sind auf den Bildschirm begrenzt, die Liste scrollt, die Tippziele sind mindestens 44 px groß.
  - Was tatsächlich exportiert werden darf, entscheidet der Server — „Ab einer Person“ schickt nur Person und Schalter, keine Liste von Personen.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/export?format=gedcom|gedzip`, bei Teilauswahl mit Auswahlparametern aus `selectionQuery` bzw. `personSelectionParams`; `GET /api/export/count`; `GET /api/persons?q=`.
- **Tests:** `e2e/read/gedcom-export-dialog.spec.ts` (Tastatur, Escape, Fokus, Auswahl, Umschalter, Person, Kästchen, Download, 390 px, Einstieg von der Personenseite); `e2e/write/gedcom-import.spec.ts` (Export nach Import). Die Serverseite prüft `tests/gedcom-export-selection.db.test.ts` und `tests/gedcom-export-person.db.test.ts`.

### components/DataSection.tsx

- **Zweck:** Bausteine der Seite „Daten“: `DataSection` (Abschnitt mit `h2` und einleitendem Satz, `data-testid="data-section-<id>"`) und `FoldedCard` (eingeklappte Karte für selten Gebrauchtes).
- **Wo eingesetzt:** `DataSection` in `app/admin/data/page.tsx`; `FoldedCard` in `GedcomFormatInfo`, `ImportRawData`, `DuplicateEntriesCleanup` und `BackupImport`.
- **Props:** `DataSection`: `id`, `title`, `intro`, `children`. `FoldedCard`: `title`, `hint` (sagt schon zugeklappt, wann man sie braucht), `testId`, `children`, optional `id` (Sprungziel) und `onOpen` (bei jedem Aufklappen).
- **Verhalten:** `FoldedCard` ist ein `<details>` mit `DisclosureIcon` und `h3` in der Zeile, beim ersten Besuch zu; der Zustand wird auf dem Gerät gemerkt (`RememberedFold`, Schlüssel ist die `testId`, erlaubte Werte in `DATA_FOLDS`). Links und Knöpfe gehören in den Inhalt, nicht in die Zeile.
- **Server oder Client:** kein `"use client"`, in beiden Welten nutzbar.
- **Tests:** `e2e/read/data-page.spec.ts`; Helfer `openFold` in `e2e/support/data-page.ts`.

### components/RememberedFold.tsx

- **Zweck:** `RememberedFold` ist ein `<details>`, das sich auf diesem Gerät je angemeldeter Person merkt, ob es offen ist; `RememberedFolds` reicht ihm den vom Server gelesenen Anfangszustand und die Kennung des Benutzers weiter.
- **Wo eingesetzt:** nur Seite „Daten“: `RememberedFolds` in `app/admin/data/page.tsx`, `RememberedFold` in `FoldedCard` und für die Liste nicht ausgeführter Vorschauen in `ImportHistory`. Aufklappbares innerhalb einer Import-Vorschau oder eines Ergebnisses wird nicht gemerkt, es gehört zu genau diesem Lauf.
- **Verhalten:**
  - Cookie `daten-offen` (`lib/open-folds.ts`) mit einem Eintrag je Benutzer, sonst wie die übrigen gemerkten Einstellungen im Browser: Der Server liefert offene Bereiche gleich offen aus, deshalb kein Flackern und keine Abweichung beim Hydrieren.
  - React setzt `open` nur einmal; danach führt der Browser den Zustand, `toggle` schreibt ihn ins Cookie.
  - Beim Einhängen gleicht es vor dem Zeichnen mit dem Cookie ab (beim Zurückblättern kann der Stand vom Server älter sein). Ein Klick vor dem Hydrieren gilt und wird gemerkt.
  - `onOpen` läuft beim Aufklappen und, wenn der Bereich schon offen erscheint.
  - Ohne Cookies klappt alles auf und zu, nur bleibt es nicht gemerkt.
- **Server oder Client:** Client.
- **Tests:** `tests/open-folds.test.ts`, `e2e/read/data-page.spec.ts`.

### components/DataExport.tsx

- **Zweck:** Karten „Sicherung herunterladen“ (eigenes Format: „ZIP mit Bildern“, „Nur JSON“) und „Für andere Stammbaumprogramme“ (GEDCOM-Dialog). Exportiert außerdem `GedcomFormatInfo`: eingeklappte Karte „Aufbau der GEDCOM-Datei“ (`gedcom-format`) im Abschnitt „Für Fachleute“.
- **Wo eingesetzt:** `app/admin/data/page.tsx`, für alle Benutzer.
- **Props:** `gedcomOverview`, `gedcomSelf`, `gedcomPerson` (werden an `GedcomExportDialog` als `overview`, `self`, `initialPerson` weitergereicht).
- **Verhalten:** Auf dem Telefon stehen die Karten untereinander, ab `md` nebeneinander.
- **Server oder Client:** kein `"use client"`; der Dialog darin ist Client.
- **Ruft auf:** die Links auf `/api/export`.
- **Tests:** `e2e/read/export.spec.ts`, `e2e/read/data-page.spec.ts`, `e2e/read/navigation.spec.ts`, `e2e/write/gedcom-import.spec.ts`.

### components/BackupImport.tsx

- **Zweck:** Eingeklappte Karte „Sicherung einspielen“ (`data-testid="backup-import"`): eigene JSON- oder ZIP-Exportdatei wieder einlesen.
- **Wo eingesetzt:** `app/admin/data/page.tsx` im Abschnitt „Für Fachleute“, nur bei Recht `data:import`.
- **Props:** keine.
- **Verhalten:**
  - Eingeklappt, weil selten gebraucht und eine alte Datei neuere Angaben ersetzen kann; der Text sagt das.
  - Ablauf: Datei wählen → „Vorschau der JSON/ZIP-Datei“ → „Import ausführen“ (mit Rückfrage). Text und Rückfrage sagen, dass Fehlendes und Leeres in der Datei nichts ändert. Der Ausführen-Knopf ist erst nach einer Vorschau aktiv und nach dem Import wieder gesperrt.
  - Das Ergebnis zeigt Personen, Beziehungen, Bilder sowie, wenn der Server sie liefert, Lebensereignisse, weitere Namen, Quellen und Belege. Dazu kommen bis zu 8 Warnungen.
  - Sind Personen der Datei inzwischen zusammengeführt, listet ein eigener Block (`data-testid="import-merged"`, scrollt ab 16 rem) alle auf: alter → bleibender Eintrag, was ergänzt wird und was abweicht und bleibt.
  - Hochladen (`components/backup-upload.ts`): in Stücken mit `File.slice`, der Browser hält die Datei nie ganz im Speicher. Der Knopf zeigt „Lade hoch… 42 %“, danach „Prüfe…“ bzw. „Spiele ein…“. Ein Stück wird nach einer kurzen Störung bis zu dreimal wiederholt.
  - Hochgeladen wird einmal, vor der Vorschau; „Import ausführen“ benutzt dieselbe Datei auf dem Server. Eine andere Datei wählen oder die Seite verlassen verwirft sie (und bricht ein laufendes Hochladen ab). Ein schon laufendes Einspielen läuft weiter.
  - Dauert Vorschau oder Einspielen lange, fragt die Karte weiter nach (Antwort 202).
  - Status und Fehler haben die Rollen `status` bzw. `alert`.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/import/upload`, `PUT` und `DELETE /api/import/upload/[id]`, `POST` und `GET /api/import`.
- **Tests:** `e2e/write/import.spec.ts`, `e2e/write/media.spec.ts` (Import mit Bildern), `e2e/read/data-page.spec.ts`.

### components/ImportHistory.tsx

- **Zweck:** Importverlauf. Zeigt ausgeführte Läufe mit Ergebnis und Originaldatei. Darunter stehen zugeklappt die nie ausgeführten GEDCOM-Vorschauen.
- **Wo eingesetzt:** `app/admin/data/page.tsx`, nur bei Recht `data:import`. Abschnitts-Anker `#importe`.
- **Props:** keine. Die Komponente lädt selbst bis zu 50 Läufe.
- **Verhalten:**
  - Je Lauf: Datei, Zeitpunkt, Format, Herkunftssystem, Benutzer, Status, Ergebniszahlen. Hat der Lauf Rohdaten, führt ein Sprunglink (`import-raw-link`) zur Karte „Rohdaten der Importe“ (`ImportRawData`) und klappt sie auf.
  - Aktionen je Lauf:
    - „Nacharbeiten fortsetzen“ (`import-resume`), nur wenn der Lauf nach dem Schreiben der Daten unterbrochen wurde; darüber steht, wie viele Löschungen und Fotos offen sind (`import-follow-up`). Mit Rückfrage; danach Meldung mit Zahlen. Laufen sie gerade noch, steht das statt des Knopfs.
    - „Originaldatei“ herunterladen.
    - „Aus der aufbewahrten Datei neu einlesen“, nur bei ausgeführtem GEDCOM-Lauf. Erzeugt eine neue Vorschau, reicht sie per Fensterereignis an `GedcomImport` weiter und scrollt nach oben.
  - Vorschauen: „Verwerfen“, mit Rückfrage; die aufbewahrte Datei wird dabei gelöscht. Nach 7 Tagen verfallen Vorschauen von selbst (laut Text, die Umsetzung liegt im Server).
  - Lädt neu, sobald das Ereignis `import-finished` oder `import-raw-pruned` kommt.
  - Am Ende des Abschnitts `ImportSources` („Namen der Importe“).
- **Server oder Client:** Client.
- **Ruft auf:**
  - `GET /api/import/batches?limit=50` (Verlauf laden)
  - `POST` und `GET /api/import/gedcom/[id]/apply` (Nacharbeiten fortsetzen, Stand)
  - `POST /api/import/gedcom/[id]/reread` (aus der aufbewahrten Datei neu einlesen)
  - `DELETE /api/import/gedcom/[id]` (Vorschau verwerfen)
  - `GET /api/import/batches/[id]/file` (Originaldatei, als Link)
- **Tests:** `e2e/write/import-nacharbeiten.spec.ts` (Fortsetzen), `e2e/write/gedcom-import.spec.ts` (`import-entry`, `import-preview-entry`, Verwerfen). Das Neu-Einlesen prüft nur die Serverseite: `tests/import-sources.db.test.ts`. `e2e/read/data-page.spec.ts` prüft nur, dass alle Knöpfe da sind.

### components/ImportRawData.tsx

- **Zweck:** Eingeklappte Karte „Rohdaten der Importe“ (`import-raw`, Sprungziel `#rohdaten`): Rohdaten aller ausgeführten Läufe gesammelt.
- **Wo eingesetzt:** `app/admin/data/page.tsx` im Abschnitt „Für Fachleute“, nur bei Recht `data:import`.
- **Props:** keine.
- **Verhalten:**
  - Je Lauf eine Zeile (`import-raw-entry`): vergebener Name des Imports (ohne eigenen Namen der Dateiname), Datei, Zeitpunkt, Zahl der Rohdatensätze, davon überholte.
  - „Überholte Rohdaten entfernen“ nur bei Läufen mit überholten, mit Rückfrage; danach Meldung mit der Zahl und Ereignis `import-raw-pruned`.
  - Lädt erst, wenn die Karte zum ersten Mal offen ist, und neu bei `import-finished` und `import-renamed` (von `ImportSources`).
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/import/batches?limit=50`, `GET /api/import/sources` (Namen; scheitert das, bleibt der Dateiname), `POST /api/import/batches/prune`.
- **Tests:** `e2e/read/data-page.spec.ts`, `e2e/write/gedcom-import.spec.ts` (überholte Rohdaten entfernen).

### components/import-batches.ts

- **Zweck:** Gemeinsames von `ImportHistory` und `ImportRawData`: Typ `ImportBatchEntry`, Laden der letzten 50 Läufe (`fetchImportBatches`), `isExecutedBatch` (welche Läufe zählen, ohne offene und gescheiterte GEDCOM-Vorschauen), `batchTime`, Namen der Fensterereignisse und das Sprungziel.

### components/DuplicateEntriesCleanup.tsx

- **Zweck:** Admin-Aktion „Doppelte Einträge zusammenlegen“: Ereignisse, Quellen und Belege, die ältere Importe an derselben Person doppelt angelegt haben, finden und — nur angekreuzt — zusammenlegen (Dienst `lib/services/import-cleanup.ts`, Regeln `lib/import-equality.ts`).
- **Wo eingesetzt:** `app/admin/data/page.tsx` im Abschnitt „Für Fachleute“, nur bei Recht `data:import`; eingeklappte Karte (`FoldedCard`).
- **Props:** keine.
- **Verhalten:**
  - „Doppelte Einträge suchen“ lädt die Vorschau: je Art Zahl der doppelten Einträge und Gruppen, bis zu 10 Beispiele („Bezeichnung (n×)“). Ohne Fund: „Keine doppelten Einträge gefunden.“
  - Je Art ein Kästchen, nichts vorausgewählt; Arten ohne Fund gesperrt. „Zusammenlegen“ erst mit mindestens einem Häkchen, mit Rückfrage. Danach Meldung „Zusammengelegt: …“ und die Vorschau verschwindet (neu suchen zeigt den neuen Stand). Hat sich ein Eintrag während des Zusammenlegens geändert, nennt ein zweiter Kasten die ausgelassenen Gruppen je Art, jede mit Bezeichnung in einer aufklappbaren Liste (`skipped` des Dienstes).
  - Kontexthilfe „?“ → `/hilfe/import-und-export#doppelte-eintraege-zusammenlegen` (`doppelteEintraege`).
- **Server oder Client:** Client.
- **Ruft auf:** `GET` und `POST /api/import/duplicates`.
- **Tests:** Dienst: `tests/import-dubletten.db.test.ts`. Oberfläche: `e2e/write/gedcom-import.spec.ts` (Suchen, nichts vorausgewählt), `e2e/read/data-page.spec.ts` (erreichbar) (testIds `duplicate-cleanup`, `duplicate-cleanup-search`, `duplicate-cleanup-preview`, `duplicate-cleanup-<art>`, `duplicate-cleanup-apply`, `duplicate-cleanup-result`, `duplicate-cleanup-skipped`, `duplicate-cleanup-none`).

### components/ImportSources.tsx

- **Zweck:** „Namen der Importe“: je Import (Quell-Baum; mehrere Läufe zählen als einer) Chip mit Buchstabe und Farbe, Anzeigename bzw. Standardname „(noch kein eigener Name)“, Datei, Zahl der Personen und Läufe, erster/letzter Import — und „Umbenennen“.
- **Wo eingesetzt:** in `ImportHistory` (`app/admin/data/page.tsx`, nur Administratoren). Ohne Importe erscheint nichts.
- **Props:** keine; lädt selbst, neu beim Ereignis `import-finished`.
- **Verhalten:** Umbenennen öffnet ein Eingabefeld in der Zeile (höchstens 60 Zeichen, Platzhalter = Standardname); leer speichern stellt den Standardnamen wieder her. Erfolg als `status` („Import A heißt jetzt „…“.“), Fehler (z.B. Name schon vergeben) als `alert`. Buchstabe und Farbe ändern sich nie. Nach dem Umbenennen meldet das Ereignis `import-renamed` den neuen Namen an `ImportRawData`.
- **Server oder Client:** Client.
- **Ruft auf:** `GET` und `PATCH /api/import/sources`.
- **Tests:** `e2e/write/origin.spec.ts` (Umbenennen, Buchstabe und Farbe bleiben, Bearbeiter → 403). Dienst: `tests/origin.db.test.ts`.

### components/ConnectImports.tsx

- **Zweck:** Importe verbinden. Findet Personen, die in mehreren Importen (oder doppelt in einem) vorkommen, und führt sie gesammelt zusammen. Ablauf: Auswahl → Abgleich → Liste nach Klassen → gemeinsame Vorschau → Zusammenführen im Hintergrund → Ergebnis mit Folge-Abgleich.
- **Wo eingesetzt:** `app/research/connect/page.tsx`. Nicht-Administratoren bekommen dort `notFound`.
- **Props:** keine. Die Komponente lädt Gruppen und den letzten Lauf selbst.
- **Verhalten:**
  - Auswahl der Importe; anfangs sind alle angehakt. Option „Doppelte innerhalb eines Imports suchen“.
  - Ein laufender Abgleich, eine Vorschau oder ein Zusammenführen wird alle 1,5 s abgefragt, mit Fortschrittsanzeige. Ein unterbrochener Lauf (etwa durch einen Neustart der App) bietet „Fortsetzen“.
  - Zusammenfassung: Familienverbände vorher und nachher, Zahl je Klasse, Zahl der ausgewählten Paare, Verbindungspersonen je Import-Paar. Ein Hinweis erklärt: Eine Verbindung, die als einzige zwei Familien verbindet, gilt nie als „sicher“.
  - Filter als Knöpfe mit `aria-pressed`: Verbindungspersonen, sicher, sehr wahrscheinlich, wahrscheinlich, unklar. Je Filter steht ein Erklärtext darunter.
  - Seiten zu je 50 Paaren. „Alle auf dieser Seite auswählen“ bzw. „abwählen“.
  - Je Paar: Kontrollkästchen, Klassen- und Brücken-Abzeichen, beide Personen als Links, Begründungssatz (`evidenceSentence`), Widersprüche, „Vergleich ansehen“ (öffnet `MergeView`) und „Kein Duplikat“.
  - „Gemeinsame Vorschau“: was umzieht, zusammenfällt oder blockiert ist, und eine Warnung, wenn danach mehr Personen für weitere Familien sichtbar werden.
  - „Jetzt zusammenführen“ mit Rückfrage. Passt ein ausgewähltes Paar nach den heutigen Daten nicht mehr, lehnt der Server ab; die Meldung nennt die Paare und bittet, neu abzugleichen. Danach Ergebnis und gegebenenfalls ein Knopf zum Folge-Abgleich.
  - Der Lauf-Bereich ist `aria-live="polite"`. Auf dem Telefon haben die Personen-Links größere Tippziele.
  - Importe heißen in der Auswahl „Import A · Name · 3 Personen“ (Bezeichnung aus `loadImportDirectory`). Name und Personenzahl bilden einen Textblock, die Zahl bricht nie in sich um; das Kontrollkästchen steht oben an der ersten Zeile. Ist ein Zusammenführen fertig, löst die Komponente das Fenster-Ereignis `origin-changed` aus, damit `OriginOverview` neu lädt.
- **Server oder Client:** Client.
- **Ruft auf:**
  - `GET` und `POST /api/connect` (Gruppen und Läufe laden bzw. Abgleich starten)
  - `GET /api/connect/[id]` (Lauf laden, mit Filter und Seite)
  - `POST /api/connect/[id]` mit Aktion `decide`, `preview` oder `apply`
- **Tests:** `e2e/write/connect.spec.ts` (Start, Zusammenfassung, Vorschau, Anwenden, Folge-Abgleich). Die Logik prüfen `tests/import-linking.test.ts` und `tests/import-linking.db.test.ts`. Das Fortsetzen eines unterbrochenen Laufs (`connect-interrupted`) ist in e2e nicht abgedeckt.

### components/OriginOverview.tsx

- **Zweck:** Übersicht „Importe und ihre Verbindungen“ oben auf „Importe verbinden“: jeder Import (und „von Hand erfasst“) als Kreis, Fläche nach Zahl der Personen; je Import-Paar eine Linie mit der Zahl der Verbindungspersonen (Personen, die schon in beiden vorkommen). Ohne Linie hängen zwei Importe noch nicht zusammen.
- **Wo eingesetzt:** `app/research/connect/page.tsx` (nur Administratoren), über `ConnectImports`.
- **Props:** keine; lädt selbst.
- **Verhalten:** Das Bild (SVG, Kreise auf einer Ellipse) ist nur Veranschaulichung. Es wird in der Breite seines Platzes gezeichnet (gemessen per `ResizeObserver`, 300–520 Einheiten), nicht verkleinert — so bleiben Beschriftungen auch bei 390 px lesbar groß. Namen stehen in bis zu zwei Zeilen (`labelLines`: nach Wörtern und nach Bindestrichen umbrochen, Rest mit „…“); bei schmaler Breite stehen die Namen der oberen Kreise über ihnen, damit sie nicht in die Linien nach unten laufen. Das Bild mit zusammenfassendem `aria-label`; dieselben Angaben stehen darunter als zwei Tabellen (Importe mit Personenzahl, Paare mit Verbindungspersonen). Lädt neu beim Ereignis `origin-changed`. Ohne Personen: „Noch keine Personen.“
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/origin/overview`.
- **Tests:** `e2e/write/origin.spec.ts` (Kreise, Kante mit Zahl, Tabellen, Telefonbreite). Beschriftung: `tests/origin-overview.test.ts` (`labelLines`). Dienst: `tests/origin.db.test.ts`.

### components/DuplicateBanner.tsx

- **Zweck:** Hinweis oben auf der Personenseite auf mögliche Dubletten dieser Person. Führt selbst nichts zusammen.
- **Wo eingesetzt:** `app/people/[id]/page.tsx`.
- **Props:** `personId`; `duplicates` (Gesamtzahl und angezeigte Einträge aus `listDuplicatesOfPerson`; wer was sehen darf, entscheidet der Dienst).
- **Verhalten:**
  - Gibt es keine Dubletten, erscheint nichts.
  - Je Kandidat: Name (mit Geburtsname), Lebensdaten, Herkunft, Sicherheitsstufe und der Link „Vergleichen“. Der Link öffnet die Vergleichsseite für genau dieses Paar; der Screenreader hört dazu den Namen.
  - Gibt es mehr Kandidaten als angezeigt, verweist der Hinweis auf „Mögliche Dubletten“.
  - Liegt zu einem Paar eine KI-Einschätzung vor, steht dezent „KI-Einschätzung: …“ (mit „(veraltet)“) dabei — nur Urteil, keine Begründung; an Klasse und Reihenfolge ändert sie nichts.
  - Ausgezeichnet als `<aside>` mit Überschrift.
  - Rechts neben der Überschrift Kontexthilfe „Was bedeuten „sicher“ und „wahrscheinlich“?“ (Ziel aus `HELP_LINKS.dublettenKlassen`); in der Schriftfarbe des Hinweises statt der Akzentfarbe, wegen des Kontrasts auf dem Messing-Hintergrund.
- **Server oder Client:** Server (kein `"use client"`).
- **Ruft auf:** nichts. Nur Links.
- **Tests:** `e2e/read/duplicate-banner.spec.ts` und `e2e/write/duplicate-banner.spec.ts`, KI-Einschätzung in `e2e/write/duplicate-review.spec.ts`. Den Dienst prüft `tests/person-duplicates.db.test.ts`.

### components/DuplicateList.tsx

- **Zweck:** Liste möglicher Dubletten mit Aktionen: Zusammenführen über den Vergleich, „Kein Duplikat“ und Sammel-Zusammenführen für die Klasse „sicher“.
- **Wo eingesetzt:** `app/research/duplicates/page.tsx` (mit Leertext) und `app/research/page.tsx` (Vorschau auf der Recherche-Übersicht).
- **Props:** `items` (Kandidaten mit Klasse, Ähnlichkeit, Gründen, Widersprüchen und `canMerge`), `emptyText` (optional).
- **Verhalten:**
  - Je Paar: Abzeichen für Klasse und Ähnlichkeit in Prozent, gegebenenfalls „zwei Importe“; beide Personen als Links; Gründe und Widersprüche.
  - Jede Person hat ein eigenes umrandetes Feld: Name, darunter ihre Lebensdaten (sonst „keine Lebensdaten“). Namen brechen um und werden nie gekürzt. Ab 640 px Fensterbreite stehen die Felder nebeneinander, auf dem Telefon untereinander.
  - Die Paare stehen im fließenden Raster `cols-entry` (Spalten ab 32rem, `app/globals.css`): bei viel Platz mehrere nebeneinander, zeilenweise in der Reihenfolge der Liste; auf dem Telefon eines unter dem anderen.
  - Darf der Benutzer zusammenführen: „Zusammenführen …“ (Link zum Vergleich) und „Kein Duplikat“. „Kein Duplikat“ blendet das Paar dauerhaft aus und lädt die Seite neu.
  - Nur sichere, zusammenführbare Paare haben ein Kontrollkästchen. Darüber stehen „Alle sicheren auf dieser Seite auswählen“ und „Ausgewählte zusammenführen …“.
  - Die gemeinsame Vorschau nennt je Paar „bleibt / geht darin auf“ und den Zustand: bereit, erst nach den Eltern oder blockiert. Übersprungene Paare und die Summen (umziehende Beziehungen, Ereignisse, Belege, Bilder, zusätzliche Familienzugehörigkeiten) stehen dabei.
  - Es folgt keine weitere Rückfrage. Der Knopf „N Paare zusammenführen“ ist die Bestätigung.
  - Das Ergebnis steht in einer Erfolgszeile (`role="status"`). Fehler haben `role="alert"`.
  - **KI-Einschätzung** (falls vorhanden, nur für Benutzer, die beide bearbeiten dürfen): Kasten am Paar mit Urteil, „veraltet“, über wessen KI-Zugang und mit welchem Schlüssel, Zeitpunkt, Begründung, ggf. „Vorschlag der KI: Es bleibt …“ und einem Satz, dass sie nur ein Hinweis ist. Sie wählt nie etwas vor: Kontrollkästchen hängen allein an der Klasse „sicher“, der Vergleichslink bleibt gleich. Bei einem aktuellen KI-Urteil „kein Duplikat“ gibt es „Als „kein Duplikat“ übernehmen“ — derselbe Aufruf wie „Kein Duplikat“; erst der Mensch blendet aus.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/duplicates/dismiss` („Kein Duplikat“, auch „übernehmen“); `POST /api/persons/merge/bulk`, erst mit `dryRun` für die Vorschau, dann zum Ausführen.
- **Tests:** `e2e/write/merge.spec.ts` (`dup-item`, `dup-merge`, `dup-dismiss`, Sammel-Zusammenführen), `e2e/write/duplicate-review.spec.ts` (`dup-review`, `dup-review-stale`, `dup-review-adopt`, Filter). Die Logik prüfen `tests/duplicates.test.ts`, `tests/merge.db.test.ts` und `tests/merge-rules.test.ts`.

### components/MergeView.tsx

- **Zweck:** Vergleich zweier Personen vor dem Zusammenführen. Beide Seiten stehen nebeneinander, Abweichungen sind markiert und je Feld wählbar. Darunter steht in ganzen Sätzen, was geschieht, und erst danach stehen die Knöpfe.
- **Wo eingesetzt:** `app/people/merge/page.tsx`. Die Seite setzt `key` aus beiden IDs, sodass ein neues Paar neu aufgebaut wird.
- **Props:** `keepId` (bleibt), `otherId` (geht darin auf).
- **Verhalten:**
  - Jede Änderung einer Wahl holt die Vorschau neu vom Server. Eine Laufnummer verwirft verspätete Antworten.
  - Reihenfolge: Personenkarten, Sperren, Auswahl der Angaben, „Was dabei passiert“, gegebenenfalls „Erst die Eltern“, Knöpfe. Wer zusammenführt, soll die Unterschiede gesehen haben, bevor er den Knopf erreicht. Ist gesperrt, steht neben dem Knopf ein Verweis auf den Grund oben.
  - Personenkarten „Bleibt“ und „Geht darin auf“ mit Lebensdaten, Eltern, Partnern, Kindern, Familien, Importen und Zählern (Einzahl/Mehrzahl aus `lib/merge-labels.ts`).
  - „⇄ Seiten tauschen“ ersetzt die URL; es wird kein innerer Zustand getauscht.
  - Blockaden stehen in einer Fehlerbox (`role="alert"`), gegebenenfalls mit Links zum Zusammenführen der Eltern zuerst. Ist das Paar als „kein Duplikat“ markiert, nennt die Sperre beide Personen; „Markierung „kein Duplikat“ aufheben …“ (mit Rückfrage) hebt sie auf und lädt die Vorschau neu, daneben ein Link zur Hilfe.
  - „Erst die Eltern, dann dieses Paar zusammenführen …“ erscheint in der Fehlerbox nur, wenn nichts anderes im Weg steht als doppelt erfasste Eltern, die sich alle zuordnen lassen (`resolvable` der Sperre). Der Knopf holt die Vorschau jedes Elternpaars und zeigt sie: wer bleibt, wer darin aufgeht, was dabei geschieht, Link „Einzeln vergleichen“. Erst „Eltern und dieses Paar zusammenführen“ (mit Rückfrage) führt aus — in einem Aufruf, mit dem Stand aller Vorschauen. Jede neue Vorschau des Paars schließt den Abschnitt wieder. Beim Öffnen springt der Fokus auf seine Überschrift, weil er unter der Auswahl steht.
  - „Angaben einzeln ansehen und wählen“ ist ein eigens gesteuertes `<details>`: aufgeklappt, sobald eine Angabe oder die Art einer gemeinsamen Beziehung abweicht, sonst eingeklappt; von Hand auf- und zuklappen gilt danach. Je Feld gibt es Optionsfelder (bleibt, andere, gegebenenfalls „beide behalten“) und eine Begründung. Abweichende Felder sind farbig hinterlegt und tragen sichtbar das Abzeichen „weicht ab“. Über den Spalten stehen „Bleibt“ und „Geht darin auf“.
  - Für Beziehungen, die beide Personen haben, wählt man die Art (leiblich, Adoption usw.).
  - „Zusammenführen“ mit Rückfrage. Der Server bekommt den Token der Vorschau mit. Bei 409 (zwischenzeitlich geändert) wird die Vorschau neu geladen.
  - Das Ergebnis zeigt Sätze und Links „Zur Person“ und „Weitere Dubletten prüfen“, nach „Erst die Eltern“ auch die dabei zusammengeführten Elternteile, und darunter `FollowUpDuplicates` für die bleibende Person (und diese Elternteile).
  - Auf dem Telefon stehen die Spalten untereinander; die Seitenbeschriftung „Bleibt“ bzw. „Andere“ erscheint dann sichtbar.
  - Der Bereich trägt `aria-busy`, solange geladen wird.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/persons/merge/preview` (auch je Elternpaar), `POST /api/persons/merge` (gegebenenfalls mit `parentsFirst`), `DELETE /api/duplicates/dismiss` (Markierung aufheben).
- **Tests:** `e2e/write/merge.spec.ts` (Auswahl offen und vor dem Knopf, Tauschen, Felder, Blockaden mit Eltern-Link, „kein Duplikat“ aufheben, Ausführen); `e2e/write/merge-comfort.spec.ts` (Eltern zuerst, Folgedubletten); `e2e/read/duplicate-banner.spec.ts` und `e2e/write/duplicate-banner.spec.ts` (Weg vom Hinweis zum Vergleich). Zählwörter: `tests/merge-labels.test.ts`. Die Logik prüfen `tests/merge.db.test.ts` und `tests/merge-rules.test.ts`.

### components/MergeDialog.tsx

- **Zweck:** Knopf „Zusammenführen …“ im Kopf der Personenseite mit Dialog: zuerst die möglichen Dubletten dieser Person, darunter die freie Personensuche.
- **Wo eingesetzt:** `app/people/[id]/page.tsx`, neben „Im Stammbaum zeigen“; nur für Bearbeiter.
- **Props:** `personId` (bleibt), `personName`.
- **Verhalten:**
  - Echtes `<dialog>` (`showModal`): Fokus bleibt im Dialog, Escape und ein Klick auf den Hintergrund schließen, danach kehrt der Fokus zum Knopf zurück.
  - Die Kandidaten werden erst beim Öffnen geladen: Name, Lebensdaten, Herkunft, Klasse (alle drei, auch „unklar“), Begründungssatz, die KI-Einschätzung des Paars, falls vorhanden („KI-Einschätzung: …“, mit „(veraltet)“ — nur das Urteil, es ändert weder Klasse noch Reihenfolge), Widersprüche und „Vergleichen“. Eingetragene Vorfahren und Nachkommen sind nie darunter (Regel des Dienstes); ohne Kandidaten steht das dort.
  - Darunter `PersonPicker` mit „Vergleichen“ (erst aktiv, wenn eine Person gewählt ist).
  - Der Dialog führt selbst nichts zusammen: Jede Wahl öffnet `/people/merge?keep=<diese>&other=…`; dort lassen sich die Seiten tauschen.
  - Der Dialog steht oben statt mittig und schneidet nicht ab, damit die Vorschlagsliste der Suche über seinen Rand hinaus aufklappen kann.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/persons/[id]/duplicates`; die freie Suche über `PersonPicker`.
- **Tests:** `e2e/write/merge-comfort.spec.ts` (Kandidaten, Suche, Escape, ohne Kandidaten), `e2e/write/merge.spec.ts` (`merge-open`, `merge-compare`; Betrachter ohne Knopf), KI-Einschätzung im Dialog in `e2e/write/duplicate-review.spec.ts`.

### components/FollowUpDuplicates.tsx

- **Zweck:** Folgedubletten auf der Ergebnisseite nach einem Zusammenführen: Eltern, Partner und Kinder der bleibenden Person, die jetzt selbst doppelt aussehen.
- **Wo eingesetzt:** `components/MergeView.tsx` (Ergebnis).
- **Props:** `personIds` (bleibende Person, gegebenenfalls dazu die im selben Schritt zusammengeführten Elternteile).
- **Verhalten:**
  - Ohne Folgedubletten erscheint der Abschnitt gar nicht.
  - Je Paar: Klasse, beide Personen mit Lebensdaten als Links, über wen gefunden („Beide als Eltern von …“), Begründungssatz, Widersprüche, „Vergleichen“ (öffnet den Vergleich dieses Paars).
  - Nichts ist angekreuzt oder vorausgewählt. Gibt es „sichere“ Paare: „Alle sicheren Folgedubletten zusammenführen … (N)“ zeigt zuerst die gemeinsame Vorschau des Sammel-Zusammenführens; erst deren Knopf führt aus. „Wahrscheinlich“ und „unklar“ gehen nie mit.
  - Danach wird neu gesucht — auch bei den dabei bleibenden Personen, deren Eltern nun ebenfalls doppelt sein können.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/persons/merge/followups`; `POST /api/persons/merge/bulk` (erst `dryRun`, dann Ausführen).
- **Tests:** `e2e/write/merge-comfort.spec.ts`; Dienst: `tests/merge-followups.db.test.ts`.

### components/ChangeSetList.tsx

- **Zweck:** Übersicht der Änderungspakete. Jede Zeile lässt sich bis zum einzelnen Feld aufklappen.
- **Wo eingesetzt:** `app/admin/changes/page.tsx`.
- **Exporte / Props:**
  - `ChangeSetList({ sets, filterQuery })`: `sets` sind die Pakete; den Zeitpunkt zeigt `LocalTime` in der Zeitzone des Betrachters. `filterQuery` ist der Suchteil der aktiven Filter.
  - Typ `ChangeSetRowData`.
- **Verhalten:**
  - Je Paket: Titel, Zeitpunkt (`<time>`), Benutzer, Kanal-Abzeichen, Zusammenfassung bzw. Zahl der Änderungen.
  - „Einzelheiten“ (`aria-expanded`, `aria-controls`) lädt die Einträge beim ersten Öffnen nach, seitenweise per Cursor („Weitere Einträge laden“). Die Einträge zeigt `ChangeEntryList`.
  - Der Knopf trägt für Screenreader den Pakettitel. Lange Titel brechen um.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/changes/[key]`, mit den Filtern und gegebenenfalls `cursor`.
- **Tests:** `e2e/write/changelog.spec.ts`. Die Paketbildung prüfen `tests/changelog.test.ts` und `tests/changelog.db.test.ts`.

### components/ChangeEntryList.tsx

- **Zweck:** Darstellung einzelner Einträge des Änderungsverlaufs: Zeitpunkt, Benutzer, Kanal, Paket, Beschreibung, Notiz und je Feld vorher → nachher.
- **Wo eingesetzt:** in `ChangeSetList` (Admin-Übersicht) und `PersonChanges` (Verlauf auf der Personenseite). Keine Seite importiert die Datei direkt.
- **Exporte / Props:**
  - `ChangeEntryList({ entries, showChangeSet = true })`. In der Paketübersicht wird der Pakettitel ausgeblendet.
  - `ChannelBadge({ channel, tokenName })` zeigt „App“ oder „KI über MCP“, gegebenenfalls mit Schlüsselname.
- **Verhalten:**
  - Werte als Definitionsliste. Der alte Wert ist durchgestrichen (`<del>`), der neue eingefügt (`<ins>`). Für Screenreader stehen „vorher:“ und „nachher:“ dabei; der Pfeil ist ausgeblendet.
  - Beim Anlegen erscheint nur der neue Wert, beim Löschen nur der alte. Fehlt der alte Wert, steht der Hinweis „vorheriger Wert nicht erfasst“. Leere Werte erscheinen als „leer“.
  - Lange Werte brechen um; auf dem Telefon gibt es keinen waagerechten Überlauf.
  - Einträge mit `fromMerged` (nur im Personenverlauf: Eintrag einer Person, die in dieser aufgegangen ist) tragen das Abzeichen „aus zusammengeführtem Eintrag“ (`change-entry-merged`).
- **Server oder Client:** Client (`"use client"`; enthält aber keine Zustände oder Effekte).
- **Ruft auf:** `LocalTime` für den Zeitpunkt (Zeitzone des Betrachters).
- **Tests:** `e2e/write/changelog.spec.ts` (`change-entry`, Kanal „KI über MCP“).

## Verwaltung und KI-Zugang

### components/UserAdmin.tsx

- **Zweck:** Benutzerverwaltung: einladen (in einem Schritt mit Familienrechten und Person), Rolle und Status ändern, sperren, löschen, E-Mail korrigieren, Bezugsperson zuordnen, KI-Zugang vergeben und Schlüssel anderer Benutzer einsehen bzw. widerrufen.
- **Wo eingesetzt:** `app/admin/users/page.tsx`. Laut Navigation im Layout nur mit Recht `user:manage` erreichbar.
- **Props:**
  - `users`: je Benutzer E-Mail, Name, Rolle, Status, letzte Anmeldung, KI-Recht, Zahl aktiver Schlüssel, Familienrechte (`families`: Name und Rolle), `neverSignedIn`, `lastAdmin` und eigene Person (`PickerPerson` mit Lebensdaten, für die Anzeige im Auswahlfeld).
  - `currentUserId`.
  - `families` (alle Familien, für das Einladen), `canManageFamilies`.
- **Darstellung:** je Benutzer eine Karte (`data-testid="user-row"`, `data-email`) im fließenden Raster `cols-user` (Spalten ab 24rem, `auto-fit`: wenige Karten füllen die Zeile) — keine Tabelle, auch auf dem Telefon kein seitliches Verschieben. Kopf: `UserIdentity` (Anzeigename, E-Mail darunter, „(du)“) und Status-Abzeichen. Darunter Rolle und KI-Zugang als beschriftete Auswahlfelder (`cols-field`), dann eine Liste „Familien“ (Kurzübersicht mit Link „ändern“ nach `/admin/families#zugriff-<id>`; Administratoren „alle“), „Person“, „Anmeldung“ (letzte Anmeldung über `LocalTime`), „Schlüssel“. Aufgeklappte Formulare (Person, E-Mail) und die Schlüsselliste stehen in der Karte; mit offener Schlüsselliste spannt die Karte die ganze Zeile (`col-span-full`), damit die Tabelle Platz hat.
- **Verhalten:**
  - **Einladen:** Knopf „Benutzer einladen“ klappt ein Formular auf: E-Mail, Anzeigename (freiwillig), Rolle, je Familie „kein Zugriff“/„lesen“/„bearbeiten“ (nur mit `canManageFamilies`; bei Rolle Administrator ausgeblendet, es wird dann nichts mitgeschickt) und optional die Person im Stammbaum. Ein Aufruf `POST /api/users` legt alles in einer Transaktion an. Nach Erfolg schließt das Formular und wird geleert.
  - **Rolle:** per Auswahlfeld, das sofort speichert. Beim eigenen Zugang ist es gesperrt.
  - **Aktionen am Kartenende:** links „E-Mail ändern“ (nur nie angemeldet) und „Sperren“/„Entsperren“ als Knöpfe, rechts abgesetzt „Löschen …“ (`btn-danger`) — nie zwei Textlinks nebeneinander. Tippflächen auf dem Telefon mindestens 44 px (`.btn`).
  - **Sperren:** Rückfrage („Zugang sperren?“: Anmeldung endet sofort, Rolle, Familien, Person und Schlüssel bleiben, Entsperren macht es rückgängig). Entsperren ohne Rückfrage.
  - **Löschen:** Rückfrage mit den Listen „Gelöscht werden“ (Zugang, Familienzuordnungen, KI-Schlüssel, Sitzungen und verknüpfte Konten, Favoriten und Geräte für Benachrichtigungen — `onDelete: Cascade`) und „Erhalten bleiben“ (Personen samt zugeordneter Person; Protokoll, Bilder, Quellen, Importläufe ohne Verweis — `SetNull`) sowie dem Hinweis, lieber zu sperren. Bestätigen mit „Endgültig löschen“, der Fokus liegt zuerst auf „Abbrechen“. Für den eigenen Zugang und den letzten aktiven Admin ist der Knopf gesperrt; der sichtbare Grund ist mit `aria-describedby` verbunden.
  - **E-Mail ändern:** nur, solange sich der Benutzer nie angemeldet hat. Öffnet ein Formular in der Karte.
  - **Person zuordnen, ändern oder aufheben:** setzt die Bezugsperson für den Verwandtschaftsgrad.
  - **KI-Zugang:** Auswahl „kein Zugang“, „lesen“ oder „lesen und schreiben“. Entziehen fragt nach und nennt dabei die Zahl der betroffenen Schlüssel. Die Erfolgsmeldung erklärt, wie ein Herabsetzen auf vorhandene Schlüssel wirkt.
  - **„Schlüssel: N aktiv“** klappt die Schlüssel des Benutzers auf; dort lassen sie sich widerrufen (mit Rückfrage). Die Liste wird nach Änderungen neu geladen.
  - Meldungen stehen in einem `aria-live`-Bereich. Jede Aktion sperrt alle Knöpfe, bis sie fertig ist.
- **Server oder Client:** Client.
- **Ruft auf:**
  - `POST /api/users` (einladen, mit `families` und `personId`)
  - `PATCH /api/users/[id]` (Rolle, Status, E-Mail, `personId`)
  - `DELETE /api/users/[id]` (löschen)
  - `PUT /api/users/[id]/ai-access` (KI-Zugang)
  - `GET /api/ai-tokens?all=1&userId=…` (Schlüssel eines Benutzers)
  - `DELETE /api/ai-tokens/[id]` (Schlüssel widerrufen)
- **Tests:** `e2e/write/admin.spec.ts` (einladen auch mit Familien und Person, Rolle, sperren, löschen mit Rückfrage, E-Mail korrigieren, `user-delete-why`); `e2e/write/ai-access.spec.ts` (KI-Recht, Schlüsselliste); `e2e/write/reference.spec.ts` (Person zuordnen); `e2e/read/mobile.spec.ts` (Telefonbreite: kein Seitwärts-Scrollen, Tippflächen).

**Ergänzung (22.11.):** In der aufgeklappten Schlüsselliste eines Benutzers Verlauf-Schalter (ein gemeinsamer für alle Listen, `?verlauf=1`) und „löschen“ mit Rückfrage „… von <E-Mail> endgültig löschen?“; danach wird die Liste neu geladen.

### components/FamilyAdmin.tsx

- **Zweck:** Familien anlegen und löschen; Zugriffsrechte je Benutzer und Familie festlegen.
- **Wo eingesetzt:** `app/admin/families/page.tsx`. Laut Navigation nur mit Recht `family:manage`.
- **Props:** `families` (mit Zahl der Personen und Mitglieder), `users` (mit Admin-Kennzeichen, Status und Rolle je Familie), `unassignedPersons`.
- **Darstellung:** wie `UserAdmin` Karten statt Tabelle. Familien als Karten im Raster `cols-card` (`data-testid="family-card"`, Name, „N Personen · M Benutzer“, „Löschen …“), die letzte Karte ist das Formular „Neue Familie“. Zugriffe als Benutzerkarten im Raster `cols-user` (`data-testid="access-card"`, Anker `id="zugriff-<id>"`, hervorgehoben per `:target`), Kopf `UserIdentity` mit Abzeichen „Administrator“ bzw. „gesperrt“, darunter je Familie ein beschriftetes Auswahlfeld (`cols-field`). Keine breite Matrix — auch auf dem Telefon nicht.
- **Verhalten:**
  - Gibt es Personen ohne Familie, erscheint eine Warnung mit Link zur Recherche. Der Link ist ein einfaches `<a>`, kein `Link`.
  - Familie anlegen über ein Formular mit Pflichtname.
  - Löschen fragt nach: hängen Personen oder Benutzer daran, nennt die Rückfrage die Zahlen, dass die Personen bleiben und dass Personen ohne Familie dann nur noch für Administratoren sichtbar sind. Gelöscht wird immer mit `force=true`.
  - Zugriff je Benutzer und Familie: „kein Zugriff“, „lesen“, „bearbeiten“; jede Änderung speichert sofort. Administratoren haben keine Auswahl („Sieht und ändert alle Familien.“).
  - Meldungen stehen in einem `aria-live`-Bereich. Die Auswahlfelder haben sprechende `aria-label` (`Zugriff von {Name oder E-Mail} auf {Familie}`). Kontexthilfe `HELP_LINKS.zugriffe`.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/families`, `DELETE /api/families/[id]?force=true`, `POST /api/families/[id]/members` (alle über `jsonBody`).
- **Tests:** `e2e/write/admin.spec.ts` (anlegen, Zugriff setzen, löschen); `e2e/read/permissions.spec.ts`; `e2e/read/navigation.spec.ts`; `e2e/read/mobile.spec.ts`. `e2e/global.setup.ts` und `e2e/write/gedcom-import.spec.ts` nutzen die Seite für ihre Vorbereitung bzw. Aufräumarbeit.

### components/UserIdentity.tsx

- **Zweck:** einheitliche Benennung eines Benutzers in der Verwaltung: Anzeigename fett, die E-Mail-Adresse klein darunter; ohne Namen steht die Adresse fett. Optional „(du)“ und Abzeichen (`children`). Lange Adressen brechen um.
- **Wo eingesetzt:** `UserAdmin`, `FamilyAdmin`.
- **Server oder Client:** ohne eigene Zustände, in beiden nutzbar. Testkennungen `user-name`, `user-email`.

### components/ConfirmDialog.tsx

- **Zweck:** die eine Stelle für alle Rückfragen an Anwender — ein eigenes `<dialog>` ([ModalDialog](#componentsmodaldialogtsx)) statt `window.confirm()`, das fremd aussieht, auf dem Telefon die Adresse der Seite zeigt und in der installierten App teils unterdrückt wird.
- **Exporte:** `ConfirmProvider` (einmal in `app/layout.tsx` um den Seiteninhalt, hält die einzige Dialog-Instanz), `useConfirm()`, Typ `ConfirmQuestion`.
- **Benutzung:** `const confirm = useConfirm();`, dann `if (!(await confirm({ title, text, confirmLabel, danger }))) return;` — das Versprechen liefert `true` nur nach einem Klick auf den benannten Knopf.
- **Aufbau (für neue Rückfragen verbindlich):**
  - `title`: die Frage als Überschrift.
  - `text`: die Folge in einem Satz; mehrere Punkte als eigene Absätze oder Listen, Warnungen („Achtung: …“) rot.
  - `confirmLabel`: das Verb der Aktion („Löschen“, „Zusammenführen“), nie „OK“; daneben steht immer „Abbrechen“.
  - `danger`: alles, was Daten löscht, entfernt, überschreibt oder zusammenlegt oder sich nicht zurücknehmen lässt — Warnzeichen vor der Überschrift und roter Knopf (`btn-danger`), `data-danger` für Tests. Wieder Umkehrbares (sperren, KI-Zugang entziehen, Gerät abmelden, vormerken, bestätigen) bleibt ohne.
- **Verhalten:** Fokus zuerst auf „Abbrechen“ (Enter löscht nichts versehentlich) und im Fenster gehalten; Escape und Klick auf den Hintergrund gelten als „Abbrechen“. Geantwortet wird, wenn das Fenster zu ist; der Fokus kehrt zum auslösenden Element zurück. Hat das beim Fragen den Fokus nicht (zweite Rückfrage in `DeletePersonButton`), nennt `returnFocus` das Ziel.
- **Grenzfälle:** Höchstens eine Rückfrage ist offen, eine zweite gilt sofort als abgebrochen. Verschwindet die fragende Komponente oder geht der Anwender im Browser zurück, ist die Rückfrage abgebrochen — sie bleibt nie über einer anderen Seite stehen. Lange Namen und Adressen brechen um; bei wenig Höhe rollt das Fenster, die Knöpfe bleiben unten sichtbar. `useConfirm` außerhalb des Providers wirft einen Fehler.
- **Wo eingesetzt:** `UserAdmin`, `FamilyAdmin`, `AiAccessManager`, `SettingsAdmin`, `SearchIndexAdmin`, `HistoryAdmin`, `PushSettings`; `DeletePersonButton`, `PersonFamilies`, `RelationshipEditor`, `EventSection`, `NameVariants`, `SelfPersonButton`, `MediaGallery`, `AttachedMedia`, `CitationSection`, `DeleteSourceButton`; `GedcomImport`, `ImportHistory`, `ImportRawData`, `BackupImport`, `DuplicateEntriesCleanup`, `ConnectImports`, `MergeView`.
- **Server oder Client:** Client. Testkennungen `confirm-dialog`, `confirm-text`.
- **Tests:** `tests/confirm-dialog.test.ts` (keine Rückfrage des Browsers in `app/` und `components/`), `e2e/read/confirm-dialog.spec.ts` (Tastatur, Fokus, Zurück im Browser, Telefon, hell und dunkel, axe); Helfer `acceptConfirm`, `cancelConfirm`, `shootConfirm` in `e2e/support/confirm.ts`.

### components/SettingsAdmin.tsx

- **Zweck:** Einstellungen der Installation pflegen (Schlüssel → Wert): je Schlüssel des Verzeichnisses `lib/settings/registry.ts` sehen, welcher Wert wirkt und woher er kommt; in der App gesetzte Werte ändern und entfernen; neue Einträge anlegen.
- **Wo eingesetzt:** `app/admin/settings/page.tsx` (Recht `setting:manage`).
- **Exporte / Props:** `SettingsAdmin({ settings })` mit `SettingStateDto[]` aus `listSettings`; `SETTING_SOURCE_LABEL` (Herkunft in Worten: „in der App gesetzt“, „aus der Server-Konfiguration“, „nicht gesetzt“).
- **Verhalten:**
  - Abschnitt „Übersicht“: je Schlüssel eine Karte (`data-testid="setting-<key>"`) mit Bezeichnung, Herkunft als Plakette (`setting-source`), Erklärung, „Wirksamer Wert“ (`setting-effective`) und — wenn der Schlüssel eine Umgebungsvariable hat — deren Name und gültigen Wert („wird vom Wert aus der App überdeckt“). Nur in der App gesetzte Werte haben „Ändern“ (Formular „Neuer Wert“, Speichern/Abbrechen) und „Entfernen“ (Rückfrage nennt, was danach gilt).
  - Abschnitt „Einstellung hinzufügen“: Drop-down „Einstellung“ mit **nur noch nicht in der App gesetzten** Schlüsseln (kein Freitext), darunter deren Erklärung, Feld „Wert“ (bei Adressen `type="url"`, Beispiel aus dem Verzeichnis), „Anlegen“. Sind alle gesetzt, steht dort ein Hinweis (`settings-all-set`).
  - Geprüft wird nur auf dem Server; eine Meldung zum Wert (400 mit Pfad `value`) erscheint am Feld (`aria-invalid`, `field-error`), andere Fehler oben im `aria-live`-Bereich. Nach Erfolg Meldung und `router.refresh()`.
  - Knöpfe und Felder über `btn-*`/`field` — auf dem Telefon 44 px hoch; lange Adressen brechen um (`break-all`).
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/settings`, `PATCH /api/settings/[key]`, `DELETE /api/settings/[key]` (über `apiFetch`/`jsonBody`).
- **Tests:** `e2e/write/settings.spec.ts` (Menü, Ausgangszustand, axe hell/dunkel, anlegen mit Prüfung am Feld, ändern, entfernen, 390 px, Nicht-Admins).

### components/SearchIndexAdmin.tsx

- **Zweck:** Stand des Suchindex der Freitexte zeigen und einen Abgleich anstoßen ([suche.md](suche.md)).
- **Wo eingesetzt:** `app/admin/settings/page.tsx` unter `SettingsAdmin` (Recht `setting:manage`).
- **Exporte / Props:** `SearchIndexAdmin({ initial })` mit `SearchIndexInfo` aus `searchIndexInfo`.
- **Verhalten:** Karte „Suchindex“ (`search-index-admin`) mit Kontexthilfe `sucheVerwalten` („Was ist das?“): Einträge mit Text, Abschnitte und davon mit berechneter Bedeutung, Status der Suche nach Bedeutung (eingeschaltet / abgeschaltet / Modell nicht geladen mit Meldung), letzter Abgleich mit Zahlen und Dauer. Läuft ein Abgleich, zeigt `search-index-progress` (`role="status"`) Phase und Fortschritt und die Karte fragt alle 2 s `GET /api/search-index` ab; letzter Fehler als `role="alert"`. Knöpfe „Jetzt abgleichen“ und „Neu aufbauen“ (mit Rückfrage), während eines Laufs gesperrt.
- **Server oder Client:** Client.
- **Ruft auf:** `GET`/`POST /api/search-index` (über `apiFetch`/`jsonBody`).
- **Tests:** `e2e/read/suche.spec.ts` (Karte für den Admin).

### components/HistoryAdmin.tsx

- **Zweck:** Zeitgeschichte pflegen: eigene Ereignisse anlegen, ändern, löschen; mitgelieferte Einträge aus- und wieder einblenden.
- **Wo eingesetzt:** `app/admin/history/page.tsx` (Recht `history:manage`).
- **Exporte / Props:** `HistoryAdmin({ state })` mit `HistoryAdminState` aus `historyAdminState`.
- **Verhalten:**
  - Abschnitt „Eigene Ereignisse“: je Ereignis eine Karte (`history-custom`) mit Jahren, Titel, Art, Beschreibung, „Geltungsbereich: …“ (Gruppen zusammengefasst, sonst Namen der Länder/Regionen, leer „überall“) und „Gilt für: …“ (freier Zusatz); „Ändern“ öffnet dasselbe Formular an Ort und Stelle (Speichern/Abbrechen), „Löschen“ fragt nach. Ohne Einträge ein Hinweis mit erfundenen Beispielen.
  - Einträge der KI (`lib/history/origin.ts`): Plakette „von KI“ bzw. „von KI geändert“, bei unbestätigten zusätzlich „ungeprüft“ (gestrichelt); darunter „Begründung der KI: …“ und „Quelle: …“ (Adresse nur `http(s)`, neues Fenster ohne Verweis zurück); bestätigte mit „Bestätigt am … von …“. Unbestätigte haben den Knopf „Bestätigen“ (`POST /api/history-events/confirm`). Beim Ändern eines unbestätigten steht über dem Formular, dass Speichern ihn bestätigt.
  - Neben der Überschrift „davon N von KI, ungeprüft“; das Kästchen „Nur unbestätigte“ (erscheint, sobald es unbestätigte gibt) filtert die Liste im Browser, „Alle sichtbaren bestätigen (N)“ bestätigt nach Rückfrage alle angezeigten unbestätigten auf einmal. Bleibt nach dem Filtern nichts, steht „Keine unbestätigten Einträge der KI.“
  - Abschnitt „Ereignis hinzufügen“: Felder „Titel“, „Jahr von“, „Jahr bis (optional)“, „Art“ (Auswahl), „Beschreibung (optional, ein Satz)“, „Gilt für Region/Ort (optional, angezeigter Zusatz …)“ und der Geltungsbereich (`HistoryAreaPicker`); darüber der Hinweis „keine Namen aus dem Stammbaum“. Nach dem Anlegen ist das Formular wieder leer (auch der Bereich: „Überall“).
  - Abschnitt „Mitgelieferte Ereignisse“: Liste mit Jahren, Titel, Art, Beschreibung und „Gilt für: …“ (Geltungsbereich), Zahl der ausgeblendeten; je Eintrag „Ausblenden“ bzw. „Einblenden“ (zugänglicher Name mit Titel), ausgeblendete blass mit Plakette „ausgeblendet“.
  - Geprüft wird nur auf dem Server; Meldungen je Feld erscheinen am Feld (`aria-invalid`, `field-error`), andere oben im `aria-live`-Bereich. Nach Erfolg Meldung und `router.refresh()`.
  - Knöpfe und Felder über `btn-*`/`field` — auf dem Telefon 44 px hoch.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/history-events`, `PATCH`/`DELETE /api/history-events/[id]`, `PATCH /api/history-events/builtin/[id]` (über `apiFetch`/`jsonBody`).
- **Tests:** `e2e/write/history.spec.ts` (Menü, Ausgangszustand, axe hell/dunkel, anlegen mit Prüfung am Feld, Wirkung auf die Karte, ändern, aus-/einblenden, Änderungsübersicht, 390 px, löschen, Nicht-Admins; Block „Geltungsbereich“); `e2e/read/quality.spec.ts`.

### components/HistoryAreaPicker.tsx

- **Zweck:** Auswahl des Geltungsbereichs eines eigenen Ereignisses der Zeitgeschichte — bedienbar ohne Kenntnis von Schlüsseln.
- **Wo eingesetzt:** Formular von `HistoryAdmin` (anlegen und ändern).
- **Exporte / Props:** `HistoryAreaPicker({ value, onChange, catalog, disabled, error })` — `value` die aufgelösten Schlüssel, `catalog` aus `historyAdminState` (`areaCatalog`: Länder, Namen bekannter Schlüssel); Typ `AreaCatalog`.
- **Verhalten:**
  - Gruppe „Geltungsbereich“ (`fieldset`) mit kurzer Erklärung (heutige Grenzen als Vereinfachung) und Kontexthilfe `zeitgeschichteGebiete`; Auswahlpunkte „Überall (kein regionaler Bezug)“ und „Bestimmte Gebiete“ (Überall leert die Liste).
  - Bei „Bestimmte Gebiete“: gewählte Gebiete als Felder mit „×“ (zugänglicher Name „… entfernen“; vollständige Gruppen zusammengefasst, `compactAreas` — eine Gruppe entfernt alle ihre Schlüssel); Auswahl „Land“ (häufige Länder oben, dann alle) und „Region (optional)“ — die Regionen lädt `GET /api/history-events/areas?country=…` beim Wählen des Lands —, „Hinzufügen“ übernimmt Region oder ganzes Land; „Schnellwahl (historische Gebiete)“ mit je einem Knopf je benannter Gruppe (Erläuterung als `title`).
  - Ohne gewähltes Gebiet gilt das Ereignis überall (Hinweis im Feld). Fehler des Servers am Feld `areas` erscheinen unter der Gruppe.
  - Auf dem Telefon: Knöpfe, Auswahlfelder und „×“ mindestens 44 px; lange Namen umbrechen.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/history-events/areas` (über `apiFetch`).
- **Tests:** `e2e/write/history.spec.ts`, Block „Geltungsbereich“ (Land und Region wählen, Schnellwahl, entfernen, Anzeige „Geltungsbereich: …“, zurück auf „Überall“, 390 px dunkel mit Tippflächen und axe).

### components/PlaceAdmin.tsx

- **Zweck:** Freitext-Ortsangaben Koordinaten zuordnen, für die Karte.
- **Wo eingesetzt:** `app/admin/places/page.tsx`. Diese Seite liefert Filter, Suche und Seiten selbst. Verlinkt ist sie von `/admin/data` (bei Recht `place:manage`) und von `/map`; in der Navigation steht sie nicht. Die Datei selbst exportiert keine Komponente namens `PlaceAdmin`.
- **Exporte:**
  - `PlaceAutoAssign({ open })`: Knopf „Automatisch zuordnen“ (für den Altbestand — neue Texte ordnet das Speichern selbst zu) mit der Zahl offener Ortstexte. Das Ergebnis (neu, geändert, entfernt, ohne Treffer, von Hand bestätigt, von KI) steht in einer Statuszeile.
  - `PlaceTable({ rows })`: Liste der Ortstexte. Ist sie leer, erscheint ein Hinweis.
- **Verhalten:**
  - **Je Zeile:** Text, weitere Schreibweisen, Häufigkeit, Status (offen, automatisch, von KI, bestätigt, nicht zuordenbar); KI-Zuordnungen mit eigenem Abzeichen, ggf. „unsicher“ und „Begründung der KI: …“ (`note`; nach dem Bestätigen „Notiz: …“), eine KI-Markierung „nicht zuordenbar“ als Satz. Dazu die aktuelle Zuordnung (Bezeichnung, Genauigkeit, Koordinaten) und ein Vorschlag aus dem Ortsverzeichnis, gegebenenfalls mit dem Teil des Texts, der getroffen hat, und der Warnung „mehrdeutig“.
  - **Aktionen:** Bestätigen (automatisch bei gleichem Vorschlag; „von KI“ immer — wird `MANUAL`), Vorschlag übernehmen bzw. Anderen Ort wählen (ändern), Nicht zuordenbar, Zurücksetzen (auch für KI-Zuordnungen).
  - **Anderen Ort wählen:** öffnet einen Editor.
    - Suche im Ortsverzeichnis, verzögert um 250 ms; ältere Anfragen werden abgebrochen. Vorbelegt ist der erste Teil des Texts ohne Klammern.
    - Alternativ Koordinaten mit Genauigkeit und Bezeichnung. Prüfung im Browser: Breite −90 bis 90, Länge −180 bis 180; ein Komma als Dezimalzeichen ist erlaubt.
  - Nach jeder Aktion wird die Seite neu geladen (`useTransition`). Bis sie fertig ist, bleiben die Knöpfe gesperrt, damit keine Aktion eine noch laufende Aktualisierung überholt.
  - Auf dem Telefon sind die Trefferknöpfe höher. Fehler haben `role="alert"`.
- **Server oder Client:** Client.
- **Ruft auf:**
  - `POST /api/places/auto` (automatisch zuordnen)
  - `PUT /api/places` mit Aktion `confirm`, `directory`, `coordinates`, `unresolvable` oder `reset`
  - `GET /api/places/search` (direkt mit `fetch`, nicht über `apiFetch`; Fehler werden still verschluckt)
- **Tests:** `e2e/write/places.spec.ts` (automatisch zuordnen, Editor, Koordinaten, Status); `e2e/read/map.spec.ts` (Link von der Karte). Die Logik prüfen `tests/places.test.ts` und `tests/map.db.test.ts`.

### components/PlaceText.tsx

- **Zweck:** Ortsangabe in der Anzeige. Bei zugeordnetem Ort steht der systematische Ort (Anzeigename „Ort, Region, Land“, heutiger Name mit altem in Klammern) als Link auf die Ortsseite; Titel = „Eingegeben: <Freitext>“ (Entscheidung des Eigentümers, 22.11.). Der Freitext steht dezent daneben („· eingegeben: …“) nur, wenn er mehr sagt als der Anzeigename — `textCoveredByLabel`: jeder Kommateil des Texts kommt im Anzeigenamen vor (Anschrift oder alte Landschaft bleiben so sichtbar). Ohne Zuordnung reiner Text.
- **Wo eingesetzt:** Personenseite (Geburt, Tod, Orte der Partnerschaften), `EventSection` (Ort je Ereignis).
- **Props:** `text`, `links` (aus `placeLinksFor`, Schlüssel `placeKey`). Ohne Hooks, für Server- und Client-Komponenten.

### components/PlaceMiniMap.tsx

- **Zweck:** Kleine Lagekarte der Ortsseite: derselbe Kartengrund wie die große Karte (`MapBackdrop`: Grenzen aus `public/geo/countries.json`, kein fremder Server, Küsten, Gradnetz, Ländernamen), Marke an den Koordinaten (Punkt in `--map-pin` mit hellem Rand, Schatten und zartem Hof), Hinweis „heutige Grenzen“, `role="img"` (`place-minimap`).
- **Verhalten:** füllt die Höhe ihrer Spalte (mindestens 12rem) und misst ihre Größe; der Ausschnitt (mindestens etwa 20° Länge) passt sich dem Seitenverhältnis an. Ländernamen halten die Marke frei. Keine Bedienung.
- **Server oder Client:** Client.
- **Tests:** indirekt über die Ortsseite (`e2e/write/places.spec.ts`).

### components/PlaceHint.tsx

- **Zweck:** Dezenter Hinweis unter einem Ortsfeld, welcher Ort beim Tippen erkannt wird: „→ Wrocław (Breslau), Polen · früherer bzw. deutscher Name: Breslau“, mit „(nur Region)“/„(nur Land)“, „eigener Ort“, „anderer Name: …“, Abzeichen „mehrdeutig“ oder „Ort nicht gefunden“. Der eingegebene Text bleibt unverändert — reine Anzeige.
- **Wo eingesetzt:** `PersonForm` (Geburts- und Sterbeort), `EventSection` (Ort im Ereignisformular), `RelationshipEditor` (Orte von Beginn/Ende beim Anlegen und Korrigieren einer Beziehung).
- **Props:** `text` (aktueller Feldinhalt), optional `id`; `chosen` und `onChoose` für die **Auswahl echter Orte**: „Ort wählen …“ lädt Kandidaten (`?candidates=1`: Verzeichnis und eigene Orte) zum Anklicken; die Wahl (`PlaceChoice`, gebunden an den Text — ändert er sich, verfällt sie) zeigt „→ … · ausgewählt“ mit „Auswahl aufheben“. `savePlaceChoices(target, choices)` speichert sie nach dem Speichern des Eintrags (`POST /api/places/choose`) und liefert Meldungen zurück (z.B. bereits von Hand anders zugeordnet). Wer nichts wählt, bekommt die automatische Zuordnung.
- **Verhalten:** ab 2 Zeichen, entprellt um 350 ms, ältere Anfragen werden abgebrochen; ein veralteter Hinweis wird nicht gezeigt. Das erste Ortsfeld einer Seite lädt das Ortsverzeichnis vorab (`GET /api/places/suggest` ohne `q`). Bei 403 (kein Bearbeitungsrecht) oder Netzfehler kein Hinweis. `aria-live="polite"`.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/places/suggest` (direkt mit `fetch`).
- **Tests:** `tests/places-ai.db.test.ts` (Dienst und Route); `e2e/write/places.spec.ts` (Hinweis im Formular).

### components/AiAccessManager.tsx

- **Zweck:** Seite „KI-Zugang“ für den eigenen Benutzer: eigene Stufe ansehen, persönliche Schlüssel anlegen und widerrufen, Verbindungsdaten kopieren.
- **Wo eingesetzt:** `app/ai-access/page.tsx`. Die Seite ist laut Layout-Kommentar für jeden erreichbar, steht aber nur bei Bedarf in der Navigation.
- **Props:**
  - `info`: eigene Stufe, Zahl aktiver Schlüssel, Höchstzahl sowie Standard- und Höchstgültigkeit in Tagen.
  - `tokens`: eigene Schlüssel als `TokenRow`.
- **Verhalten:**
  - **Stufe:** Überschrift mit der eigenen Stufe und einem Erklärtext je Stufe. Ohne Zugang gibt es kein Anlegen-Formular.
  - **Anlegen:**
    - Felder Name (höchstens 80 Zeichen), Stufe und Gültigkeit in Tagen.
    - „lesen und schreiben“ ist deaktiviert, wenn das eigene Recht nur Lesen erlaubt.
    - Prüfung zuerst im Browser, Fehler stehen am Feld (`aria-invalid`, `aria-describedby`). Fehler des Servers werden über `fields` ebenfalls am Feld angezeigt.
    - Ist die Höchstzahl erreicht, erscheint ein Hinweis statt des Formulars. Ab höchstens 3 verbleibenden Schlüsseln steht ein Hinweis darunter.
  - **Neuer Schlüssel:**
    - Das Geheimnis lebt nur im Komponentenzustand, nicht in der URL, nicht im Speicher des Browsers und nicht im Server-HTML.
    - Ein Panel bekommt den Fokus und zeigt Kopierfelder für Schlüssel, MCP-Adresse (aus dem eigenen Origin, nur im Browser ermittelt), HTTP-Header und den Beispielbefehl für Claude Code.
    - „Fertig — Schlüssel ausblenden“ verwirft das Geheimnis. Wird der gerade angelegte Schlüssel widerrufen, verschwindet es ebenfalls.
  - **Kopierfelder:** Kopieren in die Zwischenablage. Geht das nicht, wird der Text markiert, mit dem Hinweis auf Strg+C. Die Rückmeldung ist `aria-live`.
  - **Liste:** Die eigenen Schlüssel zeigt `ApiTokenList` (Du-Form), Widerrufen mit Rückfrage. Ist die Liste leer, erscheint ein Leerzustand.
- **Server oder Client:** Client.
- **Ruft auf:** `POST /api/ai-tokens`, `DELETE /api/ai-tokens/[id]`.
- **Tests:** `e2e/write/ai-access.spec.ts` (Info, Anlegen, `ai-secret`, Limit, Widerrufen, wirksame Stufe). Serverregeln: `tests/ai-access.test.ts`, `tests/ai-access.db.test.ts`, `tests/mcp-http.db.test.ts`. Die Kopierknöpfe testet kein Test.

**Ergänzung (22.11.):** Eigene Schlüssel löschen (`DELETE …?endgueltig=1`, Rückfrage, Meldung „Schlüssel „…“ gelöscht.“); nach einem Widerruf Hinweis „Er steht jetzt im ausgeblendeten Verlauf.“, solange der Verlauf aus ist. Die Seite reicht `?verlauf=1` als `initialShowHistory` durch.

### components/PushSettings.tsx

- **Zweck:** Seite „Benachrichtigungen“: Geburtstags-Erinnerungen per Push auf diesem Gerät ein-/ausschalten, eigene Geräte mit „Entfernen“, „Testmitteilung senden“ ([benachrichtigungen.md](benachrichtigungen.md)).
- **Wo eingesetzt:** `app/benachrichtigungen/page.tsx`.
- **Props:** `initial` — `{ enabled, publicKey, devices }` aus `pushStatus`.
- **Verhalten:**
  - Zustand dieses Geräts erst nach dem Laden (anfangs „Wird geprüft …“, gleich auf Server und Client), als `data-state` an `push-device`: `server-off`, `ios-install` (iPhone/iPad nicht im eigenen Fenster, Link `HELP_LINKS.alsApp`), `unsupported`, `denied`, `no-worker` (kein aktiver Worker binnen 4 s), `off`/`on`.
  - Schalter (`push-toggle`): Einschalten fragt erst jetzt die Erlaubnis an, abonniert mit dem öffentlichen Schlüssel und meldet beim Server an (bei Fehler wird das Browser-Abo beendet); Ausschalten meldet ab und beendet das Abo.
  - Geräteliste mit Name, Anmeldedatum, letztem Erfolg, Fehlerzähler; „(dieses Gerät)“ über `localStorage` (`stammbaum-push-geraet`). Entfernen mit Rückfrage; trifft es dieses Gerät, endet auch das Browser-Abo.
  - Testmitteilung: Ergebnis als Meldung, „nichts erreicht“ als Fehler. Meldungen `aria-live`.
- **Server oder Client:** Client.
- **Ruft auf:** `GET /api/push`, `POST`/`DELETE /api/push/subscriptions`, `DELETE /api/push/subscriptions/[id]`, `POST /api/push/test`.
- **Tests:** `e2e/read/notifications.spec.ts` (Zustände), `e2e/write/notifications.spec.ts` (Ein-/Ausschalten, Liste, Test, Entfernen).

### components/AiConnectGuide.tsx

- **Zweck:** Schritt-für-Schritt-Anleitungen, wie man Claude mit dem Stammbaum verbindet:
  - Handy, Browser und Claude Desktop über einen „Custom Connector“ mit OAuth-Gateway; dort trägt man seinen persönlichen Schlüssel auf einer Anmeldeseite ein.
  - Claude Code direkt über den HTTP-Header.
- **Wo eingesetzt:** `app/ai-access/page.tsx`, unter `AiAccessManager`.
- **Exporte / Props:**
  - `AiConnectGuide({ connectorUrl, canUse })`: `connectorUrl` ist die öffentliche Adresse des Gateways oder `null` — die Seite holt sie mit `getSetting("mcpConnectorUrl")` (Wert aus `/admin/settings`, sonst `MCP_CONNECTOR_URL`, beides geprüft auf http(s); dienste.md, „Einstellungen“). `canUse` sagt, ob der Benutzer ein KI-Recht hat; ohne Recht erscheint ein Vorab-Hinweis.
- **Verhalten:**
  - Drei `<details>`-Abschnitte: Handy (anfangs offen), Browser und Desktop, Claude Code.
  - Dazwischen der feste Block „So meldet sich die KI an“ (`ai-guide-auth`): Anmeldung über die API mit HTTP-Header `Authorization`, Wert `Bearer <Schlüssel>` (Wort „Bearer“, Leerzeichen, Schlüssel); Hinweise, dass Anführungszeichen oder ein Schlüssel in der URL abgelehnt werden (entspricht `bearerToken` in `mcp/http.ts`). Schritt 5 der Handy-Anleitung verweist darauf, falls die Anmeldeseite nach einem Header fragt.
  - Ohne Adresse nennt die Anleitung den Administrator als Ansprechpartner. Die Adresse steht nie fest im Repository.
  - Auf dem Telefon sind die Zusammenfassungszeilen höher.
- **Server oder Client:** Server (kein `"use client"`); reine Darstellung.
- **Ruft auf:** nichts.
- **Tests:** Prüfung der Adresse in `tests/settings.test.ts`; `e2e/read/mobile.spec.ts` (Anleitung auf Telefonbreite, Fall ohne Adresse); `e2e/write/settings.spec.ts` (Adresse in „Einstellungen“ gesetzt und geändert → `ai-connector-url`, entfernt → wieder ohne Adresse).

### components/ApiTokenList.tsx

- **Zweck:** Liste von KI-Schlüsseln mit Name, erkennbarem Anfang, Stufe, wirksamer Stufe, Status und Daten. Aktive Schlüssel lassen sich widerrufen; die Rückfrage stellt der Aufrufer.
- **Wo eingesetzt:** `AiAccessManager` (eigene Schlüssel) und `UserAdmin` (Schlüssel eines Benutzers). Nicht direkt auf einer Seite.
- **Props:**
  - `tokens`.
  - `userAccess`: aktuelles KI-Recht des Besitzers; daraus ergibt sich die wirksame Stufe.
  - `busy`, `onRevoke`.
  - `label`: zugänglicher Name der Liste.
  - `own`: Hinweise in der Du-Form statt „der Benutzer“.
- **Verhalten:**
  - Liegt die wirksame Stufe eines aktiven Schlüssels unter seiner eigenen Stufe, steht ein Hinweis dabei: „wirkt derzeit nicht“ bzw. „wirkt derzeit nur: lesen“.
  - Daten: angelegt, zuletzt benutzt, widerrufen bzw. läuft ab oder abgelaufen.
  - Der Knopf „widerrufen“ erscheint nur bei aktiven Schlüsseln und hat ein sprechendes `aria-label`.
  - Auf dem Telefon stehen die Daten als zweispaltiges Raster, ab `sm` in einer Zeile.
- **Server oder Client:** Client (`"use client"`; enthält keine Zustände).
- **Ruft auf:** nichts selbst.
- **Tests:** `e2e/write/ai-access.spec.ts` (`ai-token-list`, `ai-token`, `ai-token-status`, `ai-token-prefix`, `ai-token-effective`).

**Verlauf und Löschen (seit 22.11.):** Aktive Schlüssel immer sichtbar; widerrufene/abgelaufene (Verlauf) standardmäßig ausgeblendet mit Zähler „N ausgeblendet“; Kontrollkästchen „Widerrufene und abgelaufene anzeigen (Verlauf)“ blendet sie als eigene Liste „Verlauf: …“ ein („N im Verlauf“). Knöpfe „widerrufen“ (aktiv) und „löschen“ (wenn `canDeleteToken`); Rückfragen stellt der Aufrufer (`onRevoke`, `onDelete`). `useHistoryToggle(initial)` hält den Zustand und schreibt `?verlauf=1` per `history.replaceState`; den Anfangswert liest die Seite serverseitig (`HISTORY_PARAM` aus `ai-access-labels.ts`, nicht aus der Client-Datei importieren). Telefon: Schalter und Knöpfe ≥ 44 px. Tests: `e2e/write/ai-access.spec.ts`.
