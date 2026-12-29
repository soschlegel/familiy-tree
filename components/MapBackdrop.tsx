"use client";

import { memo, useEffect, useMemo, useState, type ButtonHTMLAttributes, type ReactNode } from "react";

import { loadCountries, type Country } from "@/lib/map/countries";
import { borderPx, formatKm, graticuleStep, mainBounds, placeLabels, scaleBar, textWidth, type Rect } from "@/lib/map/labels";
import { MAX_LAT, project, WORLD, type ViewBox } from "@/lib/map/projection";
import { FULLSCREEN_BUTTON_CLASS, FullscreenIcon } from "./TreeViewSwitch";

/**
 * Gemeinsamer Kartengrund der SVG-Karten (MapExplorer, LifePathMap,
 * PlaceMiniMap) und ihre Bedienelemente. Gezeichnet wird in Schichten, von
 * unten nach oben: Gradnetz, heller Küstensaum, feine Küstenlinie, Länder
 * (Fläche und ruhige Grenzen), Ländernamen. Das Meer ist der Hintergrund des
 * Rahmens (`.map-frame` in app/globals.css). Linienstärken und Schrift
 * rechnen in Bildschirmpunkten (`unit` = Karteneinheiten je Pixel), damit
 * sie bei jeder Zoomstufe gleich wirken; Grenzen und Gradnetz werden je
 * Zoomstufe feiner bzw. dichter. Farben über `--map-*`.
 */

/** Ländergrenzen laden (einmal je Seite, lib/map/countries.ts). */
export function useCountries(): Country[] | null {
  const [countries, setCountries] = useState<Country[] | null>(null);
  useEffect(() => {
    let alive = true;
    void loadCountries().then((c) => alive && setCountries(c));
    return () => {
      alive = false;
    };
  }, []);
  return countries;
}

/** Die Länderpfade — einmal erzeugt, auch bei jedem Verschieben unverändert. */
const Shapes = memo(function Shapes({ countries, titles }: { countries: Country[]; titles: boolean }) {
  return countries.map((c) => (
    <path key={c.id + c.d.length} d={c.d}>
      {titles && <title>{c.name}</title>}
    </path>
  ));
});

/**
 * Bereiche, die die schwebenden Bedienelemente belegen (Ausschnitt-Leiste
 * oben links, Vollbild und darunter Zoom oben rechts, „heutige Grenzen“ und
 * — mit `year` — darüber das Jahr unten links, Maßstab unten rechts) — Beschriftungen bleiben dort weg, damit nichts verdeckt wird.
 */
export function overlayRects(size: { w: number; h: number }, opts: { toolbarWidth?: number; zoom?: boolean; year?: boolean } = {}): Rect[] {
  const { toolbarWidth = 200, zoom = true, year = false } = opts;
  const r: Rect[] = [
    { x0: 0, y0: 0, x1: toolbarWidth, y1: 56 },
    { x0: 0, y0: size.h - 34, x1: 120, y1: size.h },
    { x0: size.w - 140, y0: size.h - 44, x1: size.w, y1: size.h },
  ];
  if (zoom) r.push({ x0: size.w - 160, y0: 0, x1: size.w, y1: 60 }, { x0: size.w - 56, y0: 0, x1: size.w, y1: 156 });
  if (year) r.push({ x0: 0, y0: size.h - 130, x1: 175, y1: size.h });
  return r;
}

type CountryLabel = { key: string; x: number; y: number; text: string; fontPx: number };

