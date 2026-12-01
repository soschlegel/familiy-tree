/**
 * Dienst „Suche in Notizen und Abschriften“: dünne Hülle um lib/search/ für
 * Seiten, API und MCP — Rechte über den Scope (lib/search/visibility.ts),
 * Verwaltung des Index nur für Administratoren.
 */
import { searchNotes as runSearch, SEARCH_FILTERS, type SearchFilter, type SearchResult } from "../search/search";
import { indexerStatus, runSearchSyncNow, type IndexerStatus } from "../search/schedule";
import { clearSearchIndex, searchIndexCounts, type IndexCounts } from "../search/sync";
import { embedderStatus } from "../search/embedder";
import type { Scope } from "../scope";
import { forbiddenError } from "./errors";

export { SEARCH_FILTERS, SEARCH_FILTER_LABEL, type SearchFilter, type SearchHit, type SearchResult } from "../search/search";

export function parseSearchFilter(v: string | null | undefined): SearchFilter | null {
  return (SEARCH_FILTERS as readonly string[]).includes(v ?? "") ? (v as SearchFilter) : null;
}

/** Freitexte durchsuchen — nur, was der Benutzer sehen darf. */
export function searchNotes(scope: Scope, input: { q: string; filter?: SearchFilter | null; limit?: number }): Promise<SearchResult> {
  return runSearch(scope, input);
}

export type SearchIndexInfo = IndexCounts & {
  indexer: IndexerStatus;
  embeddings: { enabled: boolean; error: string | null };
};

function requireAdmin(scope: Scope) {
  if (!scope.isAdmin) throw forbiddenError("Suchindex verwalten");
}

/** Stand des Suchindex (Administratoren). */
export async function searchIndexInfo(scope: Scope): Promise<SearchIndexInfo> {
  requireAdmin(scope);
  return { ...(await searchIndexCounts()), indexer: indexerStatus(), embeddings: embedderStatus() };
}

/**
 * Abgleich starten (Administratoren), ohne auf das Ende zu warten.
 * `rebuild`: vorher den ganzen Index leeren — alles wird neu zerlegt und
 * eingebettet (dauert; bis dahin findet die Suche weniger).
 */
export async function startSearchIndexRun(scope: Scope, opts: { rebuild?: boolean } = {}): Promise<SearchIndexInfo> {
  requireAdmin(scope);
  if (opts.rebuild) await clearSearchIndex();
  void runSearchSyncNow();
  return searchIndexInfo(scope);
}
