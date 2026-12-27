"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { apiFetch } from "./api-client";
import { useConfirm } from "./ConfirmDialog";
import { plural } from "@/lib/plural";

/**
 * Löschen mit zweistufiger Bestätigung: Hat die Person noch Beziehungen,
 * antwortet die API mit 409 und nennt deren Anzahl. Erst dann wird die
 * Folge (verschwindende Verbindungen im Baum) benannt und ?force=true
 * nachgereicht — versehentliches Herauslöschen aus dem Stammbaum wäre sonst
 * nicht wiederherstellbar.
 */
export function DeletePersonButton({
  personId,
  personName,
}: {
  personId: string;
  personName: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  async function remove() {
    if (busy) return;
    const sure = await confirm({
      title: `„${personName}“ wirklich löschen?`,
      text: "Das lässt sich nicht rückgängig machen.",
      confirmLabel: "Löschen",
      danger: true,
    });
    if (!sure) return;

    setBusy(true);
    setError(null);

    let res = await apiFetch(`/api/persons/${personId}`, { method: "DELETE" });

    if (!res.ok && res.status === 409) {
      const count = Number(res.body.relationCount ?? 0);
      // Knopf vor der zweiten Rückfrage freigeben: Nach „Abbrechen“ geht der
      // Fokus zu ihm zurück, und ein gesperrter Knopf nimmt ihn nicht an.
      setBusy(false);
      const ok = await confirm({
        title: `„${personName}“ trotz ${plural(count, "Beziehung", "Beziehungen")} löschen?`,
        text: (
          <>
            <p>Die Person ist noch mit {plural(count, "Beziehung", "Beziehungen")} verknüpft.</p>
            <p>
              Beim Löschen gehen diese Verbindungen verloren — Eltern und Kinder werden im Stammbaum dadurch getrennt.
            </p>
          </>
        ),
        confirmLabel: "Trotzdem löschen",
        danger: true,
        returnFocus: buttonRef.current,
      });
      if (!ok) return;
      setBusy(true);
      res = await apiFetch(`/api/persons/${personId}?force=true`, { method: "DELETE" });
    }

    if (!res.ok) {
      setBusy(false);
      setError(res.message);
      return;
    }

    router.push(`/people?deleted=${encodeURIComponent(personName)}`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm muted">
        Löscht die Person samt ihrer Beziehungen und Bildzuordnungen.
      </p>
      <button ref={buttonRef} type="button" onClick={() => void remove()} disabled={busy} className="btn-danger">
        {busy ? "Löscht…" : "Person löschen"}
      </button>
      {error && (
        <p role="alert" className="alert-error w-full">
          {error}
        </p>
      )}
    </div>
  );
}
