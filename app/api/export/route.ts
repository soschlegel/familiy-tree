import { NextResponse } from "next/server";

import { route } from "@/lib/api";
import { downloadResponse, textBytes } from "@/lib/download";
import { exchangeJson, mediaFilesOf, planExport } from "@/lib/services/exchange-export";
import { exportArchive } from "@/lib/services/export-archive";
import { gedcomArchive, prepareGedcomExport } from "@/lib/services/gedcom-export";
import { parseExportRequest } from "@/lib/services/export-selection";

export const runtime = "nodejs";

/**
 * Export als JSON (?format=json), als ZIP mit den Bilddateien (?format=zip),
 * als GEDCOM (?format=gedcom) oder GEDCOM mit Bildern (?format=gedzip). Nur
 * wer Bilder sehen darf, darf auch exportieren — der Export enthält denselben
 * Bestand.
 *
 * Alle vier gehen in Stücken hinaus (lib/download.ts): Rechte, Auswahl und
 * Umfang stehen vorher fest und melden Fehler mit Statuscode; ein Fehler
 * danach bricht den Download ab.
 */
export const GET = route(null, async (ctx, req) => {
  const params = new URL(req.url).searchParams;
  const format = params.get("format") ?? "json";

  // GEDCOM 5.5.1 (UTF-8) bzw. als ZIP mit den Bilddateien unter media/.
  // Optional mit Familienauswahl (?families=<id>,<id>&withoutFamily=1, siehe
  // lib/services/export-selection.ts) oder „Ab einer Person“ (?person=<id>&partners=1…,
  // parseExportRequest) — ohne: alles Sichtbare wie bisher.
  if (format === "gedcom" || format === "gedzip") {
    const selection = await parseExportRequest(ctx.scope, params);
    const g = await prepareGedcomExport(ctx.scope, { selection });
    return format === "gedcom"
      ? downloadResponse(req, { name: g.fileName, type: "text/plain; charset=utf-8", chunks: textBytes(g.text()) })
      : downloadResponse(req, { name: g.zipName, type: "application/zip", chunks: gedcomArchive(g) });
  }
  if (format !== "json" && format !== "zip") {
    return NextResponse.json({ error: "format muss json, zip, gedcom oder gedzip sein" }, { status: 400 });
  }

  const plan = await planExport(ctx.scope);
  const json = textBytes(exchangeJson(plan));
  const name = `stammbaum_${plan.exportedAt.toISOString().slice(0, 10)}`;
  if (format === "json") {
    return downloadResponse(req, { name: `${name}.json`, type: "application/json; charset=utf-8", chunks: json });
  }
  return downloadResponse(req, {
    name: `${name}.zip`,
    type: "application/zip",
    chunks: exportArchive("stammbaum.json", json, mediaFilesOf(plan), "Die zugehörigen Einträge stehen weiterhin in stammbaum.json.\n"),
  });
});
