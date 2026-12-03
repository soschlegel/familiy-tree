import { emailLoginMode } from "@/lib/email-login";
import { prisma } from "@/lib/prisma";
import { loadScope } from "@/lib/scope";
import { listPickablePersons } from "@/lib/services";
import { requirePage } from "@/lib/session";
import { UserAdmin } from "@/components/UserAdmin";
import { HISTORY_PARAM } from "@/components/ai-access-labels";

export const dynamic = "force-dynamic";
export const metadata = { title: "Benutzer" };

export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage("user:manage");

  const now = new Date();
  const users = await prisma.user.findMany({
    orderBy: [{ role: "asc" }, { email: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      status: true,
      lastLoginAt: true,
      aiAccess: true,
      // Eigene Person („das bin ich“, docs/fachlich/bezugsperson.md).
      person: { select: { id: true, givenName: true, familyName: true } },
      // Aktive KI-Schlüssel: nicht widerrufen, nicht abgelaufen.
      _count: {
        select: {
          // Verknüpfte Anmeldekonten (Google/GitHub) und Familienzuordnungen —
          // für „E-Mail korrigieren“ bzw. die Rückfrage beim Löschen.
          accounts: true,
          families: true,
          apiTokens: {
            where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
          },
        },
      },
    },
  });

  // Auswahl für „Person zuordnen“ — Administratoren sehen alle Personen.
  const people = await listPickablePersons(await loadScope(session.user.id, session.user.role));

  // Wie in app/api/users/[id]/route.ts: zählt nur, wer sich schon angemeldet hat.
  const activeAdmins = users.filter((u) => u.role === "ADMIN" && u.status === "ACTIVE").length;

  return (
    // Breite Seite, aber höchstens 90rem: eine Tabelle zum Bearbeiten gewinnt
    // über diese Breite nichts — die Zeilen würden nur auseinandergezogen.
    <div className="max-w-[90rem] space-y-4">
      <div>
        <p className="eyebrow">Verwaltung</p>
        <h1 className="page-title">Benutzer</h1>
        <p className="mt-1 text-sm muted max-w-3xl">
          Nur hier eingetragene E-Mail-Adressen können sich anmelden — ein
          gültiges Google- oder GitHub-Konto allein genügt nicht.
        </p>
        {emailLoginMode() && (
          <p className="mt-1 text-sm muted max-w-3xl">
            Wer kein Google- oder GitHub-Konto hat, meldet sich auf der
            Anmeldeseite mit „Link zusenden“ an: Die App schickt dann einen
            Anmeldelink an die eingeladene Adresse. Beim Einladen selbst geht
            keine E-Mail hinaus — sag der Person Bescheid.
          </p>
        )}
      </div>

      <UserAdmin
        initialShowHistory={(await searchParams)[HISTORY_PARAM] === "1"}
        people={people}
        users={users.map(({ _count, person, ...u }) => ({
          ...u,
          person: person ? { id: person.id, name: [person.givenName, person.familyName].filter(Boolean).join(" ") } : null,
          lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          activeTokens: _count.apiTokens,
          familyCount: _count.families,
          neverSignedIn: u.status === "INVITED" && !u.lastLoginAt && _count.accounts === 0,
          lastAdmin: u.role === "ADMIN" && u.status === "ACTIVE" && activeAdmins <= 1,
        }))}
        currentUserId={session.user.id}
      />
    </div>
  );
}
