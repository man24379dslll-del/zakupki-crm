import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate } from "@/lib/format";
import { balancesAt, countResult, listGoods } from "@/lib/services/goods";
import { Alert, Card, PageHeader, Table, Td, Th } from "@/components/ui";
import type { SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { DayNav, dayParam, DaySheet, Qty } from "../parts";

export const metadata = { title: "Пересчёт товара" };

export default async function CountPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const date = dayParam(await searchParams);
  const [goods, bal, result] = await Promise.all([listGoods(), balancesAt(date), countResult(date)]);
  const left = goods.filter((g) => g.isActive && !bal.get(g.id)?.countedOn).length;
  const diff = result.filter((r) => r.diff);
  return (
    <>
      <PageHeader help="wh-count" title={<>Пересчёт<TestBadge /></>} subtitle="Сколько товара на складе на самом деле, на конец дня" actions={<DayNav base="/warehouse/goods/count" date={date} />} />
      <div className="mb-4">
        <Alert tone="blue">
          Считали утром, до отгрузок, — выберите вчерашний день. Нет товара — впишите 0, не считали — оставьте пусто.
          {left > 0 && ` Ещё не считали ни разу: ${left} из ${goods.filter((g) => g.isActive).length}.`}
        </Alert>
      </div>
      <DaySheet kind="count" date={date} />
      {result.length > 0 && (
        <Card pad={false} className="mt-4" title={`Сверка за ${fmtDate(date)}: сошлось ${result.length - diff.length}, не сошлось ${diff.length}`}>
          {diff.length > 0 && (
            <Table>
              <thead><tr><Th>Товар</Th><Th right>По учёту</Th><Th right>Насчитали</Th><Th right>Разница</Th></tr></thead>
              <tbody>
                {diff.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <Td><Link href={`/warehouse/goods/p/${r.id}`} className="text-brand-700 hover:underline">{r.name}</Link></Td>
                    <Td right><Qty n={r.book} /></Td>
                    <Td right><Qty n={r.fact} /></Td>
                    <Td right className={r.diff < 0 ? "font-medium text-rose-700" : "font-medium text-emerald-700"}>{r.diff > 0 ? "+" : ""}{r.diff.toLocaleString("ru-RU")}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      )}
    </>
  );
}
