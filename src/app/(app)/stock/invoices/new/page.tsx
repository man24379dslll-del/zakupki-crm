import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { today } from "@/lib/format";
import { draftFromRequest } from "@/lib/services/invoices";
import { loadStock } from "@/lib/services/stock";
import { Alert, PageHeader } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { InvoiceForm } from "../form";

export const metadata = { title: "Новая накладная" };

export default async function NewInvoicePage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.stockEdit);
  const sp = await searchParams;
  const from = qp(sp, "from") === "hub" ? "hub" : "rc";
  const to = qp(sp, "to");
  const d = to ? await loadStock() : null;
  const draft = d ? await draftFromRequest(d, from, to) : null;
  const missing = draft ? [!draft.senderId && "отправитель", !draft.recipientId && `получатель для склада «${draft.warehouse}»`].filter(Boolean).join(" и ") : "";
  return (
    <>
      <PageHeader
        help="stock-invoice"
        title="Новая накладная"
        back={to ? { href: `/stock/requests?tab=${from === "hub" ? "hub" : "ship"}`, label: "Заявки" } : { href: "/stock/invoices", label: "Накладные" }}
        subtitle={draft ? `Товары и количество — из заявки для склада «${draft.warehouse}», их можно изменить` : "Номер присвоится автоматически"}
      />
      {to && !draft && (
        <div className="mb-4">
          <Alert>Для этого склада заявки сейчас нет: товара хватает по норме. Накладную можно заполнить вручную.</Alert>
        </div>
      )}
      {missing && (
        <div className="mb-4">
          <Alert>Не определён {missing}: выберите ниже. Чтобы в следующий раз подставлялось само, укажите склад в «Кому и от кого».</Alert>
        </div>
      )}
      <InvoiceForm v={{ snapshotId: draft && d ? d.snapshot.id : undefined, date: today(), senderId: draft?.senderId ?? "", recipientId: draft?.recipientId ?? "", items: draft?.items ?? [] }} />
    </>
  );
}
