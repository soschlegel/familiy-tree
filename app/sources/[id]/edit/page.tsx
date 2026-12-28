import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { requireScope } from "@/lib/session";
import { getSourceForm, listScanCandidates } from "@/lib/services";
import { SourceForm } from "@/components/SourceForm";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quelle bearbeiten" };

export default async function EditSourcePage({ params }: { params: Promise<{ id: string }> }) {
  const { scope } = await requireScope();
  const { id } = await params;
  const source = await getSourceForm(scope, id);
  if (!source) notFound();
  if (!source.canEdit) redirect(`/sources/${id}`);

  const scanCandidates = await listScanCandidates(scope, id);

  return (
    <div className="space-y-5">
      <Link href={`/sources/${id}`} className="btn-link text-sm">
        ← Zurück zur Quelle
      </Link>
      <div>
        <p className="eyebrow">Bearbeiten</p>
        <h1 className="page-title">{source.title}</h1>
      </div>
      <SourceForm sourceId={id} initial={source.state} scanCandidates={scanCandidates} />
    </div>
  );
}
