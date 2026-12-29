"use client";

import { useState } from "react";

import type { FieldConflict, FormRules, FormState } from "@/lib/form-state";
import { apiFetch, jsonBody, type ApiFailure } from "./api-client";

/** Offener Konflikt im Formular: das Feld und die Entscheidung dazu. */
export type OpenConflict<F extends string> = FieldConflict<F> & { choice: "mine" | "current" | null };

export type Saved = { data: { id: string }; changed: boolean };

/** Meldung nach dem Speichern eines Eintrags in einer Liste; ohne Änderung keine — das Formular schließt dann still. */
export const savedNotice = (changed: boolean) => (changed ? "Änderung gespeichert." : "");

/**
 * Zustand eines Bearbeitungsformulars mit Schutz vor gleichzeitigen
 * Änderungen — gemeinsam für Person, Ereignis, Beziehung, Quelle, weiteren
 * Namen und Beleg. Gesendet wird nur, was der Benutzer geändert hat, samt dem
 * Stand, auf dem es beruht (`base`); meldet der Dienst einen neueren Stand,
 * bleiben eigene Eingaben, der Rest zeigt den heutigen Wert, und strittige
 * Felder sind zu entscheiden (Kasten: components/EditConflict.tsx). Regeln:
 * lib/form-state.ts. Ohne `initial` wird angelegt.
 */
export function useEditForm<V extends object, F extends string>(
  rules: FormRules<V, F>,
  initial: FormState<V, F> | undefined,
  empty: V,
) {
  const [values, setValues] = useState<V>(initial?.values ?? empty);
  // Gespeicherter Stand, auf dem die Eingaben beruhen; nach einem Konflikt
  // der heutige.
  const [loaded, setLoaded] = useState(initial);
  const [conflicts, setConflicts] = useState<OpenConflict<F>[]>([]);
  // Eigene Eingaben zu den Konflikten — bleiben erhalten, auch wenn gerade
  // der heutige Wert im Feld steht.
  const [mine, setMine] = useState<V>(empty);
  // „Heutigen Wert übernehmen“ gilt auch, wenn eine andere Auswahl das Feld
  // ausblendet (Beziehung): Es wird dann nicht geleert.
  const [kept, setKept] = useState<F[]>([]);
  // Zählt die Konfliktmeldungen: jede neue bekommt den Fokus.
  const [round, setRound] = useState(0);
  const [alsoAdopted, setAlsoAdopted] = useState("");
  // Den Eintrag gibt es nicht mehr.
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  function set<K extends keyof V & string>(key: K, value: V[K]) {
    setValues((v) => ({ ...v, [key]: value }));
    if (fields[key]) setFields((f) => ({ ...f, [key]: "" }));
    // Weiterschreiben in einem strittigen Feld heißt: eigene Eingabe behalten.
    const field = key.replace(/AsPhrase$/, "") as F;
    setKept((ks) => ks.filter((k) => k !== field));
    if (conflicts.some((c) => c.field === field && !c.fixed)) {
      setMine((m) => ({ ...rules.copy(m, values, field), [key]: value }));
      setConflicts((cs) => cs.map((c) => (c.field === field ? { ...c, choice: "mine" } : c)));
    }
  }

  function decide(field: F, choice: "mine" | "current") {
    if (!loaded) return;
    setValues((v) => rules.copy(v, choice === "mine" ? mine : loaded.values, field));
    setConflicts((cs) => cs.map((c) => (c.field === field ? { ...c, choice } : c)));
    setKept((ks) => [...ks.filter((k) => k !== field), ...(choice === "current" ? [field] : [])]);
    setFields((f) => ({ ...f, [field]: "" }));
  }

  /**
   * Der Server hat einen neueren Stand gemeldet: Eigene Eingaben bleiben,
   * alles Übrige zeigt den heutigen Wert. Liefert die Felder, die sich dabei
   * im Formular geändert haben.
   */
  function adopt(current: FormState<V, F>): string[] {
    if (!loaded) return [];
    const own = rules.changed(loaded.values, values);
    const next = rules.rebase(loaded.values, values, current.values);
    setLoaded(current);
    setValues(next);
    setMine(rules.effective(next));
    return rules
      .changed(loaded.values, current.values)
      .filter((f) => !own.includes(f) && !rules.hidden(next, f))
      .map((f) => rules.labelOf(next, f));
  }

  /** Antwort auf einen gescheiterten Aufruf anzeigen. */
  function receive(res: ApiFailure) {
    setSaving(false);
    setFields(res.fields);
    const current = res.body.current as FormState<V, F> | undefined;
    const adopted = current ? adopt(current) : [];
    const adoptedNote = adopted.length > 0 ? `Ebenfalls inzwischen geändert und hier übernommen: ${adopted.join(", ")}.` : "";
    const found = Array.isArray(res.body.conflicts) ? (res.body.conflicts as FieldConflict<F>[]) : [];
    setConflicts(found.map((c) => ({ ...c, choice: null })));
    setKept((ks) => ks.filter((k) => !found.some((c) => c.field === k)));
    setAlsoAdopted(adoptedNote);
    setGone(res.status === 404);
    if (found.length > 0) setRound((n) => n + 1);
    else setError([res.message, adoptedNote].filter(Boolean).join(" "));
  }

  function begin() {
    setSaving(true);
    setError(null);
    setFields({});
  }

  /** Fehlt noch eine Entscheidung? Dann darauf hinweisen. */
  function undecided(): boolean {
    if (!conflicts.some((c) => !c.choice && !c.fixed)) return false;
    setError("Bitte entscheide bei jedem genannten Feld, welcher Wert gelten soll.");
    setRound((n) => n + 1);
    return true;
  }

  /**
   * Bestehenden Eintrag speichern: nur, was der Benutzer geändert hat, samt
   * dem Stand, auf dem es beruht — sonst überschriebe das Formular, was andere
   * inzwischen eingetragen haben. Ohne Änderung gibt es nichts zu senden.
   * null = nicht gespeichert (die Meldung steht im Formular). Nach Erfolg
   * bleibt `saving` gesetzt, bis das Formular verschwindet — kein Doppelklick.
   */
  async function save(url: string, id: string): Promise<Saved | null> {
    if (saving || !loaded || undecided()) return null;
    begin();
    const changed = rules.changed(loaded.values, values).filter((f) => !kept.includes(f));
    if (changed.length === 0) return { data: { id }, changed: false };
    const res = await apiFetch<{ id: string }>(url, jsonBody("PATCH", { ...rules.payload(values, changed), base: loaded.base }));
    if (res.ok) return { data: res.data, changed: true };
    receive(res);
    return null;
  }

  /** Neuen Eintrag anlegen — mit allen Feldern. */
  async function create(url: string, extra: Record<string, unknown> = {}): Promise<Saved | null> {
    if (saving) return null;
    begin();
    const res = await apiFetch<{ id: string }>(url, jsonBody("POST", { ...rules.payload(values), ...extra }));
    if (res.ok) return { data: res.data, changed: true };
    receive(res);
    return null;
  }

  return {
    rules, values, set, loaded, conflicts, mine, decide, round, alsoAdopted, gone,
    error, setError, fields, setFields, saving, save, create,
  };
}

export type EditForm<V extends object, F extends string> = ReturnType<typeof useEditForm<V, F>>;
