"use client";

import Link from "next/link";
import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";

import { LINE_CODE, LINE_KEYS, LINE_LABEL, type LineKey } from "@/lib/reference";
import { linesFromBits, type MapPayload, type MapPerson } from "@/lib/map/build";
import { fitViewBox, project, resizeViewBox, VIEWS, zoomAt, type ViewBox, type ViewName } from "@/lib/map/projection";
import { boxAround, startBox } from "@/lib/map/start-view";
import {
  aliveByYear,
  clampYear,
  eventsInYear,
  formatAge,
  groupLivedByPlace,
  livedInYear,
  parseYearInput,
  placeLabelOf,
  snapshot,
  sortLived,
  type LivedEntry,
  type LivedSort,
  type PlaceGroup,
  type YearEvents,
} from "@/lib/map/year";
import { placeLabels, shortPlace, textWidth, type Rect } from "@/lib/map/labels";
import {
  MAP_FULLSCREEN_CLASS,
  MapBackdrop,
  MapBordersNote,
  MapFullscreenButton,
  overlayRects,
  MapScale,
  MapToolButton,
  MapToolGroup,
  MapYear,
  MapZoomButtons,
  useCountries,
} from "./MapBackdrop";
import { useTreeFullscreen } from "./useTreeFullscreen";
import { HelpLink } from "./HelpLink";
import { LineCode } from "./ReferenceLines";
import { HistoryToggle, useHistoryToggle } from "./HistoryToggle";
import { HistoryAiNote } from "./HistoryAiNote";
import { AI_UNCONFIRMED_LABEL } from "@/lib/history/origin";
import {
  eventsInYear as historyInYear,
  formatHistoryYears,
  HISTORY_KIND_LABEL,
  historyLanes,
  lastYear,
  partitionByArea,
  type HistoryEvent,
} from "@/lib/history/events";
import { areaOfKey, bestMatch, type AreaOfPlace } from "@/lib/history/areas";
import { plural } from "@/lib/plural";
import { DisclosureIcon } from "./DisclosureIcon";
import { phoneToolsClass, PhoneToolsButton } from "./PhoneDisclosure";

/**
 * Karte „Wurzeln nach Jahr“ (docs/fachlich/karte-und-orte.md): eigene SVG-Karte
 * ohne fremde Server — Ländergrenzen aus public/geo/countries.json (Natural
 * Earth, bereits projiziert), Kreise je Ort für das gewählte Jahr. Die Daten
 * aller Jahre kommen einmal vom Server; Jahreswechsel und Abspielen rechnen
 * nur im Browser (lib/map/year.ts).
 *
 * Bedienung: Ziehen (auch mit einem Finger) verschiebt, Mausrad bzw. zwei
 * Finger zoomen, dazu Knöpfe und Tastatur (Pfeile, +/−) auf der Karte. Für
 * Screenreader und Tastatur steht dieselbe Information in der Ortsliste
 * darunter.
 *
 * Zeitreise: Zeitstrahl-Regler über die ganze Spanne (normales Schiebefeld,
 * dazu Bild-auf/-ab ±10), Schritt-Knöpfe ±1/±10, Jahreseingabe, „Abspielen“
 * (Pause/Weiter; startet nur auf Knopfdruck, deshalb auch bei „Bewegung
 * reduzieren“ vorhanden — Kreise wechseln ohnehin ohne Übergang; hält am
 * Ende, bei jeder Wahl eines Jahres von Hand und im Hintergrund-Tab an). Das
 * Jahr steht groß auf der Karte (MapYear). Daneben die Liste
 * „Wer lebte …?“ (Alter, Ort, nach Ort gruppiert oder sortiert; ein gewählter
 * Ort filtert sie) und die Zeile „In diesem Jahr“ (Geburten, Hochzeiten,
 * Todesfälle) — alles aus denselben, einmal geladenen Daten.
 *
 * Vollbild wie im Stammbaum (useTreeFullscreen, `?vollbild=1`): Es bleiben
 * Zeitstrahl und Karte; die Liste ist zunächst zu und geht über „Liste“ oder
 * einen angetippten Kreis auf.
 */

/** So viele Zeilen zeigt „Wer lebte …?“ zunächst. */
const LIST_LIMIT = 100;

const lineColor = (k: LineKey | "none") => (k === "none" ? "var(--map-neutral)" : `var(--line-${k.toLowerCase()})`);
const CATEGORIES: (LineKey | "none")[] = [...LINE_KEYS, "none"];

/**
 * Kreisradius in Bildschirmpunkten: Fläche wächst mit der Anzahl, ein
 * einzelner Mensch ist noch gut zu treffen (gut 8 px), sehr große Orte sind
 * begrenzt.
 */
export const radiusPx = (n: number) => Math.min(64, 5 + 3.4 * Math.sqrt(n));

/** Ortsnamen neben den Kreisen: Schriftgröße und höchstens so viele (größte zuerst). */
const PLACE_LABEL_PX = 12;
const PLACE_LABEL_MAX = 60;

/** Tempo des Abspielens: 1, 2 bzw. 5 Jahre je Sekunde — jedes Jahr bleibt lesbar. */
const SPEEDS = [
  { label: "langsam", ms: 1000 },
  { label: "normal", ms: 500 },
  { label: "schnell", ms: 200 },
];

/** Das Jahr wechselt auch im Vollbild in der Adresse (useTreeFullscreen). */
const VOLATILE_PARAMS = ["jahr"] as const;
/** So lange muss das Jahr stehen, bevor es in die Adresse kommt (Ziehen am Regler). */
const URL_DELAY_MS = 250;

/** Ausschnitt: Start (Hauptregion, ohne eigenen Knopf), „Orte“, „Europa“, „Welt“. */
type MapView = "start" | "data" | ViewName;

type Selection = { kind: "place"; place: number } | { kind: "noPlace" } | { kind: "unmapped" } | null;

