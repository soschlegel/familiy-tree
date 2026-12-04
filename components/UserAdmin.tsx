"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { apiFetch, jsonBody } from "./api-client";
import { ApiTokenList, useHistoryToggle } from "./ApiTokenList";
import { ConfirmDialog, type ConfirmRequest } from "./ConfirmDialog";
import { HelpLink } from "./HelpLink";
import { PersonPicker, type PickerPerson } from "./PersonPicker";
import { UserIdentity } from "./UserIdentity";
import {
  AI_ACCESS_LABEL,
  aiRank,
  countKeys,
  deleteTokenQuestion,
  type AiAccessLevel,
  type TokenRow,
} from "./ai-access-labels";

type FamilyRole = "EDITOR" | "VIEWER";

type Row = {
  id: string;
  email: string;
  name: string | null;
  role: "ADMIN" | "EDITOR" | "VIEWER";
  status: "INVITED" | "ACTIVE" | "BLOCKED";
  lastLoginAt: string | null;
  aiAccess: AiAccessLevel;
  /** Nicht widerrufene, nicht abgelaufene KI-Schlüssel. */
  activeTokens: number;
  /** Familienrechte (Kurzübersicht, Rückfrage beim Löschen). */
  families: { id: string; name: string; role: FamilyRole }[];
  /** Eingeladen, nie angemeldet, kein verknüpftes Konto: E-Mail darf korrigiert werden. */
  neverSignedIn: boolean;
  /** Einziger aktiver Admin — darf weder gelöscht noch herabgestuft werden. */
  lastAdmin: boolean;
  /** Eigene Person („das bin ich“, docs/fachlich/bezugsperson.md). */
  person: { id: string; name: string } | null;
};

/** Was eine Änderung des KI-Rechts für vorhandene Schlüssel bedeutet. */
function aiAccessEffect(from: AiAccessLevel, to: AiAccessLevel, keys: number): string {
  if (keys === 0 || aiRank(to) >= aiRank(from)) return "";
  if (to === "NONE") return " Die vorhandenen Schlüssel funktionieren ab sofort nicht mehr.";
  return " Schlüssel mit Schreibrecht wirken ab sofort nur noch lesend.";
}

const ROLE_LABEL: Record<Row["role"], string> = {
  ADMIN: "Administrator",
  EDITOR: "Bearbeiter",
  VIEWER: "Betrachter",
};

const FAMILY_ROLE_LABEL: Record<FamilyRole, string> = {
  VIEWER: "lesen",
  EDITOR: "bearbeiten",
};

const STATUS_LABEL: Record<Row["status"], string> = {
  INVITED: "eingeladen",
  ACTIVE: "aktiv",
  BLOCKED: "gesperrt",
};

const STATUS_CLASS: Record<Row["status"], string> = {
  INVITED: "badge",
  ACTIVE: "badge-accent",
  BLOCKED:
    "badge border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
};

const displayName = (u: Pick<Row, "name" | "email">) => u.name?.trim() || u.email;

/**
 * Rückfrage beim Löschen: was mitgeht und was bleibt — nach den
 * onDelete-Regeln in prisma/schema.prisma (Cascade bzw. SetNull).
 */
