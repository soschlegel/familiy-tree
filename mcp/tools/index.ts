/**
 * Werkzeuge des MCP-Servers. Jedes Werkzeug läuft über die Dienstschicht
 * (lib/services) mit dem Scope des konfigurierten Benutzers — Sichtbarkeit,
 * Maskierung, Rechte und Audit gelten also genau wie in der Web-App.
 *
 * Ergebnisse: kompaktes JSON als Text und zusätzlich als structuredContent
 * (mit Ausgabeschema). Personen erscheinen einheitlich als Ref (../format.ts).
 *
 * Je Thema eine Datei; hier steht nur, was in welcher Reihenfolge registriert
 * wird — so sehen Clients die Liste (tests/mcp-tools-contract.test.ts).
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { withResolvedFrom } from "../person-redirects";
import { registerChangeSetWriteTools } from "./change-sets";
import { registerDuplicateReviewReadTools, registerDuplicateReviewWriteTools } from "./duplicates";
import { registerEvaluationReadTools } from "./evaluations";
import { registerEventReadTools, registerEventWriteTools } from "./events";
import { registerHistoryReadTools, registerHistoryWriteTools } from "./history";
import { registerMediaWriteTools } from "./media";
import { registerNameWriteTools, registerPersonReadTools, registerPersonWriteTools } from "./persons";
import { registerPlaceReadTools, registerPlaceWriteTools } from "./places";
import { registerRelationshipReadTools, registerRelationshipWriteTools } from "./relationships";
import type { ToolContext } from "./shared";
import { registerSourceReadTools, registerSourceWriteTools } from "./sources";

export { personResource } from "./persons";
export { errorResult, type ToolContext } from "./shared";

/** Lesende Werkzeuge. */
export function registerReadTools(baseServer: McpServer, ctx: ToolContext): void {
  const server = withResolvedFrom(baseServer);
  registerPersonReadTools(server, ctx);
  registerRelationshipReadTools(server, ctx);
  registerEvaluationReadTools(server, ctx);
  registerEventReadTools(server, ctx);
  registerSourceReadTools(server, ctx);
  registerPlaceReadTools(server, ctx);
  registerDuplicateReviewReadTools(server, ctx);
  registerHistoryReadTools(server, ctx);
}

/**
 * Schreibende Werkzeuge (nur bei wirksamer KI-Stufe WRITE: Schlüssel und
 * Benutzerrecht „lesen und schreiben“; im stdio-Testmodus zusätzlich
 * MCP_ALLOW_WRITE=true).
 */
export function registerWriteTools(baseServer: McpServer, ctx: ToolContext): void {
  const server = withResolvedFrom(baseServer);
  registerChangeSetWriteTools(server, ctx);
  registerPersonWriteTools(server, ctx);
  registerRelationshipWriteTools(server, ctx);
  registerSourceWriteTools(server, ctx);
  registerEventWriteTools(server, ctx);
  registerNameWriteTools(server, ctx);
  registerMediaWriteTools(server, ctx);
  registerPlaceWriteTools(server, ctx);
  registerDuplicateReviewWriteTools(server, ctx);
  registerHistoryWriteTools(server, ctx);
}
