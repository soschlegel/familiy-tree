import Link from "next/link";
import { notFound, permanentRedirect, redirect } from "next/navigation";

import { prisma } from "@/lib/prisma";
import { resolvePersonRedirect } from "@/lib/services";
import { requireScope } from "@/lib/session";
import { canEditPerson, canViewPerson } from "@/lib/scope";
import { PersonForm } from "@/components/PersonForm";
import { personFormState } from "@/lib/services/person-form";
import { personName } from "@/lib/person-name";

export const dynamic = "force-dynamic";
export const metadata = { title: "Person bearbeiten" };

export default async function EditPersonPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { scope } = await requireScope();
  const { id } = await params;

  const person = await prisma.person.findUnique({
    where: { id },
    include: { families: { select: { familyId: true } } },
  });
  if (!person) {
    // Alte Kennung einer aufgegangenen Person → Bearbeiten der bleibenden.
    const mergedInto = await resolvePersonRedirect(scope, id);
    if (mergedInto) permanentRedirect(`/people/${mergedInto}/edit`);
    notFound();
  }

  const familyIds = person.families.map((f) => f.familyId);
  if (!canViewPerson(scope, familyIds)) notFound();
  if (!canEditPerson(scope, familyIds)) redirect(`/people/${id}`);

  return (
    <div className="space-y-5">
      <Link href={`/people/${person.id}`} className="btn-link text-sm">
        ← Zurück zur Person
      </Link>
      <div>
        <p className="eyebrow">Bearbeiten</p>
        <h1 className="page-title">
          {personName(person)}
        </h1>
      </div>
      <PersonForm personId={person.id} initial={personFormState(person)} />
    </div>
  );
}
