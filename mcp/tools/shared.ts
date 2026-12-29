/**
 * Gemeinsame Bausteine aller MCP-Werkzeuge: Kontext, Hülle je Aufruf (Zugang,
 * alte Kennungen, Fehlertexte, Änderungspaket) und mehrfach benutzte Teile der
 * Ein- und Ausgabeschemata.
 */
import { z } from "zod";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type { Scope } from "../../lib/scope";
import { notFoundError, ServiceError, validationError, type AiAuthResult, type AiLevel } from "../../lib/services";
import type { SafeFetchOptions } from "../../lib/safe-fetch";
import { mcpChangeSet } from "../../lib/change-sets";
import { placeLinksFor } from "../../lib/services/place-pages";
import { placeKey } from "../../lib/places/normalize";
import { requestSearchSync } from "../../lib/search/schedule";
import { resolvePersonArgs } from "../person-redirects";

export type ToolContext = {
  /** Wer zugreift — nur für Meldungen (E-Mail bzw. Schlüssel-Präfix). */
  label: string;
  /** Schreibwerkzeuge sind registriert (steuert auch den Hinweis in den Prompts). */
  allowWrite: boolean;
  /**
   * Wächter pro Aufruf (lib/services/ai-access.ts, authorizeAiCall): prüft
   * den Zugang jedes Mal neu und verlangt die nötige Stufe. Liefert den Scope
   * samt KI-Kanal fürs Audit oder einen Grund für die Ablehnung.
   */
  authorize: (need: AiLevel) => Promise<AiAuthResult>;
  /** Nur für Tests: Abruf-Optionen für add_media(url) (Resolver/Transport ersetzen). */
  mediaFetch?: SafeFetchOptions;
};

export type Data = Record<string, unknown>;

function textResult(data: Data): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data };
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

function serviceErrorText(err: ServiceError): string {
  const issues = err.issues ?? [];
  const detail =
    issues.length > 1
      ? ` (${issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")})`
      : issues.length === 1 && issues[0].path.length
        ? ` (Feld: ${issues[0].path.join(".")})`
        : "";
  return `${err.message}${detail} [${err.code}]`;
}

/**
 * Hüllt ein Werkzeug: Zugang bei jedem Aufruf frisch prüfen (Widerruf,
 * Sperre, Rechte- und Rollenänderungen wirken sofort), die nötige KI-Stufe
 * verlangen und ServiceError in eine isError-Antwort übersetzen.
 */
export function run<A>(ctx: ToolContext, fn: (scope: Scope, args: A) => Promise<Data>, need: AiLevel = "READ") {
  return async (args: A): Promise<CallToolResult> => {
    try {
      const auth = await ctx.authorize(need);
      if (!auth.ok) {
        return errorResult(`Zugriff verweigert (${ctx.label}): ${auth.message} [${auth.reason}]`);
      }
      // Alte Kennungen aufgegangener Personen still auflösen (mcp/person-redirects.ts).
      const resolved = await resolvePersonArgs(auth.scope, args);
      const data = await fn(auth.scope, resolved.args);
      return textResult(resolved.resolvedFrom ? { ...data, resolvedFrom: resolved.resolvedFrom } : data);
    } catch (err) {
      if (err instanceof ServiceError) return errorResult(serviceErrorText(err));
      // Einzelheiten (Datenbankfehler samt Abfrage, Pfade, Rechnernamen) nur
      // ins Server-Log — der Client bekommt eine Kennung zum Wiederfinden.
      const ref = Math.random().toString(36).slice(2, 10);
      console.error(`[mcp] Werkzeugfehler (${ref}):`, err);
      return errorResult(`Interner Fehler (Kennung ${ref}). Einzelheiten stehen im Server-Log.`);
    }
  };
}

/**
 * Wie run, verlangt aber die Stufe WRITE und ordnet die Änderungen einem
 * Changelog-Paket zu (lib/change-sets.ts): dem mit `change_set_id`
 * angegebenen (geprüft, bevor etwas geändert wird) oder automatisch dem
 * laufenden Paket dieses Schlüssels.
 */
