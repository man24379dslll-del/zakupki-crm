import { notFound, redirect } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { getWriteoff } from "@/lib/services/counts";
import { PageHeader } from "@/components/ui";
import { WriteoffForm } from "../../form";

export const metadata = { title: "Исправить акт списания" };

export default async function EditWriteoffPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.stockEdit);
  const w = await getWriteoff((await params).id);
  if (!w || w.deletedAt) notFound();
  if (w.status !== "DRAFT") redirect(`/stock/writeoffs/${w.id}`);
  return (
    <>
      <PageHeader help="stock-writeoffs" title={`Акт списания № ${w.number}`} back={{ href: `/stock/writeoffs/${w.id}`, label: "Акт" }} />
      <WriteoffForm v={{ id: w.id, date: w.date, warehouseId: w.warehouseId, legalEntityId: w.legalEntityId, basis: w.basis, commission: w.commission, note: w.note, items: w.items }} />
    </>
  );
}