/** Ländernamen, die in ihr Land passen, ohne Überlappung (wichtigste = größte zuerst). */
function countryLabels(
  countries: Country[],
  bounds: (Rect | null)[],
  box: ViewBox,
  size: { w: number; h: number },
  avoid: Rect[],
): CountryLabel[] {
  const unit = box.w / size.w;
  const items: (CountryLabel & { rect: Rect; area: number })[] = [];
  countries.forEach((c, i) => {
    const b = bounds[i];
    if (!b) return;
    const wPx = (b.x1 - b.x0) / unit;
    const hPx = (b.y1 - b.y0) / unit;
    if (wPx < 40 || hPx < 14) return;
    const [lx, ly] = c.l ?? [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
    const x = (lx - box.x) / unit;
    const y = (ly - box.y) / unit;
    if (x < 0 || y < 0 || x > size.w || y > size.h) return;
    const fontPx = Math.max(9, Math.min(14, 7.5 + Math.sqrt(wPx * hPx) / 30));
    const text = c.name.toLocaleUpperCase("de-DE");
    const tw = textWidth(text, fontPx, 0.7);
    if (tw > wPx * 0.92) return;
    items.push({
      key: c.id + c.d.length,
      x: lx,
      y: ly,
      text,
      fontPx,
      rect: { x0: x - tw / 2, y0: y - fontPx * 0.6, x1: x + tw / 2, y1: y + fontPx * 0.6 },
      area: wPx * hPx,
    });
  });
  items.sort((a, b) => b.area - a.area);
  const chosen = placeLabels(
    items.map((it) => [it.rect]),
    avoid,
    size,
    10,
    8,
  );
  return items.filter((_, i) => chosen[i] === 0);
}

/** Gradnetz als ein Pfad über den sichtbaren Ausschnitt. */
function graticulePath(box: ViewBox): string {
  const step = graticuleStep(box.w);
  const parts: string[] = [];
  const lonOf = (x: number) => (x / WORLD) * 360 - 180;
  for (let lon = Math.ceil(lonOf(box.x) / step) * step; lon <= lonOf(box.x + box.w); lon += step) {
    const x = ((lon + 180) / 360) * WORLD;
    parts.push(`M${x.toFixed(2)} ${box.y.toFixed(2)}V${(box.y + box.h).toFixed(2)}`);
  }
  const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
  const top = Math.min(MAX_LAT, latOf(box.y));
  const bottom = Math.max(-MAX_LAT, latOf(box.y + box.h));
  for (let lat = Math.ceil(bottom / step) * step; lat <= top; lat += step) {
    const y = project(0, lat)[1];
    parts.push(`M${box.x.toFixed(2)} ${y.toFixed(2)}H${(box.x + box.w).toFixed(2)}`);
  }
  return parts.join("");
}

/**
 * Kartengrund in einem `<svg>`: Gradnetz, Küstensaum, Küstenlinie, Länder,
 * Ländernamen. `avoid` sind Bildschirm-Rechtecke (Kreise, Ortsnamen), die
 * die Ländernamen frei lassen; `countriesTestId` kennzeichnet die Gruppe der
 * Länderflächen (mit Tooltip je Land).
 */
export function MapBackdrop({
  id,
  countries,
  box,
  size,
  avoid = [],
  labels = true,
  countriesTestId,
}: {
  id: string;
  countries: Country[] | null;
  box: ViewBox;
  size: { w: number; h: number };
  avoid?: Rect[];
  labels?: boolean;
  countriesTestId?: string;
}) {
  const list = useMemo(() => countries ?? [], [countries]);
  const bounds = useMemo(() => list.map((c) => mainBounds(c.d)), [list]);
  const unit = box.w / Math.max(1, size.w);
  const shapesId = `${id.replace(/[^\w-]/g, "")}-land`;
  const grid = useMemo(() => graticulePath(box), [box]);
  const names = labels && list.length > 0 ? countryLabels(list, bounds, box, size, avoid) : [];
  return (
    <>
      <defs>
        <g id={shapesId}>
          <Shapes countries={list} titles={false} />
        </g>
      </defs>
      <path d={grid} fill="none" stroke="var(--map-grid)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {/* Küstensaum und Küstenlinie liegen unter den Ländern: Sichtbar bleibt
          nur ihre Meeresseite — an Landgrenzen deckt das Nachbarland sie zu. */}
      <use href={`#${shapesId}`} fill="none" stroke="var(--map-coast-glow)" strokeWidth={9 * unit} strokeLinejoin="round" />
      <use href={`#${shapesId}`} fill="none" stroke="var(--map-coast)" strokeWidth={2.2 * unit} strokeLinejoin="round" />
      <g
        data-testid={countriesTestId}
        fill="var(--map-land)"
        stroke="var(--map-border)"
        strokeWidth={borderPx(box.w) * unit}
        strokeLinejoin="round"
      >
        <Shapes countries={list} titles />
      </g>
      {names.length > 0 && (
        <g
          aria-hidden
          pointerEvents="none"
          fill="var(--map-label)"
          stroke="var(--map-land)"
          strokeLinejoin="round"
          textAnchor="middle"
          style={{ fontFamily: "var(--font-serif), ui-serif, Georgia, serif" }}
        >
          {names.map((n) => (
            <text
              key={n.key}
              x={n.x}
              y={n.y}
              dy="0.35em"
              fontSize={n.fontPx * unit}
              letterSpacing={n.fontPx * 0.14 * unit}
              strokeWidth={2.6 * unit}
              paintOrder="stroke"
            >
              {n.text}
            </text>
          ))}
        </g>
      )}
    </>
  );
}

/** Maßstabsleiste unten rechts (ungefähr, für die Mitte des Ausschnitts). */
export function MapScale({ box, width }: { box: ViewBox; width: number }) {
  const s = scaleBar(box, width);
  if (!s || s.px < 20 || s.px > width / 2) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute bottom-2 right-2 z-[1] rounded-md bg-surface/85 px-1.5 pb-1 pt-0.5 text-[11px] leading-none text-stone-700 shadow-sm backdrop-blur-sm dark:bg-stone-900/80 dark:text-stone-300" data-testid="map-scale">
      <span className="block text-center tabular-nums">{formatKm(s.km)}</span>
      <span className="mt-0.5 block h-1.5 border-x-2 border-b-2 border-stone-600 dark:border-stone-300" style={{ width: `${Math.round(s.px)}px` }} />
    </div>
  );
}

