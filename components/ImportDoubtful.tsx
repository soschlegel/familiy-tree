"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { apiFetch } from "./api-client";
import { HelpLink } from "./HelpLink";
import { CLASS_INFO, type LinkIssue, type LinkSuggestion } from "./ImportLinkSuggestions";
import { plural } from "@/lib/plural";

/**
 * Import-Vorschau, Abschnitt „Bitte entscheiden“: Personen der Datei, unter
 * deren Nummer in der App jemand anderes steht. Jede verlangt eine
 * ausdrückliche Wahl — dieselbe Person oder eine andere —, vorher lässt sich
 * der Import nicht ausführen (der Server prüft das ebenso). Nichts ist
 * vorausgewählt; einen Sammelknopf gibt es nur für „andere Person“.
 */

/** Zweifelsfälle: ref der Person der Datei → vorhandene Personen unter ihrer Nummer. */
export type DoubtfulCases = Record<string, string[]>;
/** Wahl zu einer Person der Datei: verknüpfen, ausdrücklich neu anlegen oder (wieder) offen. */
export type Decide = (ref: string, choice: { personId: string } | "new" | null) => void;

type Gender = "MALE" | "FEMALE" | "OTHER" | "UNKNOWN";
type Shown = { name: string; birthName: string | null; lifeSpan: string; gender: Gender };
type Field = keyof Shown;
type Holder = Shown & { personId: string; differs: Field[]; taken: boolean };
type Item = { ref: string; label: string; suggestions?: LinkSuggestion[]; doubtful?: { xref: string; file: Shown; holders: Holder[] } };

const GENDER: Record<Gender, string> = { MALE: "männlich", FEMALE: "weiblich", OTHER: "divers", UNKNOWN: "unbekannt" };
const ROWS: { key: Field; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "birthName", label: "Geburtsname" },
  { key: "lifeSpan", label: "Lebensdaten" },
  { key: "gender", label: "Geschlecht" },
];
const shown = (p: Shown, key: Field) => (key === "gender" ? GENDER[p.gender] : p[key]) || "keine Angabe";

const PAGE = 50;
/** Ab so vielen Fällen scrollt die Liste in sich, damit der Rest der Vorschau erreichbar bleibt. */
const SCROLL_FROM = 5;

