import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtDateTime, fmtQty, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { crmReport, crmStatus } from "@/lib/services/crm-sync";
import { weekday } from "@/lib/warehouse/month";
import { Badge, Card, Empty, Input, PageHeader, Stat, Table, Th } from "@/components/ui";
import { ExpandableRow } from "@/components/client";
import { FilterBar, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { CrmProblems } from "../parts";
import { period } from "../view";

export const metadata = { title: "Отправки по заказам СРМ" };

export default async function CrmPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const st = await crmStatus();
  const p = period(qp(sp, "from"), qp(sp, "to"));
  const to = p.to;
  // раньше первого дня данные приблизительные, они только для среднего расхода
  const from = st.first && p.from < st.first ? st.first : p.from;
  const { rows: all, orders } = await crmReport(from, to);
  const words = normKey(qp(sp, "q")).split(" ").filter(Boolean);
  const rows = all.filter((r) => words.every((w) => normKey(r.name).includes(w)));
  const sum = (k: "shipped" | "returned") => rows.reduce((a, r) => a + r[k], 0);
  return (
    <>
      <PageHeader help="wh-crm" back={{ href: "/warehouse/goods/setup", label: "Настройка" }} title={<>Отправки по заказам СРМ<TestBadge /></>} subtitle={`Для сверки: здесь и товар, который ещё не связан со складом.${st.at ? ` Обновлено ${fmtDateTime(st.at)}` : ""}`} />
      <CrmProblems running />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Заказов отправлено" value={fmtQty(orders.sent)} sub={from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`} />
        <Stat label="Отправлено, шт." value={fmtQty(sum("shipped"))} sub="в таблице ниже" />
        <Stat label="Заказов вернулось" value={fmtQty(orders.returned)} />
        <Stat label="Вернулось, шт." value={fmtQty(sum("returned"))} sub="в таблице ниже" />
      </div>
      <FilterBar base="/warehouse/goods/crm" sp={sp}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <label className="flex items-center gap-1 text-sm text-slate-600">с <Input type="date" name="from" defaultValue={from} min={st.first ?? undefined} max={to} className="!w-40 !py-1" /></label>
        <label className="flex items-center gap-1 text-sm text-slate-600">по <Input type="date" name="to" defaultValue={to} max={today()} className="!w-40 !py-1" /></label>
      </FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Товар</Th><Th right>Отправлено</Th><Th right>Возвраты</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <ExpandableRow
                  key={r.id}
                  cols={3}
                  cells={[
                    <span key="n" className="font-medium">{r.name} {r.state === "none" && <Link href="/warehouse/goods/setup#link"><Badge tone="amber">не связан</Badge></Link>}{r.state === "skip" && <Badge>не ведётся</Badge>}</span>,
                    r.shipped ? fmtQty(r.shipped) : "—",
                    r.returned ? fmtQty(r.returned) : "—",
                  ]}
                  detail={
                    <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
                      {r.days.map((d) => (
                        <li key={d.date} className="whitespace-nowrap">{fmtDate(d.date).slice(0, 5)}, {weekday(d.date)}: {[d.shipped && `отправлено ${fmtQty(d.shipped)}`, d.returned && `вернулось ${fmtQty(d.returned)}`].filter(Boolean).join(", ")}</li>
                      ))}
                    </ul>
                  }
                />
              ))}
            </tbody>
          </Table>
        ) : <Empty>{all.length ? "Ничего не найдено" : st.first ? `За эти дни отправок и возвратов нет. Данные есть с ${fmtDate(st.first)}` : "Здесь появятся отправки и возвраты по заказам СРМ"}</Empty>}
      </Card>
    </>
  );
}
