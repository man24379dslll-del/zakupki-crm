import Link from "next/link";
import { fmtDate, fmtDateTime, fmtQty, today } from "@/lib/format";
import { orderDays, orderList } from "@/lib/services/crm-orders";
import { crmStatus } from "@/lib/services/crm-sync";
import { orderNumber } from "@/lib/warehouse/crm";
import { weekday } from "@/lib/warehouse/month";
import { Badge, Card, Empty, Input, Stat, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { QuickDays } from "./parts";
import { orderPeriod } from "./view";

const BASE = "/warehouse/goods?tab=orders";

/** Вкладка «Заказы»: какие заказы ушли и вернулись. Открывается за сегодня */
export async function OrdersTab({ sp }: { sp: SP }) {
  const st = await crmStatus();
  if (!st.first) return <Card pad={false}><Empty>Заказы из СРМ ещё не прочитаны</Empty></Card>;
  const { from, to } = orderPeriod(qp(sp, "from"), qp(sp, "to"));
  const q = qp(sp, "q");
  const { page, limit, offset } = pageParams(sp, 50);
  const [days, list] = await Promise.all([orderDays(from, to), orderList({ from, to, q, kind: qp(sp, "kind") }, { limit, offset })]);
  const sum = (k: "shipped" | "returned" | "shippedQty" | "returnedQty") => days.reduce((a, d) => a + d[k], 0);
  const number = orderNumber(q);
  const text = from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Заказов отправлено" value={fmtQty(sum("shipped"))} sub={text} />
        <Stat label="Отправлено, шт." value={fmtQty(sum("shippedQty"))} sub="вместе с газетами и купонами" />
        <Stat label="Заказов вернулось" value={fmtQty(sum("returned"))} sub={text} />
        <Stat label="Вернулось, шт." value={fmtQty(sum("returnedQty"))} sub={st.at ? `обновлено ${fmtDateTime(st.at)}` : undefined} />
      </div>
      <QuickDays sp={sp} from={from} to={to} />
      <FilterBar base={BASE} sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Номер заказа или товар…" />
        <FSelect name="kind" sp={sp} options={[{ value: "shipped", label: "Только отправленные" }, { value: "returned", label: "Только вернувшиеся" }]} placeholder="Отправленные и вернувшиеся" />
        <label className="flex items-center gap-1 text-sm text-slate-600">с <Input type="date" name="from" defaultValue={from} max={today()} className="!w-40 !py-1" /></label>
        <label className="flex items-center gap-1 text-sm text-slate-600">по <Input type="date" name="to" defaultValue={to} max={today()} className="!w-40 !py-1" /></label>
      </FilterBar>
      {from < st.first && !number && <p className="mb-2 text-xs text-slate-500">Заказы видны с {fmtDate(st.first)}: раньше программа их не читала.</p>}
      {from !== to && days.length > 0 && !q && (
        <Card pad={false} className="mb-4">
          <Table>
            <thead><tr><Th>День</Th><Th right>Заказов отправлено</Th><Th right>Штук</Th><Th right>Заказов вернулось</Th><Th right>Штук</Th></tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <Td className="whitespace-nowrap"><Link href={withQuery("/warehouse/goods", sp, { from: d.date, to: d.date, page: null })} className="font-medium text-brand-700 hover:underline">{fmtDate(d.date)}, {weekday(d.date)}</Link></Td>
                  {[d.shipped, d.shippedQty, d.returned, d.returnedQty].map((n, i) => <Td key={i} right className={i % 2 ? undefined : "font-semibold"}>{n ? fmtQty(n) : "—"}</Td>)}
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      {number && <p className="mb-2 text-xs text-slate-500">Заказ с этим номером ищется за все дни.</p>}
      <Card pad={false}>
        {list.rows.length ? (
          <>
            <Table>
              <thead><tr><Th>Заказ</Th><Th className="w-full">Товар, штук</Th></tr></thead>
              <tbody>
                {list.rows.map((r) => (
                  <tr key={`${r.id}-${r.kind}`}>
                    <Td className="whitespace-nowrap"><div className="font-medium text-slate-900">№ {r.id}</div><div className="mb-0.5 text-xs text-slate-500">{fmtDate(r.date)}</div><Badge tone={r.kind === "shipped" ? "blue" : "amber"}>{r.kind === "shipped" ? "отправлен" : r.cancelled ? "отменён" : "вернулся"}</Badge></Td>
                    <Td className="min-w-48">
                      {r.lines.length ? r.lines.map((l, i) => (
                        <span key={i}>{i > 0 && ", "}{l.name} × {fmtQty(l.qty)}{l.state === "none" && <> <Link href="/warehouse/goods/setup#link"><Badge tone="amber">не связан</Badge></Link></>}</span>
                      )) : <span className="text-slate-400">товар не указан</span>}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination base="/warehouse/goods" sp={sp} total={list.total} page={page} size={limit} />
          </>
        ) : <Empty>{q || qp(sp, "kind") ? "Ничего не найдено" : from === to ? `За ${fmtDate(from)} отправок и возвратов нет` : "За эти дни отправок и возвратов нет"}</Empty>}
      </Card>
    </>
  );
}