export function runWrite<A>(ctx: ToolContext, fn: (scope: Scope, args: A) => Promise<Data>) {
  return run<A>(
    ctx,
    async (scope, args) => {
      const requested = (args as { change_set_id?: string } | undefined)?.change_set_id;
      const cs = await mcpChangeSet(scope, requested);
      if (!cs.ok) throw validationError([{ path: "change_set_id", message: cs.message }]);
      try {
        return await fn({ ...scope, changeSet: cs.handle }, args);
      } finally {
        // Suchindex der Freitexte nachziehen (entprellt, im Hintergrund).
        requestSearchSync();
      }
    },
    "WRITE",
  );
}

/** Optionale Paket-Kennung für jedes schreibende Werkzeug. */
export const changeSetIdInput = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe(
    "Change set from begin_change_set. Optional: without it, writes of this key within 30 minutes are bundled into the most recent change set.",
  );

/**
 * Zugeordnete Orte zu den Ortstexten eines Ergebnisses: Freitext → Ort
 * (Kennung für get_place, Anzeigename, Koordinaten). Der Freitext selbst
 * bleibt in den Feldern unverändert; nicht zugeordnete Texte fehlen hier.
 */
export const placesOutput = z
  .record(z.object({ placeId: z.string(), label: z.string(), latitude: z.number(), longitude: z.number() }))
  .optional()
  .describe("Assigned place per place text: placeId (for get_place), label, coordinates.");

export async function placesOut(texts: (string | null | undefined)[]): Promise<Record<string, { placeId: string; label: string; latitude: number; longitude: number }> | null> {
  const links = await placeLinksFor(texts);
  const out: Record<string, { placeId: string; label: string; latitude: number; longitude: number }> = {};
  for (const t of texts) {
    const l = t ? links[placeKey(t)] : undefined;
    if (t && l) out[t] = { placeId: l.ref, label: l.label, latitude: l.latitude, longitude: l.longitude };
  }
  return Object.keys(out).length ? out : null;
}

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const personId = z.string().min(1).describe("Person ID (as returned by search_persons or other tools).");

/**
 * Datum in jeder Form, die lib/dates.ts versteht; geprüft wird in der
 * Dienstschicht (deutsche Fehlermeldung). Genauigkeit und Zusatz werden
 * gespeichert, wie angegeben — „1850“ bleibt ein Jahr, „um 1850“ ungefähr.
 */
export const dateInput = z
  .string()
  .max(60)
  .describe(
    "Date in its real precision: YYYY-MM-DD, YYYY-MM or YYYY (German forms 12.03.1850 / 03.1850 also work). " +
      "Optional prefix for uncertain dates: 'um'/'ca.'/'ABT' = about, 'vor'/'BEF' = before, 'nach'/'AFT' = after, " +
      "'geschätzt'/'EST' = estimated, 'errechnet'/'CAL' = calculated (e.g. from an age) " +
      "(e.g. 'um 1850', 'vor 1900', 'nach 1723', 'errechnet 1801'). Ranges: 'zwischen 1850 und 1855' (BET … AND …, " +
      "the event happened once somewhere in that span), 'von 1901 bis 1910' (FROM … TO …, a state that lasted), " +
      "'ab 1901', 'bis 1910'. Do not invent day or month when only the year is known.",
  );

export const refSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    lifespan: z.string().optional(),
    restricted: z.literal(true).optional(),
  })
  .passthrough();

export const GENDER = ["MALE", "FEMALE", "OTHER", "UNKNOWN"] as const;

export const notFound = (what = "Person") =>
  notFoundError(`${what} (oder für diesen Benutzer nicht sichtbar)`);

export const WRITE_NOTE =
  "Acts with the configured user's permissions; every change is written to the audit log (optionally into a change set, see begin_change_set).";
