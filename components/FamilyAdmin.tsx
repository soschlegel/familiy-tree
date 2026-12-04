"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { ConfirmDialog, type ConfirmRequest } from "./ConfirmDialog";
import { HelpLink } from "./HelpLink";
import { UserIdentity } from "./UserIdentity";

type Family = {
  id: string;
  name: string;
  description: string | null;
  personCount: number;
  memberCount: number;
};

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  status: "INVITED" | "ACTIVE" | "BLOCKED";
  roles: Record<string, "EDITOR" | "VIEWER">;
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Rückfrage beim Löschen einer Familie: was geht, was bleibt. */
function deleteFamilyRequest(f: Family, run: () => Promise<unknown>): ConfirmRequest {
  return {
    title: "Familie löschen?",
    confirmLabel: "Familie löschen",
    danger: true,
    onConfirm: run,
    body: (
      <>
        <p>
          <strong className="font-medium">„{f.name}“</strong> löschen?
        </p>
        {f.personCount + f.memberCount > 0 ? (
          <>
            <p>
              Daran hängen {count(f.personCount, "Person", "Personen")} und{" "}
              {count(f.memberCount, "Benutzerzuordnung", "Benutzerzuordnungen")}. Die Zuordnungen verschwinden mit der
              Familie; die Personen selbst bleiben erhalten.
            </p>
            <p className="muted">
              Personen, die danach zu keiner Familie mehr gehören, sind nur noch für Administratoren sichtbar.
            </p>
          </>
        ) : (
          <p className="muted">An dieser Familie hängen keine Personen und keine Benutzer.</p>
        )}
      </>
    ),
  };
}

export function FamilyAdmin({
  families,
  users,
  unassignedPersons,
}: {
  families: Family[];
  users: UserRow[];
  unassignedPersons: number;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmRequest | null>(null);

  async function call(url: string, init: RequestInit, success: string) {
    if (busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    const res = await apiFetch(url, init);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return false;
    }
    setNotice(success);
    router.refresh();
    return true;
  }

  async function createFamily(e: React.FormEvent) {
    e.preventDefault();
    const ok = await call("/api/families", jsonBody("POST", { name }), `Familie „${name}“ angelegt.`);
    if (ok) setName("");
  }

  function askRemoveFamily(f: Family) {
    setConfirmRequest(
      deleteFamilyRequest(f, () =>
        call(`/api/families/${f.id}?force=true`, { method: "DELETE" }, `Familie „${f.name}“ gelöscht.`),
      ),
    );
  }

  function setRole(userId: string, familyId: string, role: "EDITOR" | "VIEWER" | null) {
    return call(`/api/families/${familyId}/members`, jsonBody("POST", { userId, role }), "Zugriff gespeichert.");
  }

  return (
    <div className="space-y-8">
      <div aria-live="polite" className="empty:hidden">
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        {notice && !error && <p className="alert-success">{notice}</p>}
      </div>

      {unassignedPersons > 0 && (
        <p className="alert-warning max-w-3xl">
          {count(unassignedPersons, "Person ist", "Personen sind")} keiner Familie zugeordnet und damit nur für
          Administratoren sichtbar. Die Zuordnung erfolgt auf der jeweiligen Personenseite —{" "}
          <a href="/research" className="underline">
            Liste unter Recherche → Ohne Familie
          </a>
          .
        </p>
      )}

      <section className="space-y-3" aria-labelledby="families-title">
        <h2 id="families-title" className="section-title">
          Familien
        </h2>

        <ul className="cols-card gap-3" aria-label="Familien">
          {families.map((f) => (
            <li key={f.id} className="card flex flex-wrap items-center gap-x-3 gap-y-2 p-4" data-testid="family-card">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{f.name}</p>
                <p className="text-xs muted">
                  {count(f.personCount, "Person", "Personen")} · {count(f.memberCount, "Benutzer", "Benutzer")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => askRemoveFamily(f)}
                disabled={busy}
                aria-label={`Familie ${f.name} löschen`}
                aria-haspopup="dialog"
                className="btn-danger btn-sm"
              >
                Löschen …
              </button>
            </li>
          ))}
          <li className="card border-dashed p-4">
            <form onSubmit={createFamily} className="flex flex-wrap items-end gap-2" aria-label="Familie anlegen">
              <div className="min-w-0 flex-1 basis-40">
                <label htmlFor="new-family" className="field-label">
                  Neue Familie
                </label>
                <input
                  id="new-family"
                  required
                  aria-label="Name der neuen Familie"
                  placeholder="Name der Familie"
                  className="field w-full"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <button disabled={busy} className="btn-primary">
                Anlegen
              </button>
            </form>
          </li>
        </ul>
        {families.length === 0 && <p className="text-sm muted">Noch keine Familien angelegt.</p>}
      </section>

      {families.length > 0 && (
        <section className="space-y-3" aria-labelledby="access-title">
          <div>
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 id="access-title" className="section-title">
                Zugriffe
              </h2>
              <HelpLink to="zugriffe" />
            </div>
            <p className="max-w-2xl text-sm muted">
              Je Benutzer und Familie: kein Zugriff, lesen oder bearbeiten. Jede Änderung gilt sofort.
              Administratoren sehen und ändern grundsätzlich alles. Neue Benutzer lädst du unter{" "}
              <Link href="/admin/users" className="underline underline-offset-2">
                Benutzer
              </Link>{" "}
              ein — dort lassen sich die Familien gleich mit festlegen.
            </p>
          </div>

          <ul className="cols-user gap-4" aria-label="Zugriffe je Benutzer">
            {users.map((u) => (
              <li
                key={u.id}
                id={`zugriff-${u.id}`}
                className="card scroll-mt-20 space-y-3 p-4 target:ring-2 target:ring-accent-500"
                data-testid="access-card"
                data-email={u.email}
              >
                <UserIdentity name={u.name} email={u.email}>
                  {u.isAdmin && <span className="badge">Administrator</span>}
                  {u.status === "BLOCKED" && (
                    <span className="badge border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
                      gesperrt
                    </span>
                  )}
                </UserIdentity>
                {u.isAdmin ? (
                  <p className="text-sm muted">Sieht und ändert alle Familien.</p>
                ) : (
                  <div className="cols-field gap-3">
                    {families.map((f) => (
                      <div key={f.id} className="min-w-0">
                        <label htmlFor={`access-${u.id}-${f.id}`} className="field-label truncate">
                          {f.name}
                        </label>
                        <select
                          id={`access-${u.id}-${f.id}`}
                          className="field w-full"
                          aria-label={`Zugriff von ${u.name ?? u.email} auf ${f.name}`}
                          disabled={busy}
                          value={u.roles[f.id] ?? ""}
                          onChange={(e) =>
                            void setRole(u.id, f.id, e.target.value === "" ? null : (e.target.value as "EDITOR" | "VIEWER"))
                          }
                        >
                          <option value="">kein Zugriff</option>
                          <option value="VIEWER">lesen</option>
                          <option value="EDITOR">bearbeiten</option>
                        </select>
                      </div>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <ConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} testId="family-confirm" />
    </div>
  );
}