/** Hinweis „heutige Grenzen“ unten links. */
export function MapBordersNote({ testId }: { testId?: string }) {
  return (
    <p className="pointer-events-none absolute bottom-2 left-2 z-[1] rounded-md bg-surface/85 px-1.5 py-0.5 text-[11px] text-stone-600 shadow-sm backdrop-blur-sm dark:bg-stone-900/80 dark:text-stone-300" data-testid={testId}>
      heutige Grenzen
    </p>
  );
}

/** Gruppe von Kartenknöpfen (Ausschnitte, Zoom) als ruhige, schwebende Leiste. */
export function MapToolGroup({
  children,
  vertical = false,
  className = "",
  ...rest
}: { children: ReactNode; vertical?: boolean; className?: string } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`z-[1] flex overflow-hidden rounded-lg border border-stone-300/90 bg-surface/90 shadow-card backdrop-blur-sm dark:border-stone-700 dark:bg-stone-900/85 ${
        vertical ? "flex-col divide-y" : "divide-x"
      } divide-stone-300/80 dark:divide-stone-700 ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/** Knopf in einer MapToolGroup; gedrückt (aria-pressed) wie jedes `.segment` (app/globals.css). */
export function MapToolButton({ className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`segment min-h-11 min-w-11 px-3 text-sm font-medium md:min-h-9 md:min-w-9 ${className}`}
      {...props}
    />
  );
}

/**
 * Überlagerung einer Karte im Vollbild: fest über der ganzen Seite, so hoch
 * wie der sichtbare Bereich, mit Abstand zu Kerbe und Gestenleiste — wie im
 * Stammbaum (Zustand und Stilllegen der Seite: useTreeFullscreen). `!m-0`:
 * Die Seite setzt ihren Teilen Abstände (`space-y-4`), die auch hier gälten.
 */
export const MAP_FULLSCREEN_CLASS =
  "fixed inset-0 z-[60] !m-0 flex h-[100dvh] flex-col gap-2 bg-paper pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))]";

/** Knopf „Vollbild“ rechts oben in der Karte, in Aussehen und Verhalten wie im Stammbaum. */
export function MapFullscreenButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      data-testid="map-fullscreen"
      aria-pressed={on}
      aria-label={on ? "Vollbild beenden" : "Vollbild"}
      onClick={onToggle}
      title={on ? "Zurück zur normalen Ansicht (Escape)" : "Karte bildschirmfüllend zeigen"}
      className={FULLSCREEN_BUTTON_CLASS}
    >
      <FullscreenIcon exit={on} />
      {/* Telefon: kurz, damit der Knopf neben die Ausschnitt-Leiste passt;
          auf sehr schmalen nur das Symbol. */}
      <span className="max-[359px]:hidden">
        {on ? (
          <>
            <span className="sm:hidden">Beenden</span>
            <span className="max-sm:hidden">Vollbild beenden</span>
          </>
        ) : (
          "Vollbild"
        )}
      </span>
    </button>
  );
}

/**
 * Das laufende Jahr groß auf der Karte (unten links, über „heutige Grenzen“),
 * auf eigenem Grund, damit es über Land, Meer und Kreisen lesbar bleibt. Nur
 * für das Auge: Screenreader hören das Jahr am Regler und beim Anhalten.
 */
export function MapYear({ year, note }: { year: number; note?: string }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute bottom-9 left-2 z-[1] rounded-lg bg-surface/90 px-2.5 py-1 text-stone-900 shadow-card backdrop-blur-sm dark:bg-stone-900/90 dark:text-stone-50"
      data-testid="map-year-overlay"
    >
      <span className="block font-serif text-4xl font-semibold leading-none tabular-nums sm:text-5xl">{year}</span>
      {note && <span className="mt-1 block text-xs tabular-nums">{note}</span>}
    </div>
  );
}

/** Zoom-Knöpfe +/− (rechts oben, unter „Vollbild“). */
export function MapZoomButtons({ onZoom }: { onZoom: (factor: number) => void }) {
  return (
    <MapToolGroup vertical className="absolute right-3 top-16 md:top-12">
      <MapToolButton className="text-lg leading-none" onClick={() => onZoom(1.5)} aria-label="Hineinzoomen">
        +
      </MapToolButton>
      <MapToolButton className="text-lg leading-none" onClick={() => onZoom(1 / 1.5)} aria-label="Herauszoomen">
        −
      </MapToolButton>
    </MapToolGroup>
  );
}