function deleteRequest(u: Row, run: () => Promise<unknown>): ConfirmRequest {
  const families =
    u.families.length === 0
      ? null
      : u.families.length === 1
        ? "die Zuordnung zu einer Familie"
        : `die Zuordnungen zu ${u.families.length} Familien`;
  return {
    title: "Benutzer endgültig löschen?",
    confirmLabel: "Endgültig löschen",
    danger: true,
    onConfirm: run,
    body: (
      <>
        <p>
          <strong className="font-medium">{u.email} endgültig löschen?</strong>
          {u.name ? ` (${u.name})` : ""}
        </p>
        <div>
          <p className="font-medium">Gelöscht werden:</p>
          <ul className="ml-5 list-disc" data-testid="user-delete-gone">
            <li>der Zugang — eine erneute Anmeldung ist erst nach einer neuen Einladung möglich</li>
            {families && <li>{families}</li>}
            <li>alle KI-Schlüssel</li>
            <li>die Anmeldungen (Sitzungen und verknüpfte Google-/GitHub-Konten)</li>
            <li>Favoriten und Geräte für Benachrichtigungen</li>
          </ul>
        </div>
        <div>
          <p className="font-medium">Erhalten bleiben:</p>
          <ul className="ml-5 list-disc" data-testid="user-delete-kept">
            <li>alle Personen im Stammbaum{u.person ? `, auch ${u.person.name}` : ""}</li>
            <li>Protokolleinträge, hochgeladene Bilder, angelegte Quellen und Importläufe — nur ohne Verweis auf diesen Benutzer</li>
          </ul>
        </div>
        <p className="muted">
          Soll die Person nur vorübergehend nicht hinein? Dann lieber <strong className="font-medium">Sperren</strong> — das
          lässt sich rückgängig machen.
        </p>
      </>
    ),
  };
}

function blockRequest(u: Row, run: () => Promise<unknown>): ConfirmRequest {
  return {
    title: "Zugang sperren?",
    confirmLabel: "Sperren",
    onConfirm: run,
    body: (
      <>
        <p>
          <strong className="font-medium">{displayName(u)}</strong> ({u.email}) kann sich danach nicht mehr anmelden;
          eine laufende Anmeldung endet sofort.
        </p>
        <p className="muted">
          Rolle, Familien, Person und KI-Schlüssel bleiben gespeichert. Mit „Entsperren“ ist alles wieder wie vorher.
        </p>
      </>
    ),
  };
}

