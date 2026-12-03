"use client";

import { useEffect, useId, useRef, useState } from "react";

import { fitViewBox, project } from "@/lib/map/projection";
import { MapBackdrop, MapBordersNote, overlayRects, useCountries } from "./MapBackdrop";

/**
 * Kleine Lagekarte für die Ortsseite: derselbe Kartengrund wie die große
 * Karte (components/MapBackdrop.tsx — Ländergrenzen aus
 * public/geo/countries.json, kein fremder Server, Ländernamen, Gradnetz) und
 * eine Marke an den Koordinaten. Nur Anzeige — die Koordinaten stehen daneben
 * als Text. Füllt die Höhe ihrer Spalte (mindestens 12rem); der Ausschnitt
 * (etwa 20° Länge) passt sich dem Seitenverhältnis an.
 */
const SPAN = 56; // Karteneinheiten in der Breite bzw. Höhe, die mindestens zu sehen sind

export function PlaceMiniMap({ latitude, longitude, label }: { latitude: number; longitude: number; label: string }) {
  const countries = useCountries();
  const ids = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 480, h: 240 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry.contentRect.width);
      const h = Math.round(entry.contentRect.height);
      if (w > 0 && h > 0) setSize((old) => (old.w === w && old.h === h ? old : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [x, y] = project(longitude, latitude);
  const box = fitViewBox({ x: x - SPAN / 2, y: y - (SPAN * 0.6) / 2, w: SPAN, h: SPAN * 0.6 }, size.w, size.h);
  const unit = box.w / size.w;
  // Marke und ein freier Bereich um sie: dort keine Ländernamen.
  const cx = (x - box.x) / unit;
  const cy = (y - box.y) / unit;
  const avoid = [{ x0: cx - 14, y0: cy - 14, x1: cx + 14, y1: cy + 14 }, ...overlayRects(size, { toolbarWidth: 0, zoom: false })];
  return (
    <div ref={wrapRef} className="map-frame h-full min-h-48 w-full">
      <svg
        viewBox={[box.x, box.y, box.w, box.h].map((v) => v.toFixed(3)).join(" ")}
        // Projektion: letzte Gleitkommastelle kann zwischen Server und Browser abweichen.
        suppressHydrationWarning
        className="absolute inset-0 block h-full w-full"
        role="img"
        aria-label={`Lage von ${label}`}
        data-testid="place-minimap"
      >
        <MapBackdrop id={`${ids}-mini`} countries={countries} box={box} size={size} avoid={avoid} />
        <circle cx={x} cy={y} r={11 * unit} fill="var(--map-pin)" fillOpacity={0.2} stroke="var(--map-pin)" strokeOpacity={0.6} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        <circle cx={x} cy={y + 1.2 * unit} r={6 * unit} fill="var(--map-shadow)" />
        <circle cx={x} cy={y} r={5.5 * unit} fill="var(--map-pin)" stroke="var(--map-dot-edge)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      <MapBordersNote />
    </div>
  );
}
