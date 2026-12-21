import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { getInvoice } from "@/lib/services/invoices";
import { PageHeader } from "@/components/ui";
import { InvoiceForm } from "../../form";

export const metadata = { title: "Исправить накладную" };

export default async function EditInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.stockEdit);
  const i = await getInvoice((await params).id);
  if (!i || i.deletedAt) notFound();
  return (
    <>
      <PageHeader title={`Исправить накладную № ${i.number}`} back={{ href: `/stock/invoices/${i.id}`, label: `Накладная № ${i.number}` }} />
      <InvoiceForm v={{ id: i.id, date: i.date, senderId: i.senderId, recipientId: i.recipientId, delivery: i.delivery, note: i.note, items: i.items.map((x) => ({ name: x.name, box: x.boxQty, qty: x.qty, shelf: x.shelfLife, note: x.note })) }} />
    </>
  );
}
