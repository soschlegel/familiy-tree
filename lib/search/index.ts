/**
 * Suche über die Freitexte (Notizen, Abschriften, Belege …) — Sammelimport.
 * Beschreibung: docs/komponenten/suche.md.
 */
export { searchNotes, SEARCH_FILTERS, SEARCH_FILTER_LABEL, type SearchFilter, type SearchHit, type SearchResult } from "./search";
export { SEARCH_KINDS, SEARCH_KIND_LABEL, type SearchKind } from "./documents";
export { requestSearchSync, runSearchSyncNow, startSearchIndexer, indexerStatus, type IndexerStatus } from "./schedule";
export type { Snippet, SnippetPart } from "./text";
