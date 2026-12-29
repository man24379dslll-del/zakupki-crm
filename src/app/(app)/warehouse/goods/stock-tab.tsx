import Link from "next/link";
import { addDays, fmtDate, fmtQty, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { ordersNow } from "@/lib/services/crm-orders";
import { stockView, type StockRow } from "@/lib/services/crm-sync";
import { WINDOW } from "@/lib/warehouse/need";
import { Alert, Badge, Card, cn, Empty, Stat, Table, Th } from "@/components/ui";
import { FilterBar, FSelect, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { GoodsRow } from "./goods-row";
import { GroupFilter, Mark, NoGoods, Qty } from "./parts";
import { filterStock, perDayText, STOCK_SHOW, STATE } from "./view";

const Left = ({ r }: { r: StockRow }) => (
  <span>
    {r.left !== null && `${fmtQty(r.left)} дн. `}
    {r.state && r.state !== "still" ? <Badge tone={STATE[r.state].tone}>{STATE[r.state].label}</Badge> : r.left === null && <span className="text-slate-400">—</span>}
  </span>
);

/** Вкладка «Запас»: чего не хватает и что лежит лишним */
export async function StockTab({ sp }: { sp: SP }) {
  const now = today();
  const [d, orders] = await Promise.all([stockView(), ordersNow(now, addDays(now, -1))]);
  if (!d.active && !d.rows.length) return <Card pad={false}><NoGoods /></Card>;
  const show = qp(sp, "show");
  const f = { q: qp(sp, "q"), category: qp(sp, "category"), channel: qp(sp, "channel"), line: qp(sp, "line") };
  const found = filterStock(d.rows, { ...f, show: "" });
  const rows = filterStock(d.rows, { ...f, show });
  const sum = (g: (r: StockRow) => number) => rows.reduce((a, r) => a + g(r), 0);
  const categories = [...new Map(d.rows.flatMap((r) => (r.g.category ? [[normKey(r.g.category), r.g.category] as const] : []))).values()].sort((a, b) => a.localeCompare(b, "ru"));
  const minus = d.rows.filter((r) => (r.good ?? 0) < 0 || r.defect < 0).length;
  const chips = Object.entries(STOCK_SHOW).map(([key, c]) => ({ key, label: c.label, n: found.filter(c.is).length })).filter((c) => !c.key || c.n || c.key === show);
  return (
    <>
      <div className="mb-4 space-y-3 empty:hidden">
        {minus > 0 && <Alert tone="red">Остаток меньше нуля, товаров: {minus}. Это ошибка в учёте. <Link href="/warehouse/goods?tab=moves&show=minus" className="font-medium underline">Показать</Link></Alert>}
        {d.uncounted > 0 && <Alert>Ещё не считали: {d.uncounted} из {d.active}. У этих товаров остаток посчитан от нуля и пока неверный. <Link href="/warehouse/goods/count" className="font-medium underline">Внести пересчёт</Link></Alert>}
        {d.month && d.month.days < WINDOW && <Alert tone="blue">Заказы СРМ прочитаны пока за {d.month.days} дн. из {WINDOW}: средний расход ещё неточный.</Alert>}
      </div>
      <div className={cn("mb-4 grid grid-cols-2 gap-3", orders ? "lg:grid-cols-5" : "lg:grid-cols-4")}>
        {orders && (
          <div className="col-span-2 lg:col-span-1">
            <Stat label="Заказов ушло сегодня" value={fmtQty(orders.today.shipped)} sub={`вернулось ${fmtQty(orders.today.returned)}${orders.yesterday ? `, вчера отправлено ${fmtQty(orders.yesterday.shipped)}` : ""}`} href="/warehouse/goods?tab=orders" />
          </div>
        )}
        <Stat label="Остаток, шт." value={fmtQty(sum((r) => r.good ?? 0))} sub="годный товар в таблице ниже" />
        <Stat label="Уходит в день, шт." value={d.month ? perDayText(sum((r) => r.avg.net)) : "—"} sub={d.month ? `в среднем, ${fmtDate(d.month.from).slice(0, 5)} – ${fmtDate(d.month.to).slice(0, 5)}` : "нет данных из СРМ"} />
        <Stat label="Едет к нам, шт." value={fmtQty(sum((r) => r.coming))} href="/warehouse/goods/transfers?status=way" />
        <Stat label="Брак на складе, шт." value={fmtQty(sum((r) => r.defect))} sub="в остаток не входит" />
      </div>
      <nav aria-label="Какие товары показать" className="mb-3 flex flex-wrap gap-2">
        {chips.map((c) => (
          <Link key={c.key} href={withQuery("/warehouse/goods", sp, { show: c.key })} scroll={false} aria-current={show === c.key || undefined} className={cn("rounded-full border px-3 py-1 text-sm", show === c.key ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")}>
            {c.label}: {c.n}
          </Link>
        ))}
      </nav>
      <FilterBar base="/warehouse/goods" sp={sp} keep={["show"]}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <FSelect name="category" sp={sp} options={categories.map((v) => ({ value: v, label: v }))} placeholder="Все категории" />
        <GroupFilter sp={sp} goods={d.rows.map((r) => r.g)} />
      </FilterBar>
      {d.month && !d.compare && <p className="mb-2 text-xs text-slate-500">«Хватит на» и пометки «мало» и «много» появятся, когда остатки начнут списываться по заказам СРМ.</p>}
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead>
              <tr><Th>Товар</Th><Th right>Остаток</Th>{d.month && <><Th right>Уходит в день</Th><Th right>Держать, {d.days.min}–{d.days.max} дн.</Th></>}{d.compare && <Th right>Хватит на</Th>}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <GoodsRow
                  key={r.g.id}
                  id={r.g.id}
                  name={r.g.name}
                  extra={<><Mark mark={r.g.mark} />{r.g.category && <div className="pl-4 text-xs text-slate-500">{r.g.category}</div>}{d.compare && r.left !== null && <div className="mt-0.5 pl-4 text-xs text-slate-600 sm:hidden">хватит на <Left r={r} /></div>}</>}
                  cells={[
                    <div key="g">
                      {r.good === null ? <span className="text-amber-700">не считали</span> : <span className="font-semibold"><Qty n={r.good} /></span>}
                      {r.coming > 0 && <div className="text-xs text-slate-500">едет {fmtQty(r.coming)}</div>}
                      {r.defect !== 0 && <div className="text-xs text-slate-500">брак {fmtQty(r.defect)}</div>}
                    </div>,
                    ...(d.month
                      ? [
                          <div key="n">
                            {r.avg.net > 0 ? perDayText(r.avg.net) : <span className="text-slate-400">{r.avg.shipped ? "возвращается больше" : "—"}</span>}
                            {r.trend && r.week !== null && <div className={cn("text-xs", r.trend === "up" ? "text-rose-700" : "text-slate-500")}>{r.trend === "up" ? "↑ спрос растёт" : "↓ спрос падает"}</div>}
                          </div>,
                          r.avg.net > 0 ? `${fmtQty(r.low)} – ${fmtQty(r.high)}` : <span key="l" className="text-slate-400">—</span>,
                        ]
                      : []),
                    ...(d.compare ? [<Left key="s" r={r} />] : []),
                  ]}
                />
              ))}
            </tbody>
          </Table>
        ) : <Empty>Ничего не найдено</Empty>}
      </Card>
    </>
  );
}
