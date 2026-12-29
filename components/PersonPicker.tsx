"use client";

import { useState } from "react";

import type { PickerPerson } from "@/lib/picker";
import { formatDateOf, lifeSpan } from "@/lib/tree-layout";
import { personName } from "@/lib/person-name";
import { apiFetch, jsonBody } from "./api-client";
import { SearchPicker } from "./SearchPicker";

function dates(p: PickerPerson): string {
  const span = lifeSpan(p);
  if (!span) return "ohne Datum";
  // „1850 – 1912“ -> „* 1850 † 1912“ (Format der Auswahlliste)
  return p.birthDate && p.deathDate ? `* ${span.replace(" – ", " † ")}` : span;
}

/**
 * Suchfeld statt Drop-Down: bei mehreren hundert Personen ist eine Liste
 * unbrauchbar, und gleichnamige Verwandte lassen sich nur über das
 * Geburtsdatum auseinanderhalten — deshalb steht es in jeder Zeile. Gesucht
 * wird auf dem Server (/api/persons/pick), die Seite lädt keine Personen vorab.
 *
 * Mit `allowCreate` kann die gesuchte Person direkt hier angelegt werden,
 * ohne die Seite zu verlassen und die begonnene Zuordnung zu verlieren. Die
 * neue Person kommt in `createFamilyIds` (z.B. die Familien der
 * Ausgangsperson); ohne Angabe entscheidet der Server (Bearbeiter: erste
 * bearbeitbare Familie, Administratoren: keine Familie). `createNote` nennt
 * das im Anlege-Eintrag, damit niemand überrascht wird.
 */
export function PersonPicker({
  value,
  onChange,
  excludeId,
  allowCreate = false,
  placeholder = "Name eingeben…",
  labelledBy,
  createFamilyIds,
  createNote,
}: {
  value: PickerPerson | null;
  onChange: (person: PickerPerson | null) => void;
  /** Diese Person nicht anbieten (die, von der aus gewählt wird). */
  excludeId?: string;
  allowCreate?: boolean;
  placeholder?: string;
  /** id des sichtbaren Feldnamens (für Screenreader). */
  labelledBy?: string;
  /** Familien für eine hier neu angelegte Person. */
  createFamilyIds?: string[];
  /** Kurzer Hinweis im Anlege-Eintrag, z.B. „in Familie Becker“. */
  createNote?: string;
}) {
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<{ q: string; message: string } | null>(null);

  async function create(q: string) {
    if (creating) return;
    // Erstes Wort als Vorname, Rest als Nachname — die häufigste Eingabe.
    const [givenName, ...rest] = q.split(/\s+/);
    setCreating(true);
    setError(null);
    const res = await apiFetch<PickerPerson>(
      "/api/persons",
      jsonBody("POST", {
        givenName,
        familyName: rest.join(" ") || null,
        ...(createFamilyIds && createFamilyIds.length > 0 ? { familyIds: createFamilyIds } : {}),
      }),
    );
    setCreating(false);
    if (res.ok) onChange(res.data);
    else setError({ q, message: res.message });
  }

  return (
    <SearchPicker<PickerPerson>
      className="w-full sm:w-72"
      searchUrl={(q) => `/api/persons/pick?${new URLSearchParams({ q, ...(excludeId ? { exclude: excludeId } : {}) })}`}
      value={value}
      onPick={onChange}
      onClear={() => onChange(null)}
      selectedLabel={personName}
      renderSelected={(p) => (
        <>
          <span className="truncate font-medium">{personName(p)}</span>
          <span className="shrink-0 text-xs muted">{dates(p)}</span>
        </>
      )}
      renderItem={(p) => (
        <>
          <span className="flex items-baseline gap-2">
            <span className="truncate font-medium">{personName(p)}</span>
            <span className="ml-auto shrink-0 text-xs muted">{formatDateOf(p, "birthDate") || dates(p)}</span>
          </span>
          {p.foundBy && <span className="block truncate text-xs muted">{p.foundBy}</span>}
        </>
      )}
      emptyText="Keine Person gefunden."
      placeholder={placeholder}
      labelledBy={labelledBy}
      // Der Anlege-Eintrag erscheint nur, wenn wirklich etwas gesucht wurde.
      action={(q) =>
        allowCreate && q.length >= 2
          ? {
              disabled: creating,
              run: () => void create(q),
              content: (
                <>
                  <span className="text-stone-500" aria-hidden="true">＋</span>
                  <span className="min-w-0 break-words">
                    {creating ? (
                      "Wird angelegt…"
                    ) : (
                      <>
                        Neu anlegen: <strong className="font-medium">{q}</strong>
                        {createNote && (
                          <span className="block text-xs muted" data-testid="picker-create-note">
                            {createNote}
                          </span>
                        )}
                      </>
                    )}
                    {error?.q === q && (
                      <span role="alert" className="block text-xs text-red-700 dark:text-red-300">
                        {error.message}
                      </span>
                    )}
                  </span>
                </>
              ),
            }
          : null
      }
    />
  );
}
