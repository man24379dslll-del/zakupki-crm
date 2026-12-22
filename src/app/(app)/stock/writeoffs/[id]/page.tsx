import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDateTime, fmtMoney, fmtQty } from "@/lib/format";
import { getWriteoff } from "@/lib/services/counts";
import { longDateRu, writeoffTotals } from "@/lib/stock/acts";
import { ConfirmButton, PrintButton } from "@/components/client";
import { Alert, Badge, btnClass, cn, LinkButton, PageHeader } from "@/components/ui";
import { approveWriteoffAction, deleteWriteoffAction, restoreWriteoffAction } from "../../count-actions";

export const metadata = { title: "Акт списания" };

export default async function WriteoffPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.stockEdit);
  const w = await getWriteoff((await params).id);
  if (!w) notFound();
  const t = writeoffTotals(w.items);
  const draft = w.status === "DRAFT";
  const c = "border border-slate-400 px-2 py-1.5";
  const commission = (w.commission ?? "").split("\n").filter(Boolean);
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          help="stock-writeoffs"
          title={
            <>
              Акт списания № {w.number} {draft ? <Badge tone="amber">Черновик</Badge> : <Badge tone="green">Утверждён</Badge>}
            </>
          }
          back={{ href: "/stock/writeoffs", label: "Акты списания" }}
          subtitle={`Создан ${fmtDateTime(w.createdAt)}${w.author ? `, ${w.author}` : ""}${w.approvedAt ? ` · утвердил(а) ${w.approvedBy ?? "—"} ${fmtDateTime(w.approvedAt)}` : ""}`}
          actions={
            !w.deletedAt && (
              <>
                <a href={`/api/stock/writeoff/${w.id}`} className={btnClass("primary", "md")}>
                  ⬇ ТОРГ-16 Excel
                </a>
                <PrintButton />
                {draft && <LinkButton href={`/stock/writeoffs/${w.id}/edit`}>Исправить</LinkButton>}
                {draft && (
                  <ConfirmButton action={approveWriteoffAction} question="Утвердить акт? После этого его нельзя будет исправить" variant="primary" size="md" hidden={{ id: w.id }}>
                    Утвердить
                  </ConfirmButton>
                )}
                <ConfirmButton action={deleteWriteoffAction} question="Удалить акт? Его можно будет восстановить" size="md" hidden={{ id: w.id }}>
                  Удалить
                </ConfirmButton>
              </>
            )
          }
        />
        {w.deletedAt && (
          <div className="mb-4">
            <Alert tone="red">
              <span className="mr-3">Акт удалён.</span>
              <ConfirmButton action={restoreWriteoffAction} question="Восстановить?" variant="secondary" hidden={{ id: w.id }}>
                Восстановить
              </ConfirmButton>
            </Alert>
          </div>
        )}
        {!w.deletedAt && (
          <div className="mb-4">
            <Alert tone="blue">
              {w.countNumber ? "Создан по итогам инвентаризации. " : ""}Программа товар в СРМ не списывает: после утверждения проведите списание в СРМ.
              {!w.organization && " Организация не указана — нажмите «Исправить», чтобы выбрать её."}
            </Alert>
          </div>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white p-6 text-[13px] text-slate-900 shadow-sm print:overflow-visible print:border-0 print:p-0 print:text-[11px] print:shadow-none">
        <div className="mb-3 flex flex-wrap justify-between gap-4">
          <div>
            <div className="font-bold">
              {w.organization ?? "Организация не указана"}
              {w.inn ? `, ИНН ${w.inn}` : ""}
            </div>
            <div className="text-xs text-slate-500">организация</div>
            <div className="mt-1">{w.warehouseName}</div>
            <div className="text-xs text-slate-500">структурное подразделение</div>
            {w.basis && <div className="mt-2">Основание для списания: {w.basis}</div>}
          </div>
          <div className="text-right text-xs text-slate-500">
            Унифицированная форма № ТОРГ-16
            <br />
            Форма по ОКУД 0330216
          </div>
        </div>
        <h2 className="mb-4 text-center text-lg font-bold">
          Акт о списании товаров № {w.number} от {longDateRu(w.date)}
        </h2>
        <table className="w-full min-w-[40rem] border-collapse print:min-w-0">
          <thead>
            <tr className="bg-slate-100 text-center">
              <th className={c}>№</th>
              <th className={c}>Товар</th>
              <th className={c}>Ед. изм.</th>
              <th className={c}>Кол-во</th>
              <th className={c}>Цена, руб.</th>
              <th className={c}>Сумма, руб.</th>
              <th className={c}>Причина списания</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {w.items.map((x, i) => (
              <tr key={x.id} className="break-inside-avoid">
                <td className={cn(c, "text-center")}>{i + 1}</td>
                <td className={c}>{x.name}</td>
                <td className={cn(c, "text-center")}>шт</td>
                <td className={cn(c, "text-right")}>{fmtQty(x.qty)}</td>
                <td className={cn(c, "text-right")}>{x.cost === null ? "—" : fmtMoney(x.cost, 2).replace(" ₽", "")}</td>
                <td className={cn(c, "text-right")}>{x.cost === null ? "—" : fmtMoney(x.cost * x.qty, 2).replace(" ₽", "")}</td>
                <td className={c}>{x.reason}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className={c} colSpan={3}>
                Итого
              </td>
              <td className={cn(c, "text-right")}>{fmtQty(t.qty)}</td>
              <td className={c} />
              <td className={cn(c, "text-right")}>{fmtMoney(t.sum, 2).replace(" ₽", "")}</td>
              <td className={c} />
            </tr>
          </tbody>
        </table>
        {t.noCost > 0 && <p className="mt-2 text-xs text-slate-500 print:hidden">У {t.noCost} позиций нет цены: её нет ни в закупках, ни в СРМ. Цену можно вписать вручную — «Исправить» — или связать товар с товаром закупок в «Товары и коробки».</p>}
        <div className="mt-8 space-y-4">
          {(commission.length ? commission : ["", ""]).map((m, i) => (
            <div key={i} className="flex items-end gap-3">
              <span className="w-48 shrink-0 font-medium">{i === 0 ? "Председатель комиссии" : i === 1 ? "Члены комиссии" : ""}</span>
              <span className="w-40 border-b border-slate-900" />
              <span>{m}</span>
            </div>
          ))}
        </div>
        {w.note && (
          <div className="mt-6">
            <b>Примечание:</b>
            <div className="whitespace-pre-line">{w.note}</div>
          </div>
        )}
        {w.countNumber && (
          <p className="mt-4 text-xs text-slate-500 print:hidden">
            По итогам{" "}
            <Link href={`/stock/counts/${w.countId}`} className="underline">
              инвентаризации № {w.countNumber}
            </Link>
          </p>
        )}
      </div>
    </>
  );
}
