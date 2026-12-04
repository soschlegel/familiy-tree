import Link from "next/link";

import { can } from "@/lib/authz";
import { emailLoginMode } from "@/lib/email-login";
import { prisma } from "@/lib/prisma";
import { loadScope } from "@/lib/scope";
import { listPickablePersons } from "@/lib/services";
import { requirePage } from "@/lib/session";
import { HelpLink } from "@/components/HelpLink";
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
  const [users, families] = await Promise.all([
    prisma.user.findMany({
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
        // Familienrechte — als Kurzübersicht je Benutzer und für die Rückfrage beim Löschen.
        families: { select: { role: true, family: { select: { id: true, name: true } } } },
        _count: {
          select: {
            // Verknüpfte Anmeldekonten (Google/GitHub) — für „E-Mail korrigieren“.
            accounts: true,
            // Aktive KI-Schlüssel: nicht widerrufen, nicht abgelaufen.
            apiTokens: {
              where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
            },
          },
        },
      },
    }),
    prisma.family.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);

  // Auswahl für „Person zuordnen“ — Administratoren sehen alle Personen.
  const people = await listPickablePersons(await loadScope(session.user.id, session.user.role));

  // Wie in app/api/users/[id]/route.ts: zählt nur, wer sich schon angemeldet hat.
  const activeAdmins = users.filter((u) => u.role === "ADMIN" && u.status === "ACTIVE").length;

  return (
    // Seitenbreite „breit“ (components/pageWidth.ts): die Benutzerkarten
    // fließen über die ganze Breite (cols-user), Fließtext bleibt auf Lesebreite.
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Verwaltung</p>
        <h1 className="page-title">Benutzer</h1>
        <p className="mt-1 max-w-2xl text-sm muted">
          Nur hier eingetragene E-Mail-Adressen können sich anmelden — ein
          gültiges Google- oder GitHub-Konto allein genügt nicht. Welche
          Familien jemand sehen darf, legst du beim Einladen fest oder später
          unter{" "}
          <Link href="/admin/families" className="underline underline-offset-2">
            Familien und Zugriffe
          </Link>
          .{" "}
          <HelpLink to="benutzer" />
        </p>
        {emailLoginMode() && (
          <p className="mt-1 max-w-2xl text-sm muted">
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
        families={families}
        canManageFamilies={can(session.user.role, "family:manage")}
        users={users.map(({ _count, person, families: memberships, ...u }) => ({
          ...u,
          person: person ? { id: person.id, name: [person.givenName, person.familyName].filter(Boolean).join(" ") } : null,
          lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          activeTokens: _count.apiTokens,
          families: memberships
            .map((m) => ({ id: m.family.id, name: m.family.name, role: m.role }))
            .sort((a, b) => a.name.localeCompare(b.name, "de")),
          neverSignedIn: u.status === "INVITED" && !u.lastLoginAt && _count.accounts === 0,
          lastAdmin: u.role === "ADMIN" && u.status === "ACTIVE" && activeAdmins <= 1,
        }))}
        currentUserId={session.user.id}
      />
    </div>
  );
}
