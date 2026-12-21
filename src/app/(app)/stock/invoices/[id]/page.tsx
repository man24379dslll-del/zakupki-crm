import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDateTime, fmtQty } from "@/lib/format";
import { getInvoice, totals } from "@/lib/services/invoices";
import { boxCount, DELIVERY_LABEL, longDate } from "@/lib/stock/invoice";
import { ConfirmButton, PrintButton } from "@/components/client";
import { Alert, btnClass, cn, LinkButton, PageHeader } from "@/components/ui";
import { deleteInvoiceAction, restoreInvoiceAction } from "../../invoice-actions";

export const metadata = { title: "Расходная накладная" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.stockEdit);
  const i = await getInvoice((await params).id);
  if (!i) notFound();
  const t = totals(i.items);
  const notes = i.items.some((x) => x.note);
  const num = (v: number | null) => (v === null ? "—" : v.toLocaleString("ru-RU", { maximumFractionDigits: 2 }));
  const c = "border border-slate-400 px-2 py-1.5";
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title={`Накладная № ${i.number}`}
          back={{ href: "/stock/invoices", label: "Накладные" }}
          subtitle={`Создана ${fmtDateTime(i.createdAt)}${i.author ? `, ${i.author}` : ""}`}
          actions={
            !i.deletedAt && (
              <>
                <a href={`/api/stock/invoice/${i.id}`} className={btnClass("primary", "md")}>
                  ⬇ Excel
                </a>
                <PrintButton />
                <LinkButton href={`/stock/invoices/${i.id}/edit`}>Исправить</LinkButton>
                <ConfirmButton action={deleteInvoiceAction} question="Удалить накладную? Её можно будет восстановить" size="md" hidden={{ id: i.id }}>
                  Удалить
                </ConfirmButton>
              </>
            )
          }
        />
        {i.deletedAt && (
          <div className="mb-4">
            <Alert tone="red">
              <span className="mr-3">Накладная удалена.</span>
              <ConfirmButton action={restoreInvoiceAction} question="Восстановить?" variant="secondary" hidden={{ id: i.id }}>
                Восстановить
              </ConfirmButton>
            </Alert>
          </div>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-6 text-[13px] text-slate-900 shadow-sm print:overflow-visible print:border-0 print:p-0 print:text-[11px] print:shadow-none">
        <h2 className="mb-4 text-center text-lg font-bold">
          Расходная накладная № {i.number} от {longDate(i.date)}
        </h2>
        <dl className="mb-4 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
          <dt className="font-bold italic underline">Отправитель:</dt>
          <dd className="italic">{i.senderText}</dd>
          <dt className="font-bold italic underline">Получатель:</dt>
          <dd className="italic">{i.recipientText}</dd>
          {i.delivery && (
            <>
              <dt className="font-bold italic underline">Вид отправки:</dt>
              <dd className="font-bold">{DELIVERY_LABEL[i.delivery]}</dd>
            </>
          )}
        </dl>
        <table className="w-full min-w-[36rem] border-collapse print:min-w-0">
          <thead>
            <tr className="bg-slate-100 text-center">
              <th className={c}>Наименование товарно-материальных ценностей</th>
              <th className={c}>Ед. изм. (кр. уп.)</th>
              <th className={c}>Кол-во (кор.)</th>
              <th className={c}>Кол-во (шт.)</th>
              <th className={c}>Срок годности (мес.)</th>
              {notes && <th className={c}>Примечание</th>}
            </tr>
          </thead>
          <tbody className="text-center tabular-nums">
            {i.items.map((x) => (
              <tr key={x.id} className="break-inside-avoid">
                <td className={cn(c, "text-left font-bold")}>{x.name}</td>
                <td className={c}>{x.boxQty ?? "—"}</td>
                <td className={cn(c, "font-bold")}>{num(boxCount(x.qty, x.boxQty))}</td>
                <td className={c}>{fmtQty(x.qty)}</td>
                <td className={c}>{x.shelfLife ?? ""}</td>
                {notes && <td className={cn(c, "text-left")}>{x.note}</td>}
              </tr>
            ))}
            <tr className="font-bold">
              <td className={cn(c, "text-left")}>ИТОГО</td>
              <td className={c} />
              <td className={c}>{num(t.boxes)}</td>
              <td className={c}>{fmtQty(t.qty)}</td>
              <td className={c} />
              {notes && <td className={c} />}
            </tr>
          </tbody>
        </table>
        <div className="mt-10 grid grid-cols-2 gap-8 font-bold">
          <div className="flex items-end gap-2">
            Отпустил <span className="flex-1 border-b border-slate-900" />
          </div>
          <div className="flex items-end gap-2">
            Получил <span className="flex-1 border-b border-slate-900" />
          </div>
        </div>
        {i.note && (
          <div className="mt-6">
            <b>Примечание:</b>
            <div className="whitespace-pre-line">{i.note}</div>
          </div>
        )}
      </div>
    </>
  );
}
