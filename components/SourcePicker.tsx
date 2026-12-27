"use client";

import type { SourceKindName } from "@/lib/validation";
import { SOURCE_KIND_LABEL } from "@/lib/source-labels";
import { SearchPicker } from "./SearchPicker";

/** Gewählte Quelle; die Zusatzangaben kommen nur mit Suchtreffern. */
export type PickedSource = {
  id: string;
  title: string;
  kind: SourceKindName;
  author?: string | null;
  repository?: string | null;
  callNumber?: string | null;
};

/**
 * Quellenauswahl beim Belegen: Suche auf dem Server (/api/sources/pick) nach
 * Titel, Verfasser, Archiv oder Signatur — so ist auch in einem großen
 * Bestand jede sichtbare Quelle wählbar. `onNew` (optional) bietet als letzte
 * Zeile „+ Neue Quelle anlegen…“ an und bekommt den Suchtext mit.
 */
export function SourcePicker({
  value,
  onChange,
  onNew,
  labelledBy,
  invalid,
}: {
  value: PickedSource | null;
  onChange: (source: PickedSource | null) => void;
  onNew?: (q: string) => void;
  labelledBy?: string;
  invalid?: boolean;
}) {
  return (
    <SearchPicker<PickedSource>
      className="w-full"
      searchUrl={(q) => `/api/sources/pick?${new URLSearchParams({ q })}`}
      value={value}
      onPick={onChange}
      onClear={() => onChange(null)}
      selectedLabel={(s) => s.title}
      renderSelected={(s) => (
        <span className="min-w-0 truncate" title={s.title}>
          <span className="font-medium">{s.title}</span> ({SOURCE_KIND_LABEL[s.kind]})
        </span>
      )}
      renderItem={(s) => {
        const where = [s.author, s.repository, s.callNumber].filter(Boolean).join(" · ");
        return (
          <>
            <span className="block break-words">
              <span className="font-medium">{s.title}</span> ({SOURCE_KIND_LABEL[s.kind]})
            </span>
            {where && <span className="block truncate text-xs muted">{where}</span>}
          </>
        );
      }}
      emptyText="Keine Quelle gefunden."
      placeholder="Titel, Verfasser, Archiv, Signatur…"
      labelledBy={labelledBy}
      invalid={invalid}
      action={(q) => (onNew ? { run: () => onNew(q), content: "+ Neue Quelle anlegen…" } : null)}
    />
  );
}
