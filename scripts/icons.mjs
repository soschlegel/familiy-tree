#!/usr/bin/env node
// Erzeugt die PNG-Symbole der installierbaren App (Manifest, Apple-Touch-Icon)
// aus dem vorhandenen Symbol app/icon.svg. Nur nötig, wenn sich das Symbol
// ändert; die PNGs sind eingecheckt (docs/komponenten/pwa.md).
//
//   node scripts/icons.mjs
//
// Ausgabe:
//   public/icons/icon-192.png, icon-512.png       Manifest „any“ (abgerundet, Ecken durchsichtig)
//   public/icons/maskable-192.png, maskable-512.png Manifest „maskable“ (randlos, Motiv in der sicheren Zone)
//   app/apple-icon.png                             Apple-Touch-Icon 180 px (randlos, ohne Durchsichtigkeit)
//
// Nutzt `sharp` (Abhängigkeit des Projekts, ohnehin für Bilder im Einsatz).
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = join(root, "public", "icons");
mkdirSync(iconsDir, { recursive: true });

/** Grundfarbe des hellen Symbols (Klasse .grund in app/icon.svg). */
const GRUND = "#285649";

const source = readFileSync(join(root, "app", "icon.svg"), "utf8");

// Kommentare und den <style>-Block (Farbwechsel im dunklen Modus) entfernen:
// Die PNGs zeigen immer die helle Fassung.
const plain = source.replace(/<!--[\s\S]*?-->/g, "").replace(/<style>[\s\S]*?<\/style>/g, "");
const rect = /<rect class="grund"[^>]*\/>/.exec(plain);
if (!rect) throw new Error("app/icon.svg: <rect class=\"grund\" …/> nicht gefunden — Skript anpassen.");
const motif = plain
  .replace(rect[0], "")
  .replace(/^[\s\S]*?<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "")
  .trim();

/**
 * SVG einer Fassung im Raster 32×32.
 * @param {{ rounded: boolean, scale: number }} o
 */
function variant({ rounded, scale }) {
  const bg = `<rect width="32" height="32"${rounded ? ' rx="7.5"' : ""} fill="${GRUND}"/>`;
  const m = scale === 1 ? motif : `<g transform="translate(16 16) scale(${scale}) translate(-16 -16)">${motif}</g>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${bg}${m}</svg>`);
}

// Sichere Zone maskierbarer Symbole: Kreis mit 80 % Durchmesser. Das Motiv
// reicht bis in die Ecken (Kreise oben links/rechts) — auf 78 % verkleinert
// liegt es vollständig darin.
const any = variant({ rounded: true, scale: 1 });
const maskable = variant({ rounded: false, scale: 0.78 });
// iOS rundet selbst ab und füllt Durchsichtiges schwarz — randlos, Motiv wie im Symbol.
const apple = variant({ rounded: false, scale: 1 });

const out = [
  [any, 192, join(iconsDir, "icon-192.png")],
  [any, 512, join(iconsDir, "icon-512.png")],
  [maskable, 192, join(iconsDir, "maskable-192.png")],
  [maskable, 512, join(iconsDir, "maskable-512.png")],
  [apple, 180, join(root, "app", "apple-icon.png")],
];
for (const [svg, size, file] of out) {
  let img = sharp(svg, { density: 1200 }).resize(size, size);
  // Apple-Touch-Icon ohne Alphakanal.
  if (file.endsWith("apple-icon.png")) img = img.flatten({ background: GRUND });
  await img.png({ compressionLevel: 9 }).toFile(file);
  console.log(`${file.slice(root.length + 1).replaceAll("\\", "/")} (${size}×${size})`);
}