export function MapExplorer({
  payload,
  initialYear,
  grandparents,
  showLines,
  history = [],
  initialHistory = true,
}: {
  payload: MapPayload;
  initialYear: number;
  grandparents: Record<LineKey, { id: string; name: string } | null> | null;
  showLines: boolean;
  /** Zeitgeschichte (lib/services/history.ts) — Zeile zum Jahr und Marken am Zeitstrahl. */
  history?: HistoryEvent[];
  /** Schalter „Zeitgeschichte“ beim Laden (Cookie, Standard an). */
  initialHistory?: boolean;
}) {
  const { yearMin, yearMax } = payload;
  const [year, setYearState] = useState(() => clampYear(initialYear, yearMin, yearMax));
  const [playing, setPlaying] = useState(false);
  // Angehalten mitten im Abspielen: der Knopf heißt dann „Weiter“.
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  /** Jahr, in dem das Abspielen zuletzt anhielt — für die Ansage. */
  const [haltedYear, setHaltedYear] = useState<number | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const fullscreen = useTreeFullscreen(overlayRef, VOLATILE_PARAMS);
  // Nur im Vollbild von Belang: Liste „Wer lebte …?“ neben bzw. unter der Karte.
  const [listOpen, setListOpen] = useState(false);
  const [yearDraft, setYearDraft] = useState(String(year));
  const [sort, setSort] = useState<LivedSort>("place");
  const [showAllLived, setShowAllLived] = useState(false);
  /** Jahr von Hand wählen: hält das Abspielen an. */
  const setYear = useCallback(
    (next: number | ((y: number) => number)) => {
      setPlaying(false);
      setPaused(false);
      setYearState((y) => clampYear(typeof next === "function" ? next(y) : next, yearMin, yearMax));
    },
    [yearMin, yearMax],
  );
  useEffect(() => setYearDraft(String(year)), [year]);
  const [selection, setSelection] = useState<Selection>(null);
  const countries = useCountries();
  const [size, setSize] = useState({ w: 960, h: 600 });
  const sizeRef = useRef(size);
  // Ausschnitt „Orte“: alle Orte der Auswahl (über alle Jahre), mit Rand.
  const dataBox = useMemo<ViewBox | null>(() => boxAround(payload.places), [payload.places]);
  // Start: dort, wo im Startjahr die meisten Personen leben (lib/map/start-view.ts).
  // Folgt nur den Daten, nicht dem Jahr — beim Abspielen bleibt der Ausschnitt stehen.
  const startView = useMemo<ViewBox | null>(
    () => startBox(payload.places, snapshot(payload, year).groups.map((g) => ({ ...payload.places[g.place], n: g.persons.length }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [payload],
  );
  const boxOfView = useCallback(
    (v: MapView) => (v === "start" ? (startView ?? dataBox ?? VIEWS.europe) : v === "data" ? (dataBox ?? VIEWS.europe) : VIEWS[v]),
    [dataBox, startView],
  );
  const homeView: MapView = startView ? "start" : dataBox ? "data" : "europe";
  const [box, setBox] = useState<ViewBox>(() => fitViewBox(boxOfView(homeView), 960, 600));
  const [viewName, setViewName] = useState<MapView | null>(homeView);
  const [showAllRows, setShowAllRows] = useState(false);
  // Telefon: Tempo, Zeitgeschichte, „Gehe zu“ und Schritt-Knöpfe hinter „Mehr“.
  const [toolsOpen, setToolsOpen] = useState(false);
  // Kreise erst im Browser zeichnen: Gleitkommazahlen der Projektion können
  // sich zwischen Server und Browser in der letzten Stelle unterscheiden.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const panelHeadingRef = useRef<HTMLHeadingElement>(null);
  const ids = useId();

  // Größe der Fläche verfolgen; der Ausschnitt behält seine Mitte.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      if (w <= 0 || h <= 0) return;
      const old = sizeRef.current;
      if (old.w === w && old.h === h) return;
      sizeRef.current = { w, h };
      setSize({ w, h });
      setBox((b) => (viewName ? fitViewBox(boxOfView(viewName), w, h) : resizeViewBox(b, w, h)));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewName, boxOfView]);

  // Andere Auswahl (Vorfahren/alle, andere Bezugsperson): solange der Start-
  // ausschnitt steht, zum Startausschnitt der neuen Daten — ein selbst
  // gewählter Ausschnitt bleibt.
  const payloadRef = useRef(payload);
  useEffect(() => {
    if (payloadRef.current === payload) return;
    payloadRef.current = payload;
    if (viewName !== "start" && viewName !== "data") return;
    setViewName(homeView);
    setBox(fitViewBox(boxOfView(homeView), size.w, size.h));
  }, [payload, viewName, homeView, boxOfView, size]);

  // Abspielen: ein Jahr je Takt, am letzten Jahr anhalten. Der nächste Takt
  // beginnt erst, wenn das Jahr gezeichnet ist — auf langsamen Geräten läuft
  // es gemächlicher, statt dass sich Jahre stauen.
  useEffect(() => {
    if (!playing) return;
    if (year >= yearMax) {
      setPlaying(false);
      setPaused(false);
      return;
    }
    const t = setTimeout(() => setYearState((y) => Math.min(yearMax, y + 1)), SPEEDS[speed].ms);
    return () => clearTimeout(t);
  }, [playing, speed, year, yearMax]);

  // Tab im Hintergrund: anhalten; weiter geht es nur auf Knopfdruck.
  useEffect(() => {
    if (!playing) return;
    const onVisibility = () => {
      if (!document.hidden) return;
      setPlaying(false);
      setPaused(true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [playing]);

  // Beim Anhalten — gleich wodurch — das Jahr für die Ansage merken.
  const wasPlaying = useRef(false);
  useEffect(() => {
    if (wasPlaying.current && !playing) setHaltedYear(year);
    wasPlaying.current = playing;
  }, [playing, year]);

  // Jahr in der Adresse merken (teilbar), ohne neu zu laden: ersetzt den
  // Verlaufseintrag, nie beim Abspielen und beim Ziehen erst, wenn das Jahr
  // steht (Safari begrenzt die Zahl der Änderungen). Nach dem Ende des
  // Vollbilds steht wieder die Adresse von vorher da — deshalb auch dann.
  useEffect(() => {
    if (playing) return;
    const t = setTimeout(() => {
      const url = new URL(window.location.href);
      if (url.searchParams.get("jahr") === String(year)) return;
      url.searchParams.set("jahr", String(year));
      window.history.replaceState(window.history.state, "", url);
    }, URL_DELAY_MS);
    return () => clearTimeout(t);
  }, [year, playing, fullscreen.on]);

  const snap = useMemo(() => snapshot(payload, year), [payload, year]);
  const placed = snap.alive - snap.noPlace - snap.unmapped;

  // Zeitstrahl über dem Regler: Lebende je Jahr (einmal je Datensatz).
  const timeline = useMemo(() => aliveByYear(payload, yearMin, yearMax), [payload, yearMin, yearMax]);
  // Liste und „In diesem Jahr“ dürfen beim Abspielen kurz nachlaufen.
  const listYear = useDeferredValue(year);
  const lived = useMemo(() => livedInYear(payload, listYear), [payload, listYear]);
  const yearEvents = useMemo(() => eventsInYear(payload, listYear), [payload, listYear]);
  // Zeitgeschichte: Zeile zum Jahr und feine Marken am Zeitstrahl (Schalter im Cookie).
  const [historyOn, setHistoryOn] = useHistoryToggle(initialHistory);
  // Reihenfolge nach Geltungsbereich: zuerst, was zu den Orten passt, an denen
  // im Jahr Personen der Auswahl lebten (nur sichtbare, wie die ganze Karte);
  // Ereignisse anderer Gegenden eingeklappt dahinter.
  const historyYear = useMemo(() => {
    const inYear = historyInYear(history, listYear);
    const areas = new Map<string, AreaOfPlace>();
    for (const r of lived) {
      const ar = r.at !== null && r.at >= 0 ? payload.places[r.at]?.ar : undefined;
      if (ar && !areas.has(ar)) areas.set(ar, areaOfKey(ar));
    }
    const ats = [...areas.values()];
    if (ats.length === 0) return { shown: inYear, foreign: [] as HistoryEvent[] };
    return partitionByArea(inYear, (e) => bestMatch(e.areas, ats).match);
  }, [history, listYear, lived, payload.places]);

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      setPaused(true);
      return;
    }
    if (year >= yearMax) setYearState(yearMin);
    setPaused(false);
    setPlaying(true);
  };
  const commitYearDraft = () => {
    // Nichts geändert: „Weiter“ bleibt „Weiter“.
    if (yearDraft === String(year)) return;
    const y = parseYearInput(yearDraft);
    if (y === null) setYearDraft(String(year));
    else {
      const next = clampYear(y, yearMin, yearMax);
      setYear(next);
      setYearDraft(String(next));
    }
  };
  const onSliderKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "PageUp" || e.key === "PageDown") {
      e.preventDefault();
      setYear((y) => y + (e.key === "PageUp" ? 10 : -10));
    }
  };

  const unitsPerPx = box.w / size.w;

  // --- Verschieben und Zoomen ------------------------------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragged = useRef(0);
  const toMap = useCallback(
    (clientX: number, clientY: number) => {
      const r = svgRef.current!.getBoundingClientRect();
      return { x: box.x + ((clientX - r.left) / r.width) * box.w, y: box.y + ((clientY - r.top) / r.height) * box.h };
    },
    [box],
  );

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) dragged.current = 0;
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev) return;
    // Erst bei echter Bewegung festhalten — sonst kommt der Klick nicht beim Kreis an.
    if (dragged.current > 3 && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    const r = svgRef.current!.getBoundingClientRect();
    const k = box.w / r.width;
    if (pointers.current.size === 1) {
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      dragged.current += Math.abs(dx) + Math.abs(dy);
      setBox((b) => ({ ...b, x: b.x - dx * k, y: b.y - dy * k }));
      setViewName(null);
    } else if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.entries()];
      const other = a[0] === e.pointerId ? b[1] : a[1];
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      dragged.current += 10;
      if (before > 0 && after > 0) {
        const c = toMap((e.clientX + other.x) / 2, (e.clientY + other.y) / 2);
        setBox((bx) => zoomAt(bx, after / before, c.x, c.y));
        setViewName(null);
      }
    }
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
  };

  // Mausrad: nicht passiv, damit die Seite dabei nicht scrollt.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      setBox((b) => {
        const cx = b.x + ((e.clientX - r.left) / r.width) * b.w;
        const cy = b.y + ((e.clientY - r.top) / r.height) * b.h;
        return zoomAt(b, Math.pow(1.0018, -e.deltaY), cx, cy);
      });
      setViewName(null);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (f: number) => {
    setBox((b) => zoomAt(b, f, b.x + b.w / 2, b.y + b.h / 2));
    setViewName(null);
  };
  const showView = (v: MapView) => {
    setViewName(v);
    setBox(fitViewBox(boxOfView(v), size.w, size.h));
  };
  const onMapKey = (e: React.KeyboardEvent) => {
    const step = 0.12;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      setBox((b) => ({ ...b, x: b.x + dx * b.w, y: b.y + dy * b.h }));
      setViewName(null);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomBy(1.4);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomBy(1 / 1.4);
    }
  };

  // --- Auswahl -------------------------------------------------------------------
  const select = (s: Selection) => {
    setSelection(s);
    setShowAllLived(false);
    if (fullscreen.on) setListOpen(true);
    // Fokus auf die Personenliste (Tastatur, Screenreader).
    requestAnimationFrame(() => panelHeadingRef.current?.focus());
  };

  // „Wer lebte …?“: alle Lebenden des Jahres, ein gewählter Ort filtert.
  const panelRows = useMemo(() => {
    if (!selection) return lived;
    return lived.filter((r) =>
      selection.kind === "place" ? r.at === selection.place : selection.kind === "noPlace" ? r.at === null : r.at === -1,
    );
  }, [selection, lived]);
  const effectiveSort: LivedSort = selection && sort === "place" ? "name" : sort;
  const panelGroups = useMemo(
    () =>
      effectiveSort === "place"
        ? groupLivedByPlace(payload, panelRows)
        : [{ key: "all", label: "", place: null, rows: sortLived(payload, panelRows, effectiveSort) }],
    [effectiveSort, payload, panelRows],
  );
  // Höchstens LIST_LIMIT Zeilen, bis „Alle zeigen“ gewählt ist.
  const shownGroups = useMemo(() => {
    let left = showAllLived ? Infinity : LIST_LIMIT;
    const out: ((typeof panelGroups)[number] & { total: number })[] = [];
    for (const g of panelGroups) {
      if (left <= 0) break;
      out.push({ ...g, total: g.rows.length, rows: g.rows.slice(0, left) });
      left -= g.rows.length;
    }
    return out;
  }, [panelGroups, showAllLived]);

  const panelTitle =
    selection?.kind === "place"
      ? payload.places[selection.place]?.label
      : selection?.kind === "noPlace"
        ? "Ohne bekannten Ort"
        : selection?.kind === "unmapped"
          ? "Ort nicht auf der Karte"
          : null;

  // --- Zeichnen ------------------------------------------------------------------
  const projected = useMemo(() => payload.places.map((p) => project(p.lon, p.lat)), [payload.places]);
  const drawGroups = useMemo(() => [...snap.groups].sort((a, b) => b.persons.length - a.persons.length), [snap]);

  const groupText = (g: PlaceGroup) => {
    const n = g.persons.length;
    const lines = LINE_KEYS.filter((k) => g.perLine[k] > 0).map((k) => `${LINE_CODE[k]} ${g.perLine[k]}`);
    return `${payload.places[g.place].label}: ${n} ${n === 1 ? "Person" : "Personen"}${lines.length ? ` (${lines.join(", ")})` : ""}`;
  };

  // Ortsnamen neben den Kreisen (Bildschirmpunkte): erst alle Kreise als
  // Hindernis, dann je Ort — größter zuerst — rechts, links, oben oder unten,
  // wo nichts überlappt; sonst ohne Namen (Tooltip und Liste nennen ihn).
  const layout = useMemo(() => {
    const toPx = (x: number, y: number) => [(x - box.x) / unitsPerPx, (y - box.y) / unitsPerPx] as const;
    const dots: Rect[] = [];
    const cand: { place: number; options: { rect: Rect; x: number; y: number; anchor: "start" | "end" | "middle" }[] }[] = [];
    const biggestFirst = [...drawGroups];
    for (const g of biggestFirst) {
      const [px, py] = toPx(...projected[g.place]);
      const r = radiusPx(g.persons.length);
      dots.push({ x0: px - r, y0: py - r, x1: px + r, y1: py + r });
    }
    for (const g of biggestFirst.slice(0, PLACE_LABEL_MAX)) {
      const [px, py] = toPx(...projected[g.place]);
      const r = radiusPx(g.persons.length);
      const text = shortPlace(payload.places[g.place].label);
      const tw = textWidth(text, PLACE_LABEL_PX, 0.55);
      const h = PLACE_LABEL_PX * 1.2;
      const gap = 4;
      cand.push({
        place: g.place,
        options: [
          { rect: { x0: px + r + gap, y0: py - h / 2, x1: px + r + gap + tw, y1: py + h / 2 }, x: px + r + gap, y: py, anchor: "start" },
          { rect: { x0: px - r - gap - tw, y0: py - h / 2, x1: px - r - gap, y1: py + h / 2 }, x: px - r - gap, y: py, anchor: "end" },
          { rect: { x0: px - tw / 2, y0: py - r - gap - h, x1: px + tw / 2, y1: py - r - gap }, x: px, y: py - r - gap - h / 2, anchor: "middle" },
          { rect: { x0: px - tw / 2, y0: py + r + gap, x1: px + tw / 2, y1: py + r + gap + h }, x: px, y: py + r + gap + h / 2, anchor: "middle" },
        ],
      });
    }
    const chosen = placeLabels(cand.map((c) => c.options.map((o) => o.rect)), [...dots, ...overlayRects(size, { toolbarWidth: 230, year: true })], size, 1);
    const labels = cand
      .map((c, i) => (chosen[i] < 0 ? null : { place: c.place, ...c.options[chosen[i]] }))
      .filter((l): l is NonNullable<typeof l> => l !== null);
    return { labels, avoid: [...dots, ...labels.map((l) => l.rect), ...overlayRects(size, { toolbarWidth: 230, year: true })] };
  }, [drawGroups, projected, box, unitsPerPx, payload.places, size]);

  const rows = showAllRows ? snap.groups : snap.groups.slice(0, 30);
  const empty = payload.persons.length === 0;

  const countText = `${snap.alive} ${snap.alive === 1 ? "Person lebte" : "Personen lebten"}`;
  // Ansage für Screenreader: beim Abspielen still, beim Anhalten Jahr und Zahl.
  // Im Vollbild fehlt die Zahlenzeile (map-counts), dort jedes gewählte Jahr.
  const announcement = !playing && (fullscreen.on || haltedYear === year) ? `${year}: ${countText}` : "";
  const outside = fullscreen.on ? "hidden" : "";

  return (
    // Telefon: erst Jahr und Karte, dann Zahlen und Listen (max-sm:order-*).
    <div
      ref={overlayRef}
      className={fullscreen.on ? MAP_FULLSCREEN_CLASS : "flex flex-col gap-3"}
      data-testid="map-explorer"
      data-fullscreen={fullscreen.on ? "true" : undefined}
    >
      <p role="status" className="sr-only" data-testid="map-announce">
        {announcement}
      </p>
      {/* Jahr */}
      <div className={`card p-3 ${fullscreen.on ? "shrink-0 space-y-1 py-2" : "space-y-2"}`} role="group" aria-label="Zeitreise: Jahr wählen" data-testid="map-timeline">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-baseline gap-2">
            <span className="text-sm muted max-sm:sr-only">Jahr</span>
            <output
              htmlFor={`${ids}-year`}
              // <output> sagt Änderungen sonst von selbst an — beim Abspielen jedes Jahr.
              aria-live="off"
              className="min-w-[4ch] font-serif text-2xl font-semibold tabular-nums"
              data-testid="map-year"
            >
              {year}
            </output>
          </div>
          {/* Läuft nie von selbst an, nur auf Knopfdruck — deshalb auch bei
              „Bewegung reduzieren“ vorhanden. */}
          <button
            type="button"
            className="btn-secondary min-w-11"
            onClick={togglePlay}
            aria-pressed={playing}
            disabled={empty}
            data-testid="map-play"
          >
            <span aria-hidden>{playing ? "❚❚" : "▶"}</span>
            {playing ? "Pause" : paused ? "Weiter" : "Abspielen"}
          </button>
          <PhoneToolsButton
            open={toolsOpen}
            onToggle={() => setToolsOpen((o) => !o)}
            controls={`${ids}-tools ${ids}-steps`}
            testId="map-tools-toggle"
          >
            <span>
              Mehr<span className="sr-only">: Tempo, Jahr eingeben, schrittweise</span>
            </span>
          </PhoneToolsButton>
          <div id={`${ids}-tools`} className={phoneToolsClass(toolsOpen)}>
          <label className="flex items-center gap-2 text-sm">
            <span className="muted">Tempo</span>
            <select className="field py-1" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} data-testid="map-speed">
              {SPEEDS.map((s, i) => (
                <option key={s.label} value={i}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <HelpLink to="karteAbspielen" compact label="Wie funktionieren Abspielen und Vollbild?" />
          {fullscreen.on && (
            <button
              type="button"
              className="btn-secondary"
              aria-expanded={listOpen}
              aria-controls={`${ids}-aside`}
              onClick={() => setListOpen((o) => !o)}
              data-testid="map-list-toggle"
            >
              <DisclosureIcon />
              <span>
                Liste<span className="sr-only">: Wer lebte {listYear}?</span>
              </span>
            </button>
          )}
          {history.length > 0 && <HistoryToggle on={historyOn} onChange={setHistoryOn} testId="map-history-toggle" className="text-sm" />}
          <form
            className="flex items-center gap-2 text-sm sm:ml-auto"
            // Außerhalb der Spanne nicht blockieren, sondern begrenzen (commitYearDraft).
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              commitYearDraft();
            }}
          >
            <label htmlFor={`${ids}-year-input`} className="muted">
              Gehe zu
            </label>
            <input
              id={`${ids}-year-input`}
              type="number"
              inputMode="numeric"
              min={yearMin}
              max={yearMax}
              step={1}
              value={yearDraft}
              onChange={(e) => setYearDraft(e.target.value)}
              // Schon beim Hineintippen anhalten: sonst überschriebe der
              // nächste Takt Markierung und Eingabe.
              onFocus={() => {
                if (!playing) return;
                setPlaying(false);
                setPaused(true);
              }}
              onBlur={commitYearDraft}
              className="field w-24 tabular-nums"
              aria-describedby={`${ids}-year-range`}
              disabled={empty}
              data-testid="map-year-input"
            />
            <span id={`${ids}-year-range`} className="sr-only">
              Jahr zwischen {yearMin} und {yearMax}, mit Eingabetaste übernehmen
            </span>
          </form>
          </div>
        </div>

        {/* Zeitstrahl: Lebende je Jahr, darunter der Regler über die ganze Spanne */}
        <div className="flex items-center gap-2">
          <span aria-hidden className="hidden text-xs tabular-nums muted sm:inline">
            {yearMin}
          </span>
          <div className="min-w-0 flex-1">
            <Timeline counts={timeline} index={year - yearMin} />
            {historyOn && history.length > 0 && <HistoryMarks events={history} yearMin={yearMin} yearMax={yearMax} />}
            <input
              id={`${ids}-year`}
              type="range"
              min={yearMin}
              max={yearMax}
              step={1}
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              onKeyDown={onSliderKey}
              aria-label="Jahr"
              aria-valuetext={`${year}: ${snap.alive} ${snap.alive === 1 ? "Person lebte" : "Personen lebten"}`}
              aria-keyshortcuts="PageUp PageDown Home End"
              className="block h-11 w-full min-w-0 cursor-pointer text-base"
              data-testid="map-year-slider"
              disabled={empty}
            />
            <div aria-hidden className="flex justify-between text-xs tabular-nums muted sm:hidden">
              <span>{yearMin}</span>
              <span>{yearMax}</span>
            </div>
          </div>
          <span aria-hidden className="hidden text-xs tabular-nums muted sm:inline">
            {yearMax}
          </span>
        </div>

        <div
          id={`${ids}-steps`}
          className={`flex flex-wrap items-center justify-center gap-1 ${
            toolsOpen ? (fullscreen.on ? "sm:hidden" : "") : fullscreen.on ? "hidden" : "max-sm:hidden"
          }`}
          role="group"
          aria-label="Jahr schrittweise"
        >
          {(
            [
              [-10, "−10", " Jahre zurück"],
              [-1, "−1", " Jahr zurück"],
              [1, "+1", " Jahr weiter"],
              [10, "+10", " Jahre weiter"],
            ] as const
          ).map(([d, text, rest]) => (
            <button
              key={d}
              type="button"
              className="btn-secondary min-h-11 min-w-11 tabular-nums"
              onClick={() => setYear((y) => y + d)}
              disabled={empty || (d < 0 ? year <= yearMin : year >= yearMax)}
              data-testid={`map-step-${d > 0 ? "plus" : "minus"}${Math.abs(d)}`}
            >
              {text}
              <span className="sr-only">{rest}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Zahlen für das Jahr */}
      <div className={`flex flex-col gap-3 max-sm:order-1 ${outside}`}>
      <p className="text-sm" aria-live={playing ? "off" : "polite"} data-testid="map-counts">
        <span className="font-medium">{snap.alive}</span> {snap.alive === 1 ? "Person lebte" : "Personen lebten"} {year}
        {snap.alive > 0 && (
          <>
            {" — "}
            <span data-testid="map-count-placed">{placed}</span> an {snap.groups.length}{" "}
            {snap.groups.length === 1 ? "Ort" : "Orten"} der Karte,{" "}
            <button type="button" className="link" onClick={() => select({ kind: "noPlace" })} data-testid="map-count-noplace">
              {snap.noPlace} ohne bekannten Ort
            </button>
            {snap.unmapped > 0 && (
              <>
                ,{" "}
                <button type="button" className="link" onClick={() => select({ kind: "unmapped" })} data-testid="map-count-unmapped">
                  {snap.unmapped} mit Ort, der nicht auf der Karte ist
                </button>
              </>
            )}
          </>
        )}
        {payload.undated > 0 && <span className="muted"> · {payload.undated} ohne Lebensdaten (nicht auf der Karte)</span>}
      </p>

      {historyOn && history.length > 0 && <HistoryYearLine year={listYear} events={historyYear.shown} foreign={historyYear.foreign} />}

      <YearEventsLine year={listYear} events={yearEvents} persons={payload.persons} />
      </div>

      <div
        className={
          fullscreen.on
            ? "flex min-h-0 flex-1 flex-col gap-2 sm:flex-row"
            : "grid gap-3 max-sm:contents lg:grid-cols-[minmax(0,1fr)_18rem] 2xl:grid-cols-[minmax(0,1fr)_22rem]"
        }
      >
        {/* Karte: füllt die Breite, Höhe nach Seitenverhältnis (Telefon hochkant
            4:5, sonst 16:10), höchstens gut drei Viertel der Bildschirmhöhe. */}
        <div className={`relative min-w-0 ${fullscreen.on ? "flex min-h-0 flex-1 flex-col" : ""}`}>
          <div
            ref={wrapRef}
            className={`map-frame w-full ${fullscreen.on ? "min-h-0 flex-1" : "aspect-[4/5] max-h-[78vh] min-h-[300px] sm:aspect-[16/10]"}`}
          >
            <svg
              ref={svgRef}
              viewBox={[box.x, box.y, box.w, box.h].map((v) => v.toFixed(2)).join(" ")}
              // Projektion: letzte Gleitkommastelle kann zwischen Server und Browser abweichen.
              suppressHydrationWarning
              width="100%"
              height="100%"
              className="absolute inset-0 block cursor-grab touch-none select-none focus-visible:outline-none active:cursor-grabbing"
              role="img"
              aria-label={`Karte (heutige Grenzen): ${plural(placed, "Person", "Personen")} an ${plural(snap.groups.length, "Ort", "Orten")} im Jahr ${year}. Mit Pfeiltasten verschieben, Plus und Minus zoomen. Die Orte stehen auch in der Liste unter der Karte.`}
              tabIndex={0}
              onKeyDown={onMapKey}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              data-testid="map-svg"
            >
              <defs>
                <LinePatterns unit={unitsPerPx} />
              </defs>
              <MapBackdrop
                id={`${ids}-map`}
                countries={countries}
                box={box}
                size={size}
                avoid={mounted ? layout.avoid : []}
                countriesTestId="map-countries"
              />
              <g>
                {mounted && drawGroups.map((g) => {
                  const [x, y] = projected[g.place];
                  const n = g.persons.length;
                  const rPx = radiusPx(n);
                  const r = rPx * unitsPerPx;
                  const selected = selection?.kind === "place" && selection.place === g.place;
                  return (
                    <g
                      key={g.place}
                      className="map-dot cursor-pointer"
                      data-testid="map-circle"
                      data-place={payload.places[g.place].label}
                      data-count={n}
                      data-selected={selected ? "true" : undefined}
                      onClick={() => {
                        if (dragged.current > 6) return;
                        select({ kind: "place", place: g.place });
                      }}
                    >
                      <title>{groupText(g)}</title>
                      {/* weicher Schatten, leicht nach unten versetzt */}
                      <circle cx={x} cy={y + 1.5 * unitsPerPx} r={r + 1 * unitsPerPx} fill="var(--map-shadow)" />
                      <Pie cx={x} cy={y} r={r} weights={g.weights} showLines={showLines} />
                      <circle
                        className="map-dot-edge"
                        cx={x}
                        cy={y}
                        r={r}
                        fill="none"
                        stroke="var(--map-dot-edge)"
                        strokeWidth={1.5}
                        vectorEffect="non-scaling-stroke"
                      />
                      {selected && (
                        <>
                          <circle cx={x} cy={y} r={r + 4 * unitsPerPx} fill="none" stroke="var(--map-halo)" strokeWidth={5} vectorEffect="non-scaling-stroke" />
                          <circle cx={x} cy={y} r={r + 4 * unitsPerPx} fill="none" stroke="var(--map-ring)" strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
                        </>
                      )}
                      {rPx >= 11 && (
                        <text
                          x={x}
                          y={y}
                          dy="0.35em"
                          textAnchor="middle"
                          fontSize={Math.min(15, Math.max(10.5, rPx * 0.5)) * unitsPerPx}
                          fontWeight={700}
                          fill="#fff"
                          stroke="rgb(0 0 0 / 0.6)"
                          strokeWidth={2.6 * unitsPerPx}
                          strokeLinejoin="round"
                          paintOrder="stroke"
                          pointerEvents="none"
                          className="tabular-nums"
                        >
                          {n}
                        </text>
                      )}
                    </g>
                  );
                })}
              </g>
              {/* Ortsnamen über den Kreisen, nur wo Platz ist (nicht anklickbar) */}
              {mounted && layout.labels.length > 0 && (
                <g
                  aria-hidden
                  pointerEvents="none"
                  fill="var(--map-place-label)"
                  stroke="var(--map-halo)"
                  strokeLinejoin="round"
                  fontWeight={600}
                  data-testid="map-place-labels"
                >
                  {layout.labels.map((l) => (
                    <text
                      key={l.place}
                      x={box.x + l.x * unitsPerPx}
                      y={box.y + l.y * unitsPerPx}
                      dy="0.35em"
                      textAnchor={l.anchor}
                      fontSize={PLACE_LABEL_PX * unitsPerPx}
                      strokeWidth={3 * unitsPerPx}
                      paintOrder="stroke"
                    >
                      {shortPlace(payload.places[l.place].label)}
                    </text>
                  ))}
                </g>
              )}
            </svg>

            {/* Kartenbedienung */}
            <MapZoomButtons onZoom={zoomBy} />
            <MapToolGroup className="absolute left-2 top-2" role="group" aria-label="Ausschnitt">
              {([...(dataBox ? (["data"] as const) : []), "europe", "world"] as const).map((v) => (
                <MapToolButton key={v} aria-pressed={viewName === v} onClick={() => showView(v)} data-testid={`map-view-${v}`}>
                  {v === "data" ? "Orte" : v === "europe" ? "Europa" : "Welt"}
                </MapToolButton>
              ))}
            </MapToolGroup>
            <MapFullscreenButton on={fullscreen.on} onToggle={fullscreen.toggle} />
            <MapYear year={year} note={fullscreen.on ? countText : undefined} />
            <MapBordersNote testId="map-borders-note" />
            <MapScale box={box} width={size.w} />
          </div>
          {!countries && <p className="mt-1 text-xs muted">Karte wird geladen …</p>}
        </div>

        {/* Personen am gewählten Ort */}
        <aside
          id={`${ids}-aside`}
          className={`card min-w-0 space-y-2 p-3 max-sm:order-2 ${
            fullscreen.on ? (listOpen ? "max-h-[40%] shrink-0 overflow-y-auto sm:max-h-none sm:w-80" : "hidden") : ""
          }`}
          aria-labelledby={`${ids}-panel`} data-testid="map-panel">
          <div className="flex items-center gap-2">
            <h2 id={`${ids}-panel`} ref={panelHeadingRef} tabIndex={-1} className="font-serif text-lg font-semibold focus:outline-none">
              {panelTitle ?? `Wer lebte ${listYear}?`}
            </h2>
            <HelpLink to="zeitreise" compact label="Wie funktioniert die Zeitreise?" />
            {fullscreen.on && (
              <button
                type="button"
                className="btn-link ml-auto inline-flex min-h-11 items-center px-2 text-sm"
                onClick={() => {
                  setListOpen(false);
                  svgRef.current?.focus({ preventScroll: true });
                }}
                data-testid="map-list-close"
              >
                Schließen
              </button>
            )}
          </div>
          <p className="text-sm" data-testid="map-panel-count">
            <span className="font-medium">{panelRows.length}</span>{" "}
            {selection
              ? `${panelRows.length === 1 ? "Person" : "Personen"} im Jahr ${listYear}`
              : `${panelRows.length === 1 ? "Person lebte" : "Personen lebten"} ${listYear}`}
            {selection?.kind === "place" && payload.places[selection.place]?.precision !== "PLACE" && (
              <span className="muted"> · nur {payload.places[selection.place].precision === "REGION" ? "die Region" : "das Land"} bekannt</span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <label className="flex items-center gap-1.5">
              <span className="muted">Ordnen</span>
              <select
                className="field py-1"
                value={effectiveSort}
                onChange={(e) => setSort(e.target.value as LivedSort)}
                data-testid="map-lived-sort"
              >
                {!selection && <option value="place">nach Ort</option>}
                <option value="name">nach Name</option>
                <option value="age">nach Alter</option>
              </select>
            </label>
            {selection ? (
              <button type="button" className="btn-link" onClick={() => setSelection(null)} data-testid="map-panel-all">
                Alle Orte zeigen
              </button>
            ) : (
              <span className="text-xs muted">Kreis antippen filtert nach Ort.</span>
            )}
          </div>
          {panelRows.length === 0 ? (
            <p className="text-sm muted">Niemand aus dieser Auswahl lebte {listYear}.</p>
          ) : (
            <ul className={`space-y-1 text-sm ${fullscreen.on ? "" : "max-h-[50vh] overflow-auto lg:max-h-[min(60vh,40rem)] 2xl:max-h-[calc(78vh-11rem)]"}`} data-testid="map-panel-list">
              {shownGroups.map((g) => (
                <li key={g.key}>
                  {g.label && (
                    <p className="sticky top-0 mt-1 flex items-baseline justify-between gap-2 bg-surface py-0.5 text-xs font-semibold" data-testid="map-lived-group">
                      {g.place !== null && g.place >= 0 ? (
                        <button type="button" className="link-title min-w-0 text-left font-semibold" onClick={() => select({ kind: "place", place: g.place! })}>
                          {g.label}
                        </button>
                      ) : (
                        <span className="min-w-0 muted">{g.label}</span>
                      )}
                      <span className="shrink-0 tabular-nums muted">
                        {g.total}
                        <span className="sr-only"> {g.total === 1 ? "Person" : "Personen"}</span>
                      </span>
                    </p>
                  )}
                  <ul className="space-y-1">
                    {g.rows.map((r) => (
                      <LivedRow
                        key={r.i}
                        row={r}
                        person={payload.persons[r.i]}
                        place={effectiveSort === "place" || selection ? null : placeLabelOf(payload, r.at)}
                        showLines={showLines}
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
          {!showAllLived && panelRows.length > LIST_LIMIT && (
            <button type="button" className="btn-link" onClick={() => setShowAllLived(true)} data-testid="map-lived-more">
              Alle {panelRows.length} zeigen
            </button>
          )}
          <p className="text-xs muted">
            Alter = Jahr minus Geburtsjahr (ersatzweise Taufe), „etwa“ bei ungenauen Daten. Wer im Jahr lebte und wo, zählt
            wie die Karte.
          </p>
        </aside>
      </div>

      {/* Legende und Ortsliste untereinander: die Liste ist meist viel länger */}
      <div className={fullscreen.on ? "hidden" : "grid gap-3 max-sm:order-3"}>
      <div className="card space-y-2 p-3 text-sm" data-testid="map-legend">
        <p className="font-medium">Legende</p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1">
          {showLines &&
            LINE_KEYS.map((k) => (
              <li key={k} className="flex items-center gap-1.5" data-line={k}>
                <Swatch category={k} />
                <LineCode line={k} />
                <span>
                  {LINE_LABEL[k]}
                  {grandparents?.[k] ? <span className="muted">: {grandparents[k]!.name}</span> : <span className="muted">: nicht erfasst</span>}
                </span>
              </li>
            ))}
          <li className="flex items-center gap-1.5">
            <Swatch category="none" />
            <span>{showLines ? "keine Ahnenlinie" : "Personen"}</span>
          </li>
        </ul>
        <p className="text-xs muted">
          Kreisfläche ~ Anzahl der Personen (sehr große Kreise begrenzt), Zahl im Kreis ab einigen Personen, Ortsname
          daneben, wo Platz ist. Muster und Kurzzeichen unterscheiden die Linien zusätzlich zur Farbe; gemischte Orte als
          Tortenstücke. Jede lebende Person steht am zuletzt bekannten Ort — Regeln unter „Wie wird gezählt?“.
        </p>
      </div>

      {/* Ortsliste: dieselbe Information ohne Karte */}
      <section aria-labelledby={`${ids}-list`} className="card p-3" data-testid="map-place-list">
        <h2 id={`${ids}-list`} className="font-serif text-lg font-semibold">
          Orte im Jahr {year}
        </h2>
        {snap.groups.length === 0 ? (
          <p className="text-sm muted">Keine Person mit bekanntem Ort in diesem Jahr.</p>
        ) : (
          <>
          <div className="flow-list mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs muted">
                  <th scope="col" className="py-1 pr-2 font-medium">
                    Ort
                  </th>
                  <th scope="col" className="py-1 pr-2 text-right font-medium">
                    Personen
                  </th>
                  {showLines && (
                    <th scope="col" className="py-1 font-medium">
                      Linien
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => (
                  <tr key={g.place} className="border-t border-stone-200 dark:border-stone-800" data-testid="map-place-row">
                    <td className="py-1 pr-2">
                      <button type="button" className="link-title text-left" onClick={() => select({ kind: "place", place: g.place })}>
                        {payload.places[g.place].label}
                      </button>
                    </td>
                    <td className="py-1 pr-2 text-right tabular-nums">{g.persons.length}</td>
                    {showLines && (
                      <td className="py-1">
                        <span className="flex flex-wrap gap-1">
                          {LINE_KEYS.filter((k) => g.perLine[k] > 0).map((k) => (
                            <span key={k} className="inline-flex items-center gap-0.5">
                              <LineCode line={k} />
                              <span className="tabular-nums">{g.perLine[k]}</span>
                            </span>
                          ))}
                        </span>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {snap.groups.length > rows.length && (
            <button type="button" className="btn-link mt-2" onClick={() => setShowAllRows(true)}>
              Alle {snap.groups.length} Orte zeigen
            </button>
          )}
          </>
        )}
      </section>
      </div>
    </div>
  );
}

/**
 * Zeitstrahl über dem Regler: je Jahr ein Balken mit der Zahl der Lebenden,
 * das gewählte Jahr hervorgehoben (zusätzlich zur Farbe volle Höhe der Marke).
 * Nur Schmuck — dieselbe Zahl sagt der Regler (aria-valuetext).
 */
function Timeline({ counts, index }: { counts: number[]; index: number }) {
  const max = Math.max(1, ...counts);
  const H = 24;
  const d = counts
    .map((c, i) => (c > 0 ? `M${i} ${H}V${(H - (c / max) * H).toFixed(2)}H${i + 1}V${H}Z` : ""))
    .join("");
  return (
    // Der Daumen des Reglers läuft um seine halbe Breite eingerückt — daher der Rand.
    <div aria-hidden className="px-2" data-testid="map-timeline-bars">
      <svg viewBox={`0 0 ${Math.max(1, counts.length)} ${H}`} preserveAspectRatio="none" className="block h-6 w-full">
        <path d={d} className="fill-accent-600/30 dark:fill-accent-300/35" />
        {index >= 0 && index < counts.length && (
          <rect x={index} y={0} width={1} height={H} className="fill-accent-700 dark:fill-accent-300" />
        )}
      </svg>
    </div>
  );
}

/**
 * Zeitgeschichte am Zeitstrahl: feine Marken unter den Balken — Zeiträume als
 * Band, Einzeljahre als schmaler Strich; überschneidende Ereignisse in
 * eigenen Bahnen. Nur Schmuck — die Zeile „Zeitgeschichte <Jahr>“ nennt die
 * Ereignisse des gewählten Jahres.
 */
function HistoryMarks({ events, yearMin, yearMax }: { events: HistoryEvent[]; yearMin: number; yearMax: number }) {
  const n = Math.max(1, yearMax - yearMin + 1);
  const lanes = historyLanes(events.filter((e) => e.from <= yearMax && lastYear(e) >= yearMin));
  if (lanes.length === 0) return null;
  const laneCount = Math.max(...lanes.map((l) => l.lane)) + 1;
  const LANE = 2;
  const H = laneCount * LANE + (laneCount - 1);
  return (
    <div aria-hidden className="px-2" data-testid="map-history-marks">
      <svg viewBox={`0 0 ${n} ${H}`} preserveAspectRatio="none" className="block w-full" style={{ height: `${laneCount * 3 + 1}px` }}>
        {lanes.map(({ event: e, lane }) => {
          const from = Math.max(e.from, yearMin) - yearMin;
          const to = Math.min(lastYear(e), yearMax) - yearMin + 1;
          return (
            <rect
              key={e.id}
              x={from}
              y={lane * (LANE + 1)}
              width={to - from}
              height={LANE}
              className="fill-amber-600/70 dark:fill-amber-400/70"
            >
              <title>{`${e.title} (${formatHistoryYears(e)})${e.aiUnconfirmed ? ` – ${AI_UNCONFIRMED_LABEL}` : ""}`}</title>
            </rect>
          );
        })}
      </svg>
    </div>
  );
}

function HistoryYearItems({ events }: { events: HistoryEvent[] }) {
  return events.map((e, i) => (
    <span key={e.id} data-testid="map-history-item" title={[HISTORY_KIND_LABEL[e.kind], e.region ? `gilt für ${e.region}` : null, e.description].filter(Boolean).join(" · ")}>
      {e.title} <span className="whitespace-nowrap tabular-nums muted">({formatHistoryYears(e)})</span>
      {e.aiUnconfirmed && <HistoryAiNote testId="map-history-ai" className="ml-1" />}
      {i < events.length - 1 && <span aria-hidden className="muted"> ·</span>}
    </span>
  ));
}

/**
 * Zeile „Zeitgeschichte <Jahr>: …“ — Ereignisse, die das gewählte Jahr
 * berühren: zuerst die zu den Orten der Lebenden passenden, dann die
 * „überall“ geltenden; Ereignisse anderer Gegenden eingeklappt. Hintergrund,
 * keine Aussage über Personen.
 */
function HistoryYearLine({ year, events, foreign }: { year: number; events: HistoryEvent[]; foreign: HistoryEvent[] }) {
  return (
    <div className="space-y-1 text-sm" data-testid="map-history">
      <p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
        <span className="font-medium text-amber-800 dark:text-amber-300">Zeitgeschichte {year}:</span>
        {events.length === 0 ? (
          <span className="muted" data-testid="map-history-none">
            {foreign.length === 0 ? "kein Ereignis aus der Liste" : "kein Ereignis aus der Gegend der Personen"}
          </span>
        ) : (
          <HistoryYearItems events={events} />
        )}
        <HelpLink to="zeitgeschichteKarte" compact label="Was zeigt die Zeitgeschichte?" className="self-center" />
      </p>
      {foreign.length > 0 && (
        <details data-testid="map-history-foreign">
          <summary className="disclosure gap-1 text-accent-700 max-md:py-2.5 dark:text-accent-300">
            <DisclosureIcon />
            {foreign.length === 1 ? "1 Ereignis anderer Gegenden" : `${foreign.length} Ereignisse anderer Gegenden`}
          </summary>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
            <HistoryYearItems events={foreign} />
          </p>
        </details>
      )}
    </div>
  );
}

/** Eine Zeile der Liste „Wer lebte …?“: Name (Link), Alter, Ort, Linien. */
function LivedRow({
  row,
  person: p,
  place,
  showLines,
}: {
  row: LivedEntry;
  person: MapPerson;
  place: string | null;
  showLines: boolean;
}) {
  return (
    <li className="flex items-start justify-between gap-2" data-testid="map-lived-row">
      <span className="min-w-0">
        <Link href={`/people/${p.id}`} className="link-title">
          {p.n}
        </Link>
        <span className="block text-xs muted">
          <span data-testid="map-lived-age">{formatAge(row.age)}</span>
          {place ? <> · {place}</> : p.life ? <> · {p.life}</> : null}
        </span>
      </span>
      {showLines && p.ln ? (
        <span className="flex shrink-0 gap-0.5" aria-label={linesFromBits(p.ln).map((k) => LINE_LABEL[k]).join(", ")}>
          {linesFromBits(p.ln).map((k) => (
            <LineCode key={k} line={k} />
          ))}
        </span>
      ) : null}
    </li>
  );
}

/** Zeile „In diesem Jahr“: Geburten, Hochzeiten, Todesfälle — Zahl, Namen aufklappbar. */
function YearEventsLine({ year, events, persons }: { year: number; events: YearEvents; persons: MapPerson[] }) {
  const byName = (a: number, b: number) => persons[a].n.localeCompare(persons[b].n, "de");
  const births = [...events.births].sort(byName);
  const deaths = [...events.deaths].sort(byName);
  const marriages = [...events.marriages].sort((a, b) => byName(a[0], b[0]));
  const total = births.length + deaths.length + marriages.length;
  const link = (i: number) => (
    <Link href={`/people/${persons[i].id}`} className="link-title">
      {persons[i].n}
    </Link>
  );
  const column = (title: string, items: React.ReactNode[], testId: string) => (
    <div data-testid={testId}>
      <p className="font-medium">{title}</p>
      {items.length === 0 ? (
        <p className="muted">keine</p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((it, k) => (
            <li key={k}>{it}</li>
          ))}
        </ul>
      )}
    </div>
  );
  return (
    <details className="card p-3 text-sm" data-testid="map-year-events">
      <summary className="disclosure">
        <DisclosureIcon />
        <span className="min-w-0">
          <span className="font-medium">In diesem Jahr ({year}):</span>{" "}
          <span data-testid="map-year-events-summary">
            {plural(births.length, "Geburt", "Geburten")} · {plural(marriages.length, "Hochzeit", "Hochzeiten")} ·{" "}
            {plural(deaths.length, "Todesfall", "Todesfälle")}
          </span>
          {total > 0 && <span className="muted"> — Namen zeigen</span>}
        </span>
      </summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        {column(
          "Geburten",
          births.map((i) => (
            <>
              {link(i)}
              {persons[i].bt ? <span className="muted"> (Taufe)</span> : persons[i].ba ? <span className="muted"> (ungenau)</span> : null}
            </>
          )),
          "map-year-births",
        )}
        {column(
          "Hochzeiten",
          marriages.map(([a, b]) => (
            <>
              {link(a)}
              {b >= 0 ? <> und {link(b)}</> : null}
            </>
          )),
          "map-year-marriages",
        )}
        {column("Todesfälle", deaths.map((i) => link(i)), "map-year-deaths")}
      </div>
      <p className="mt-2 text-xs muted">
        Geburt ersatzweise Taufe, Tod ersatzweise Beerdigung; Hochzeiten nur, wenn du beide Partner sehen darfst.
      </p>
    </details>
  );
}

/** Muster je Linie — damit die Linie nicht nur an der Farbe hängt. */
function LinePatterns({ unit }: { unit: number }) {
  const s = 6 * unit;
  const w = 1.6 * unit;
  return (
    <>
      <pattern id="map-pat-FF" width={s} height={s} patternUnits="userSpaceOnUse">
        <rect width={s} height={s} fill={lineColor("FF")} />
      </pattern>
      <pattern id="map-pat-FM" width={s} height={s} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width={s} height={s} fill={lineColor("FM")} />
        <rect width={w} height={s} fill="rgb(255 255 255 / 0.45)" />
      </pattern>
      <pattern id="map-pat-MF" width={s} height={s} patternUnits="userSpaceOnUse">
        <rect width={s} height={s} fill={lineColor("MF")} />
        <circle cx={s / 2} cy={s / 2} r={w * 0.8} fill="rgb(255 255 255 / 0.5)" />
      </pattern>
      <pattern id="map-pat-MM" width={s} height={s} patternUnits="userSpaceOnUse">
        <rect width={s} height={s} fill={lineColor("MM")} />
        <rect width={s} height={w} fill="rgb(0 0 0 / 0.22)" />
      </pattern>
      <pattern id="map-pat-none" width={s} height={s} patternUnits="userSpaceOnUse">
        <rect width={s} height={s} fill={lineColor("none")} />
      </pattern>
    </>
  );
}

function fillOf(cat: LineKey | "none", showLines: boolean) {
  return `url(#map-pat-${showLines ? cat : "none"})`;
}

function Pie({
  cx,
  cy,
  r,
  weights,
  showLines,
}: {
  cx: number;
  cy: number;
  r: number;
  weights: PlaceGroup["weights"];
  showLines: boolean;
}) {
  const parts = showLines ? CATEGORIES.filter((c) => weights[c] > 0) : (["none"] as const);
  const total = parts.reduce((s, c) => s + (showLines ? weights[c] : 0), 0);
  if (parts.length <= 1 || total <= 0) {
    return <circle cx={cx} cy={cy} r={r} fill={fillOf(parts[0] ?? "none", showLines)} />;
  }
  let angle = -Math.PI / 2;
  return (
    <>
      {parts.map((c) => {
        const a = (weights[c] / total) * Math.PI * 2;
        const x0 = cx + r * Math.cos(angle);
        const y0 = cy + r * Math.sin(angle);
        angle += a;
        const x1 = cx + r * Math.cos(angle);
        const y1 = cy + r * Math.sin(angle);
        const large = a > Math.PI ? 1 : 0;
        return <path key={c} d={`M${cx} ${cy}L${x0} ${y0}A${r} ${r} 0 ${large} 1 ${x1} ${y1}Z`} fill={fillOf(c, true)} />;
      })}
    </>
  );
}

function Swatch({ category }: { category: LineKey | "none" }) {
  const style: CSSProperties = { background: lineColor(category) };
  if (category === "FM") style.backgroundImage = "repeating-linear-gradient(45deg, rgb(255 255 255 / 0.45) 0 2px, transparent 2px 6px)";
  if (category === "MF") style.backgroundImage = "radial-gradient(circle, rgb(255 255 255 / 0.5) 1.3px, transparent 1.5px)";
  if (category === "MF") style.backgroundSize = "6px 6px";
  if (category === "MM") style.backgroundImage = "repeating-linear-gradient(0deg, rgb(0 0 0 / 0.22) 0 2px, transparent 2px 6px)";
  return <span aria-hidden className="inline-block h-4 w-4 shrink-0 rounded-full ring-1 ring-white/80" style={style} />;
}