export function UserAdmin({
  users,
  currentUserId,
  people = [],
  families = [],
  canManageFamilies = false,
  initialShowHistory = false,
}: {
  users: Row[];
  currentUserId: string;
  /** Auswahl für „Person zuordnen“. */
  people?: PickerPerson[];
  /** Alle Familien — für die Familienrechte beim Einladen. */
  families?: { id: string; name: string }[];
  /** Darf Familienrechte vergeben (`family:manage`). */
  canManageFamilies?: boolean;
  /** Verlauf der KI-Schlüssel (widerrufen/abgelaufen) eingeblendet — aus `?verlauf=1`. */
  initialShowHistory?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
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

  // --- Einladen in einem Schritt -------------------------------------------
  const ids = useId();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Row["role"]>("VIEWER");
  const [inviteFamilies, setInviteFamilies] = useState<Record<string, FamilyRole | "">>({});
  const [invitePerson, setInvitePerson] = useState("");

  function resetInvite() {
    setEmail("");
    setName("");
    setRole("VIEWER");
    setInviteFamilies({});
    setInvitePerson("");
  }

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    // Administratoren sehen ohnehin alle Familien — keine Rechte je Familie.
    const chosen =
      role === "ADMIN" || !canManageFamilies
        ? []
        : Object.entries(inviteFamilies)
            .filter((entry): entry is [string, FamilyRole] => entry[1] !== "")
            .map(([familyId, r]) => ({ familyId, role: r }));
    const ok = await call(
      "/api/users",
      jsonBody("POST", { email, name, role, families: chosen, personId: invitePerson || null }),
      `${email.trim().toLowerCase()} eingeladen.`,
    );
    if (ok) {
      resetInvite();
      setInviteOpen(false);
    }
  }

  const patch = (id: string, data: Partial<Pick<Row, "role" | "status">>, success: string) =>
    call(`/api/users/${id}`, jsonBody("PATCH", data), success);

  // --- Sperren, Löschen und E-Mail korrigieren ------------------------------
  const [editingEmail, setEditingEmail] = useState<string | null>(null);
  const [newEmail, setNewEmail] = useState("");

  function askBlock(u: Row) {
    setConfirmRequest(
      blockRequest(u, () => patch(u.id, { status: "BLOCKED" }, `${u.email} gesperrt.`)),
    );
  }

  function askDelete(u: Row) {
    setConfirmRequest(
      deleteRequest(u, () => call(`/api/users/${u.id}`, { method: "DELETE" }, `${u.email} gelöscht.`)),
    );
  }

  async function saveEmail(e: React.FormEvent, u: Row) {
    e.preventDefault();
    const ok = await call(
      `/api/users/${u.id}`,
      jsonBody("PATCH", { email: newEmail }),
      `E-Mail-Adresse von ${u.email} in ${newEmail.trim().toLowerCase()} geändert.`,
    );
    if (ok) setEditingEmail(null);
  }

  // --- Eigene Person („das bin ich“) ---------------------------------------
  const [editingPerson, setEditingPerson] = useState<string | null>(null);
  const [pickedPerson, setPickedPerson] = useState("");

  async function savePerson(u: Row, personId: string | null) {
    const picked = personId ? (people.find((p) => p.id === personId) ?? null) : null;
    const ok = await call(
      `/api/users/${u.id}`,
      jsonBody("PATCH", { personId }),
      personId
        ? `${u.email} ist jetzt ${picked ? [picked.givenName, picked.familyName].filter(Boolean).join(" ") : "zugeordnet"}.`
        : `Zuordnung von ${u.email} aufgehoben.`,
    );
    if (ok) setEditingPerson(null);
  }

  // --- KI-Zugang -----------------------------------------------------------
  const [openKeys, setOpenKeys] = useState<string | null>(null);
  const [keys, setKeys] = useState<Record<string, TokenRow[] | "loading" | "error">>({});
  // Ein Schalter für alle aufgeklappten Schlüssellisten, gemerkt in der Adresse.
  const [showHistory, setShowHistory] = useHistoryToggle(initialShowHistory);

  async function loadKeys(userId: string) {
    setKeys((k) => ({ ...k, [userId]: "loading" }));
    const res = await apiFetch<{ tokens: TokenRow[] }>(
      `/api/ai-tokens?all=1&userId=${encodeURIComponent(userId)}`,
    );
    setKeys((k) => ({ ...k, [userId]: res.ok ? res.data.tokens : "error" }));
    if (!res.ok) setError(res.message);
  }

  function toggleKeys(userId: string) {
    if (openKeys === userId) {
      setOpenKeys(null);
      return;
    }
    setOpenKeys(userId);
    void loadKeys(userId);
  }

  async function setAiAccess(u: Row, to: AiAccessLevel) {
    if (to === u.aiAccess) return;
    if (
      to === "NONE" &&
      !confirm(
        `KI-Zugang von ${u.email} entziehen?` +
          (u.activeTokens > 0
            ? `\n\n${countKeys(u.activeTokens)} funktionieren dann sofort nicht mehr. ` +
              "Sie bleiben gespeichert und wirken wieder, falls der Zugang erneut vergeben wird — " +
              "wer das nicht will, widerruft sie zusätzlich."
            : "")
      )
    )
      return;
    const ok = await call(
      `/api/users/${u.id}/ai-access`,
      jsonBody("PUT", { aiAccess: to }),
      `KI-Zugang von ${u.email}: ${AI_ACCESS_LABEL[to]}.${aiAccessEffect(u.aiAccess, to, u.activeTokens)}`,
    );
    // Wirksame Stufen in einer offenen Schlüsselliste neu darstellen.
    if (ok && openKeys === u.id) void loadKeys(u.id);
  }

  async function revokeKey(u: Row, t: TokenRow) {
    if (!confirm(`Schlüssel „${t.name}“ (${t.prefix}…) von ${u.email} widerrufen? Er funktioniert danach sofort nicht mehr.`))
      return;
    const ok = await call(
      `/api/ai-tokens/${t.id}`,
      { method: "DELETE" },
      `Schlüssel „${t.name}“ von ${u.email} widerrufen.`,
    );
    if (ok) void loadKeys(u.id);
  }

  async function deleteKey(u: Row, t: TokenRow) {
    if (!confirm(deleteTokenQuestion(t, u.email))) return;
    await call(`/api/ai-tokens/${t.id}?endgueltig=1`, { method: "DELETE" }, `Schlüssel „${t.name}“ von ${u.email} gelöscht.`);
    // Auch nach einer Ablehnung (z.B. inzwischen benutzt) den aktuellen Stand zeigen.
    void loadKeys(u.id);
  }

  const panel = "rounded-lg bg-stone-50/70 p-3 dark:bg-stone-900/40";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className={inviteOpen ? "btn-secondary" : "btn-primary"}
          aria-expanded={inviteOpen}
          aria-controls={`${ids}-invite`}
          onClick={() => setInviteOpen((o) => !o)}
          data-testid="user-invite-toggle"
        >
          {inviteOpen ? "Einladen schließen" : "Benutzer einladen"}
        </button>
        <span className="text-sm muted" data-testid="user-count">
          {users.length === 1 ? "1 Benutzer" : `${users.length} Benutzer`}
        </span>
      </div>

      {inviteOpen && (
        <form
          id={`${ids}-invite`}
          onSubmit={invite}
          aria-label="Benutzer einladen"
          className="card space-y-4 p-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="section-title">Benutzer einladen</h2>
            <HelpLink to="benutzerEinladen" />
          </div>
          <div className="cols-field gap-3">
            <div className="col-span-2 max-sm:col-span-1">
              <label htmlFor="invite-email" className="field-label">
                E-Mail-Adresse
              </label>
              <input
                id="invite-email"
                type="email"
                required
                autoComplete="off"
                placeholder="name@example.org"
                className="field w-full"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="col-span-2 max-sm:col-span-1">
              <label htmlFor="invite-name" className="field-label">
                Anzeigename (freiwillig)
              </label>
              <input
                id="invite-name"
                autoComplete="off"
                maxLength={120}
                placeholder="z.B. Tante Erna"
                className="field w-full"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="invite-role" className="field-label">
                Rolle
              </label>
              <select
                id="invite-role"
                className="field w-full"
                value={role}
                onChange={(e) => setRole(e.target.value as Row["role"])}
              >
                <option value="VIEWER">Betrachter</option>
                <option value="EDITOR">Bearbeiter</option>
                <option value="ADMIN">Administrator</option>
              </select>
            </div>
          </div>

          {canManageFamilies && families.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Familien</legend>
              {role === "ADMIN" ? (
                <p className="text-sm muted" data-testid="invite-families-admin">
                  Administratoren sehen und ändern alle Familien — hier ist nichts festzulegen.
                </p>
              ) : (
                <>
                  <p className="max-w-2xl text-xs muted">
                    Was die Person je Familie darf. Ohne Familie sieht sie nach der Anmeldung noch niemanden.
                  </p>
                  <div className="cols-field gap-3" data-testid="invite-families">
                    {families.map((f) => (
                      <div key={f.id} className="min-w-0">
                        <label htmlFor={`${ids}-fam-${f.id}`} className="field-label truncate">
                          {f.name}
                        </label>
                        <select
                          id={`${ids}-fam-${f.id}`}
                          className="field w-full"
                          aria-label={`Zugriff auf ${f.name}`}
                          value={inviteFamilies[f.id] ?? ""}
                          onChange={(e) =>
                            setInviteFamilies((m) => ({ ...m, [f.id]: e.target.value as FamilyRole | "" }))
                          }
                        >
                          <option value="">kein Zugriff</option>
                          <option value="VIEWER">lesen</option>
                          <option value="EDITOR">bearbeiten</option>
                        </select>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </fieldset>
          )}

          <div className="max-w-xl">
            <span id={`${ids}-person`} className="field-label">
              Person im Stammbaum (freiwillig)
            </span>
            <PersonPicker
              people={people}
              value={invitePerson}
              onChange={setInvitePerson}
              labelledBy={`${ids}-person`}
              placeholder="Name suchen…"
            />
            <p className="mt-1 text-xs muted">
              Wer die Person im Stammbaum ist — Baum und Personenseiten zeigen dann den Verwandtschaftsgrad zu ihr.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-stone-200 pt-3 dark:border-stone-800">
            <button disabled={busy} className="btn-primary">
              {busy ? "Speichert…" : "Einladen"}
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => {
                resetInvite();
                setInviteOpen(false);
              }}
            >
              Abbrechen
            </button>
          </div>
        </form>
      )}

      <div aria-live="polite" className="empty:hidden">
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        {notice && !error && <p className="alert-success">{notice}</p>}
      </div>

      <ul className="cols-user gap-4" aria-label="Benutzer">
        {users.map((u) => {
          const self = u.id === currentUserId;
          const blocked = u.status === "BLOCKED";
          const open = openKeys === u.id;
          const list = keys[u.id];
          const deleteWhy = self ? "eigener Zugang" : u.lastAdmin ? "letzter aktiver Admin" : null;
          return (
            <li
              key={u.id}
              data-testid="user-row"
              data-email={u.email}
              className={`card flex min-w-0 flex-col gap-3 p-4 ${open ? "col-span-full" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <UserIdentity name={u.name} email={u.email} self={self} />
                <span className={STATUS_CLASS[u.status]} data-testid="user-status">
                  {STATUS_LABEL[u.status]}
                </span>
              </div>

              <div className="cols-field gap-3">
                <div>
                  <label htmlFor={`${ids}-role-${u.id}`} className="field-label">
                    Rolle
                  </label>
                  <select
                    id={`${ids}-role-${u.id}`}
                    className="field w-full"
                    aria-label={`Rolle von ${u.email}`}
                    value={u.role}
                    disabled={busy || self}
                    onChange={(e) =>
                      void patch(u.id, { role: e.target.value as Row["role"] }, `Rolle von ${u.email} geändert.`)
                    }
                  >
                    {Object.entries(ROLE_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`${ids}-ai-${u.id}`} className="field-label">
                    KI-Zugang
                  </label>
                  <select
                    id={`${ids}-ai-${u.id}`}
                    className="field w-full"
                    aria-label={`KI-Zugang von ${u.email}`}
                    value={u.aiAccess}
                    disabled={busy}
                    onChange={(e) => void setAiAccess(u, e.target.value as AiAccessLevel)}
                  >
                    {(Object.keys(AI_ACCESS_LABEL) as AiAccessLevel[]).map((value) => (
                      <option key={value} value={value}>
                        {AI_ACCESS_LABEL[value]}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <dl className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5 text-sm">
                <dt className="text-xs muted">Familien</dt>
                <dd className="min-w-0" data-testid="user-families">
                  {u.role === "ADMIN" ? (
                    <span>alle (Administrator)</span>
                  ) : u.families.length === 0 ? (
                    <span className="muted">keine — sieht noch niemanden</span>
                  ) : (
                    u.families.map((f, i) => (
                      <span key={f.id}>
                        {i > 0 && ", "}
                        {f.name} <span className="muted">({FAMILY_ROLE_LABEL[f.role]})</span>
                      </span>
                    ))
                  )}
                  {canManageFamilies && u.role !== "ADMIN" && (
                    <>
                      {" "}
                      <Link href={`/admin/families#zugriff-${u.id}`} className="btn-link whitespace-nowrap">
                        ändern<span className="sr-only"> (Familien von {u.email})</span>
                      </Link>
                    </>
                  )}
                </dd>

                <dt className="text-xs muted">Person</dt>
                <dd className="min-w-0" data-testid="user-person">
                  {u.person ? (
                    <Link href={`/people/${u.person.id}`} className="underline underline-offset-2">
                      {u.person.name}
                    </Link>
                  ) : (
                    <span className="muted">keine</span>
                  )}{" "}
                  <button
                    type="button"
                    disabled={busy}
                    className="btn-link"
                    aria-expanded={editingPerson === u.id}
                    aria-controls={`person-edit-${u.id}`}
                    data-testid="user-person-edit"
                    onClick={() => {
                      setEditingPerson(editingPerson === u.id ? null : u.id);
                      setPickedPerson(u.person?.id ?? "");
                    }}
                  >
                    {u.person ? "ändern" : "zuordnen"}
                    <span className="sr-only"> (Person von {u.email})</span>
                  </button>
                </dd>

                <dt className="text-xs muted">Anmeldung</dt>
                <dd data-testid="user-last-login">
                  {u.lastLoginAt ? `zuletzt ${new Date(u.lastLoginAt).toLocaleString("de-DE")}` : "nie"}
                </dd>

                <dt className="text-xs muted">Schlüssel</dt>
                <dd>
                  <button
                    type="button"
                    className="btn-link whitespace-nowrap"
                    aria-expanded={open}
                    aria-controls={`ai-keys-${u.id}`}
                    data-testid="user-ai-keys-toggle"
                    onClick={() => toggleKeys(u.id)}
                  >
                    <span className="sr-only">{`Schlüssel von ${u.email}: ${u.activeTokens} aktiv`}</span>
                    <span aria-hidden>
                      {u.activeTokens} aktiv {open ? "▴" : "▾"}
                    </span>
                  </button>
                </dd>
              </dl>

              {editingPerson === u.id && (
                <form
                  id={`person-edit-${u.id}`}
                  data-testid="user-person-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pickedPerson) void savePerson(u, pickedPerson);
                  }}
                  aria-label={`Person von ${u.email} zuordnen`}
                  className={`${panel} flex flex-wrap items-end gap-2`}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <span id={`person-label-${u.id}`} className="field-label">
                      Das ist {displayName(u)}
                    </span>
                    <PersonPicker
                      people={people}
                      value={pickedPerson}
                      onChange={setPickedPerson}
                      labelledBy={`person-label-${u.id}`}
                    />
                  </div>
                  <button disabled={busy || !pickedPerson} className="btn-primary">
                    {busy ? "Speichert…" : "Speichern"}
                  </button>
                  {u.person && (
                    <button type="button" disabled={busy} className="btn-secondary" onClick={() => void savePerson(u, null)}>
                      Zuordnung aufheben
                    </button>
                  )}
                  <button type="button" disabled={busy} className="btn-secondary" onClick={() => setEditingPerson(null)}>
                    Abbrechen
                  </button>
                  <p className="basis-full text-xs muted">
                    Bezugsperson des Benutzers: Baum und Personenseiten zeigen den Verwandtschaftsgrad zu ihr.
                    Jeder kann das auf einer Personenseite auch selbst mit „Das bin ich“ festlegen.
                  </p>
                </form>
              )}

              {editingEmail === u.id && (
                <form
                  id={`email-edit-${u.id}`}
                  data-testid="user-email-edit"
                  onSubmit={(e) => void saveEmail(e, u)}
                  aria-label={`Adresse von ${u.email} korrigieren`}
                  className={`${panel} flex flex-wrap items-end gap-2`}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <label htmlFor={`email-new-${u.id}`} className="field-label">
                      Neue E-Mail-Adresse
                    </label>
                    <input
                      id={`email-new-${u.id}`}
                      type="email"
                      required
                      className="field w-full"
                      value={newEmail}
                      onChange={(e) => setNewEmail(e.target.value)}
                    />
                  </div>
                  <button disabled={busy} className="btn-primary">
                    {busy ? "Speichert…" : "Speichern"}
                  </button>
                  <button type="button" disabled={busy} className="btn-secondary" onClick={() => setEditingEmail(null)}>
                    Abbrechen
                  </button>
                  <p className="basis-full text-xs muted">
                    Möglich, solange sich der Benutzer noch nie angemeldet hat. Familien, Rolle und KI-Zugang bleiben.
                  </p>
                </form>
              )}

              {open && (
                <div id={`ai-keys-${u.id}`} data-testid="user-ai-keys" className={panel}>
                  <p className="mb-2 text-xs font-medium text-stone-600 dark:text-stone-400">
                    KI-Schlüssel von {u.email}
                  </p>
                  {list === "loading" || list === undefined ? (
                    <p className="text-sm muted">Lädt…</p>
                  ) : list === "error" ? (
                    <p className="text-sm muted">Schlüssel konnten nicht geladen werden.</p>
                  ) : list.length === 0 ? (
                    <p className="text-sm muted">Noch keine Schlüssel angelegt.</p>
                  ) : (
                    <div className="card overflow-x-auto">
                      <ApiTokenList
                        tokens={list}
                        userAccess={u.aiAccess}
                        busy={busy}
                        onRevoke={(t) => void revokeKey(u, t)}
                        onDelete={(t) => void deleteKey(u, t)}
                        label={`KI-Schlüssel von ${u.email}`}
                        showHistory={showHistory}
                        onShowHistoryChange={setShowHistory}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Aktionen am Kartenende: Korrektur und Sperren links,
                  Löschen abgesetzt rechts — nie zwei rote Textlinks nebeneinander. */}
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-stone-200 pt-3 dark:border-stone-800">
                {!self && u.neverSignedIn && (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn-secondary btn-sm"
                    aria-expanded={editingEmail === u.id}
                    aria-controls={`email-edit-${u.id}`}
                    onClick={() => {
                      setEditingEmail(editingEmail === u.id ? null : u.id);
                      setNewEmail(u.email);
                    }}
                  >
                    E-Mail ändern<span className="sr-only"> von {u.email}</span>
                  </button>
                )}
                {!self && (
                  <button
                    type="button"
                    disabled={busy}
                    className="btn-secondary btn-sm"
                    data-testid={blocked ? "user-unblock" : "user-block"}
                    onClick={() =>
                      blocked ? void patch(u.id, { status: "ACTIVE" }, `${u.email} entsperrt.`) : askBlock(u)
                    }
                  >
                    {blocked ? "Entsperren" : "Sperren"}
                    <span className="sr-only"> ({u.email})</span>
                  </button>
                )}
                <span className="ml-auto flex items-center gap-2">
                  {deleteWhy && (
                    <span id={`delete-why-${u.id}`} className="text-xs muted" data-testid="user-delete-why">
                      {deleteWhy}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={busy || deleteWhy !== null}
                    className="btn-danger btn-sm"
                    aria-label={`${u.email} löschen`}
                    aria-haspopup="dialog"
                    aria-describedby={deleteWhy ? `delete-why-${u.id}` : undefined}
                    onClick={() => askDelete(u)}
                  >
                    Löschen …
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="max-w-2xl text-sm muted" data-testid="ai-access-hint">
        <strong className="font-medium text-stone-700 dark:text-stone-300">KI-Zugang</strong> erlaubt
        einem KI-Assistenten (z.B. Claude Code) über persönliche Schlüssel den Zugriff im Namen des
        Benutzers. Er gilt nur, wenn er hier ausdrücklich vergeben ist — auch Administratoren haben
        ihn sonst nicht. Die Familienrechte gelten zusätzlich: „lesen und schreiben“ erlaubt nie
        mehr, als der Benutzer in der App selbst darf. Herabsetzen wirkt sofort auf alle vorhandenen
        Schlüssel. Eigene Schlüssel verwaltet jeder unter{" "}
        <Link href="/ai-access" className="underline">
          KI-Zugang
        </Link>
        .
      </p>

      <ConfirmDialog request={confirmRequest} onClose={() => setConfirmRequest(null)} testId="user-confirm" />
    </div>
  );
}