export function ImportDoubtful(props: {
  batchId: string;
  cases: DoubtfulCases;
  /** Davon ähneln so viele einer weiteren vorhandenen Person. */
  suggested: number;
  choices: Record<string, string>;
  different: Record<string, string[]>;
  decide: Decide;
  decideRestNew: () => void;
  reset: () => void;
  issues: LinkIssue[];
  disabled: boolean;
  /** Zähler: Erhöhen springt zum ersten offenen Fall. */
  jump: number;
}) {
  const { batchId, cases, choices, different, disabled } = props;
  const refs = Object.keys(cases);
  const isOpen = (ref: string) => !choices[ref] && !different[ref];
  const open = refs.filter(isOpen).length;
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);

  const load = useCallback(
    async (offset: number) => {
      setLoading(true);
      setFailed(null);
      const params = new URLSearchParams({ kind: "persons", doubtful: "1", offset: String(offset), limit: String(PAGE) });
      const res = await apiFetch<{ total: number; items: Item[] }>(`/api/import/gedcom/${batchId}/items?${params}`);
      setLoading(false);
      if (!res.ok) return setFailed(res.message);
      setItems((prev) => (offset === 0 ? res.data.items : [...prev, ...res.data.items]));
    },
    [batchId],
  );
  useEffect(() => void load(0), [load]);

  // Zum ersten offenen Fall; steht er auf einer späteren Seite, erst nachladen.
  const { jump } = props;
  useEffect(() => {
    if (jump) setTarget(refs.find(isOpen) ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur der Sprung selbst löst aus
  }, [jump]);
  useEffect(() => {
    if (!target || loading || failed) return;
    if (!items.some((i) => i.ref === target)) {
      if (items.length < refs.length) void load(items.length);
      else setTarget(null);
      return;
    }
    const row = list.current?.querySelector(`[data-ref="${CSS.escape(target)}"]`);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLInputElement>("input:not(:disabled)")?.focus({ preventScroll: true });
    setTarget(null);
  }, [target, items, loading, failed, load, refs.length]);

  if (!refs.length) return null;
  const long = refs.length > SCROLL_FROM;
  const rows = (
    <ul className="space-y-3" ref={list}>
      {items.map((i) => (
        <DoubtfulRow key={i.ref} item={i} choices={choices} isNew={Boolean(different[i.ref])} decide={props.decide} disabled={disabled} />
      ))}
    </ul>
  );

  return (
    <section
      className={`space-y-3 rounded-lg border-2 p-3 ${open ? "border-amber-500 dark:border-amber-600" : "border-stone-200 dark:border-stone-700"}`}
      aria-labelledby="gedcom-doubtful-title"
      data-testid="gedcom-doubtful"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h4 id="gedcom-doubtful-title" className="font-medium">
          Bitte entscheiden: {plural(refs.length, "Person", "Personen")}
        </h4>
        <HelpLink to="importZweifelsfaelle" />
      </div>
      <p className="text-sm">
        In der App steht unter derselben Nummer jemand, der nach Name, Geburt oder Geschlecht nicht dazu passt. Ob es trotzdem dieselbe Person ist,
        kannst nur du sagen. Vorher lässt sich der Import nicht ausführen.
      </p>
      <ul className="list-disc space-y-0.5 pl-5 text-sm">
        <li>
          <strong className="font-medium">Dieselbe Person:</strong> Name und Lebensdaten in der App bleiben stehen; Fehlendes wird ergänzt,
          Abweichendes kommt als Zweitangabe dazu. Früher importierte Ereignisse werden auf den Stand der Datei
          gebracht, außer du hast sie in der App geändert.
        </li>
        <li>
          <strong className="font-medium">Andere Person:</strong> Die Person der Datei wird neu angelegt, die vorhandene bleibt unverändert.
        </li>
      </ul>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p role="status" data-testid="gedcom-doubtful-status">
          {open === 0 ? "Alles entschieden." : `${refs.length - open} von ${refs.length} entschieden, noch ${open} offen.`}
        </p>
        <button type="button" className="btn-secondary btn-sm max-md:min-h-11" disabled={disabled || open === 0} onClick={props.decideRestNew} data-testid="gedcom-doubtful-all-new">
          Alle als andere Person{open > 0 && open < refs.length ? " (nur die offenen)" : ""}
        </button>
        {open < refs.length && (
          <button type="button" className="btn-link btn-sm max-md:min-h-11" disabled={disabled} onClick={props.reset}>
            Entscheidungen zurücksetzen
          </button>
        )}
      </div>
      {props.suggested > 0 && open > 0 && (
        <p className="text-sm" data-testid="gedcom-doubtful-suggested">
          {props.suggested === 1 ? "Eine davon ähnelt" : `${props.suggested} davon ähneln`} einer anderen vorhandenen Person — das kommt vor, wenn
          das andere Programm neu nummeriert hat. Entscheide diese zuerst, sonst entstehen doppelte Personen.
        </p>
      )}
      {props.issues.length > 0 && (
        <div role="alert" className="alert-error text-sm" data-testid="gedcom-doubtful-issues">
          <p className="font-medium">
            {props.issues.length === 1 ? "Eine Entscheidung ließ" : `${props.issues.length} Entscheidungen ließen`} sich nicht ausführen — es wurde nichts
            importiert. Sie sind wieder offen.
          </p>
          <ul className="mt-1 list-disc pl-5">
            {props.issues.map((i) => (
              <li key={`${i.ref}-${i.personId}`} className="break-words">
                {i.file} ↔ {i.existing}: {i.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {long ? (
        <div
          role="region"
          aria-label="Personen zum Entscheiden (scrollbar)"
          tabIndex={0}
          className="max-h-[70vh] overflow-y-auto rounded-lg border border-stone-200 p-2 dark:border-stone-700"
          data-testid="gedcom-doubtful-scroll"
        >
          {rows}
        </div>
      ) : (
        rows
      )}
      {loading && <p className="text-xs muted">Lädt …</p>}
      {failed && (
        <p role="alert" className="alert-error text-sm">
          {failed}{" "}
          <button type="button" className="btn-link btn-sm" onClick={() => void load(items.length)}>
            Erneut laden
          </button>
        </p>
      )}
      {!loading && !failed && items.length > 0 && items.length < refs.length && (
        <button type="button" className="btn-secondary btn-sm max-md:min-h-11" onClick={() => void load(items.length)}>
          Weitere laden ({refs.length - items.length} übrig)
        </button>
      )}
    </section>
  );
}

function DoubtfulRow({
  item: i,
  choices,
  isNew,
  decide,
  disabled,
}: {
  item: Item;
  choices: Record<string, string>;
  isNew: boolean;
  decide: Decide;
  disabled: boolean;
}) {
  const d = i.doubtful;
  if (!d) return null;
  const current = choices[i.ref];
  const usedElsewhere = (personId: string) => Object.entries(choices).some(([ref, id]) => id === personId && ref !== i.ref);
  const fields = ROWS.filter((r) => r.key !== "birthName" || d.file.birthName || d.holders.some((h) => h.birthName));
  const several = d.holders.length > 1;
  const name = `doubtful-${i.ref}`;
  const option = "flex min-h-11 items-start gap-2 rounded-md px-2 py-2.5";
  const active = "cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-800";
  return (
    <li className="rounded-lg border border-stone-200 p-2 text-sm dark:border-stone-700" data-testid="gedcom-doubtful-row" data-ref={i.ref}>
      <fieldset className="min-w-0">
        <legend className="font-medium break-words">
          {d.file.name} (Nr. {d.xref}) {current || isNew ? <span className="badge-accent ml-1">entschieden</span> : <span className="badge-alt ml-1">offen</span>}
        </legend>
        <table className="mt-1 w-full table-fixed text-left">
          <caption className="sr-only">Vergleich: Person der Datei und vorhandene Person</caption>
          <thead>
            <tr className="text-xs muted">
              <th scope="col" className="w-24 py-1 pr-2 font-normal">
                <span className="sr-only">Angabe</span>
              </th>
              <th scope="col" className="py-1 pr-2 font-normal">In der Datei</th>
              {d.holders.map((h) => (
                <th key={h.personId} scope="col" className="py-1 pr-2 font-normal">In der App</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {fields.map((r) => (
              <tr key={r.key} className="border-t border-stone-100 align-top dark:border-stone-800">
                <th scope="row" className="py-1 pr-2 text-xs font-normal muted">{r.label}</th>
                <td className="py-1 pr-2 break-words">{shown(d.file, r.key)}</td>
                {d.holders.map((h) => (
                  <td key={h.personId} className="py-1 pr-2 break-words">
                    {r.key === "name" ? (
                      <a className="btn-link" href={`/people/${h.personId}`} target="_blank" rel="noreferrer">
                        {h.name}
                      </a>
                    ) : (
                      shown(h, r.key)
                    )}
                    {h.differs.includes(r.key) && <span className="block text-xs font-medium text-red-700 dark:text-red-300">weicht ab</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-1">
          {d.holders.map((h) => {
            const used = usedElsewhere(h.personId);
            const off = h.taken || used;
            return (
              <label key={h.personId} className={`${option} ${off ? "opacity-70" : active}`}>
                <input type="radio" className="mt-0.5" name={name} checked={current === h.personId} disabled={disabled || off} onChange={() => decide(i.ref, { personId: h.personId })} />
                <span className="min-w-0 break-words">
                  {several ? `Dieselbe Person wie „${h.name}“ — aktualisieren` : "Dieselbe Person — aktualisieren"}
                  {h.taken && <span className="block text-xs muted">Nicht möglich: gehört schon zu einer anderen Person der Datei.</span>}
                  {!h.taken && used && <span className="block text-xs muted">Schon für eine andere Person der Datei gewählt.</span>}
                </span>
              </label>
            );
          })}
          {(i.suggestions ?? []).map((s) => {
            const used = usedElsewhere(s.personId);
            return (
              <label key={s.personId} className={`${option} ${used ? "opacity-70" : active}`}>
                <input type="radio" className="mt-0.5" name={name} checked={current === s.personId} disabled={disabled || used} onChange={() => decide(i.ref, { personId: s.personId })} />
                <span className="min-w-0 break-words">
                  Eine andere vorhandene Person — verknüpfen:{" "}
                  <a className="btn-link" href={`/people/${s.personId}`} target="_blank" rel="noreferrer">
                    {s.label}
                  </a>{" "}
                  <span className={CLASS_INFO[s.cls].badge}>{CLASS_INFO[s.cls].label}</span>
                  {s.sentence && <span className="block text-xs muted">Übereinstimmung: {s.sentence}</span>}
                  {used && <span className="block text-xs muted">Schon für eine andere Person der Datei gewählt.</span>}
                </span>
              </label>
            );
          })}
          <label className={`${option} ${active}`}>
            <input type="radio" className="mt-0.5" name={name} checked={isNew && !current} disabled={disabled} onChange={() => decide(i.ref, "new")} />
            <span>Andere Person — neu anlegen</span>
          </label>
        </div>
      </fieldset>
    </li>
  );
}
