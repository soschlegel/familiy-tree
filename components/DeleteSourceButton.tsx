"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiFetch } from "./api-client";
import { useConfirm } from "./ConfirmDialog";

/** Quelle samt aller Belege löschen — mit Bestätigung, die die Folgen nennt. */
export function DeleteSourceButton({
  sourceId,
  title,
  citationCount,
}: {
  sourceId: string;
  title: string;
  citationCount: number;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (busy) return;
    const ok = await confirm({
      title: `Quelle „${title}“ wirklich löschen?`,
      text:
        citationCount > 0
          ? `Damit ${citationCount === 1 ? "verschwindet auch der Beleg" : `verschwinden auch alle ${citationCount} Belege`} bei den Personen.`
          : "Kein Beleg verweist auf sie.",
      confirmLabel: "Löschen",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setError(null);
    const res = await apiFetch(`/api/sources/${sourceId}`, { method: "DELETE" });
    if (!res.ok) {
      setBusy(false);
      setError(res.message);
      return;
    }
    router.push(`/sources?deleted=${encodeURIComponent(title)}`);
    router.refresh();
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm muted">Löscht die Quelle samt aller Belege, die auf sie verweisen.</p>
      <button type="button" onClick={() => void remove()} disabled={busy} className="btn-danger">
        {busy ? "Löscht…" : "Quelle löschen"}
      </button>
      {error && (
        <p role="alert" className="alert-error w-full">
          {error}
        </p>
      )}
    </div>
  );
}
