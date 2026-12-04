import { prisma } from "@/lib/prisma";
import { requirePage } from "@/lib/session";
import { FamilyAdmin } from "@/components/FamilyAdmin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Familien" };

export default async function FamiliesPage() {
  await requirePage("family:manage");

  const [families, users, unassignedPersons] = await Promise.all([
    prisma.family.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { persons: true, members: true } } },
    }),
    // Reihenfolge wie auf „Benutzer“: Rolle, dann E-Mail.
    prisma.user.findMany({
      orderBy: [{ role: "asc" }, { email: "asc" }],
      include: { families: { select: { familyId: true, role: true } } },
    }),
    prisma.person.count({ where: { families: { none: {} } } }),
  ]);

  return (
    // Seitenbreite „breit“ wie „Benutzer“ (components/pageWidth.ts): Familien
    // und Benutzerkarten fließen über die ganze Breite.
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Verwaltung</p>
        <h1 className="page-title">Familien und Zugriffe</h1>
        <p className="mt-1 max-w-2xl text-sm muted">
          Personen gehören zu Familien; über die Familie entscheidet sich, wer
          sie sehen und bearbeiten darf.
        </p>
      </div>

      <FamilyAdmin
        families={families.map((f) => ({
          id: f.id,
          name: f.name,
          description: f.description,
          personCount: f._count.persons,
          memberCount: f._count.members,
        }))}
        users={users.map((u) => ({
          id: u.id,
          email: u.email,
          name: u.name,
          isAdmin: u.role === "ADMIN",
          status: u.status,
          roles: Object.fromEntries(
            u.families.map((f) => [f.familyId, f.role]),
          ) as Record<string, "EDITOR" | "VIEWER">,
        }))}
        unassignedPersons={unassignedPersons}
      />
    </div>
  );
}
