import Link from "next/link";
import { addDays, fmtDate, fmtQty, today } from "@/lib/format";
import { movement } from "@/lib/services/crm-sync";
import { MOVE_KINDS, MOVES, type MoveKind } from "@/lib/warehouse/goods";
import { Card, cn, Empty, Input, Stat, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { GoodsRow } from "./goods-row";
import { Mark, NoGoods, Qty } from "./parts";
import { filterRows, period, SHOW } from "./view";

const BASE = "/warehouse/goods?tab=moves";

/** Вкладка «Движение»: что было, пришло, ушло и вернулось за выбранные дни */
export async function MovesTab({ sp }: { sp: SP }) {
  const { from, to } = period(qp(sp, "from"), qp(sp, "to"));
  const { rows: all, orders } = await movement(from, to);
  if (!all.length) return <Card pad={false}><NoGoods /></Card>;
  const rows = filterRows(all, { q: qp(sp, "q"), category: qp(sp, "category"), channel: qp(sp, "channel"), show: qp(sp, "show") });
  const opts = (k: "category" | "channel") => [...new Set(all.flatMap((r) => (r.g[k] ? [r.g[k]] : [])))].sort((a, b) => a.localeCompare(b, "ru")).map((v) => ({ value: v, label: v }));
  type Row = (typeof rows)[number];
  const sum = (f: (r: Row) => number) => rows.reduce((a, r) => a + f(r), 0);
  const separate = rows.some((r) => r.crm.shipped || r.crm.returned);
  // пустые столбцы не показываем; «Отправлено» и «Возвраты» — всегда, если их нет в столбцах СРМ
  const kinds = MOVE_KINDS.filter((k) => rows.some((r) => r.moves[k]) || (!separate && (k === "shipped" || k === "returned")));
  const cols: { label: string; of: (r: Row) => number; sign?: boolean; strong?: boolean }[] = [
    { label: `Было ${fmtDate(from).slice(0, 5)}`, of: (r) => r.start.good },
    ...kinds.map((k: MoveKind) => ({ label: MOVES[k].label, of: (r: Row) => r.moves[k] })),
    ...(rows.some((r) => r.adjust) ? [{ label: "Пересчёт", of: (r: Row) => r.adjust, sign: true }] : []),
    { label: "Остаток", of: (r) => r.end.good, strong: true },
    ...(rows.some((r) => r.end.defect) ? [{ label: "Брак на складе", of: (r: Row) => r.end.defect }] : []),
    ...(separate ? [{ label: "Отправлено по СРМ", of: (r: Row) => r.crm.shipped }, { label: "Вернулось по СРМ", of: (r: Row) => r.crm.returned }] : []),
  ];
  const now = today();
  const quick = [["Сегодня", now, now], ["Вчера", addDays(now, -1), addDays(now, -1)], ["7 дней", addDays(now, -6), now], ["30 дней", addDays(now, -29), now]] as const;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Отправлено клиентам, шт." value={fmtQty(orders ? orders.shipped : sum((r) => r.moves.shipped))} sub={orders ? `заказов СРМ: ${fmtQty(orders.sentOrders)}` : "внесено вручную"} />
        <Stat label="Вернулось, шт." value={fmtQty(orders ? orders.returned : sum((r) => r.moves.returned))} sub={orders ? `заказов СРМ: ${fmtQty(orders.returnedOrders)}` : "внесено вручную"} />
        <Stat label="Пришло, шт." value={fmtQty(sum((r) => r.moves.income))} sub="с РЦ и других складов" />
        <Stat label="Остаток, шт." value={fmtQty(sum((r) => r.end.good))} sub={`на конец дня ${fmtDate(to)}`} />
      </div>
      <nav aria-label="За какие дни" className="mb-3 flex flex-wrap gap-2">
        {quick.map(([label, a, b]) => {
          const on = a === from && b === to;
          return <Link key={label} href={withQuery("/warehouse/goods", sp, { from: a, to: b })} scroll={false} aria-current={on || undefined} className={cn("rounded-full border px-3 py-1 text-sm", on ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")}>{label}</Link>;
        })}
      </nav>
      <FilterBar base={BASE} sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <FSelect name="category" sp={sp} options={opts("category")} placeholder="Все категории" />
        <FSelect name="channel" sp={sp} options={opts("channel")} placeholder="Все каналы" />
        <FSelect name="show" sp={sp} options={Object.entries(SHOW).filter(([k]) => k).map(([value, label]) => ({ value, label }))} placeholder={SHOW[""]} />
        <label className="flex items-center gap-1 text-sm text-slate-600">с <Input type="date" name="from" defaultValue={from} max={now} className="!w-40 !py-1" /></label>
        <label className="flex items-center gap-1 text-sm text-slate-600">по <Input type="date" name="to" defaultValue={to} max={now} className="!w-40 !py-1" /></label>
      </FilterBar>
      {separate && <p className="mb-2 text-xs text-slate-500">Столбцы «по СРМ» взяты из заказов. В эти дни они остаток не меняют: списание по заказам не включено.</p>}
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Товар</Th>{cols.map((c) => <Th key={c.label} right>{c.label}</Th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <GoodsRow
                  key={r.g.id}
                  id={r.g.id}
                  name={r.g.name}
                  extra={<><Mark mark={r.g.mark} />{r.coming > 0 && <span className="text-xs text-slate-500"> едет к нам {fmtQty(r.coming)}</span>}</>}
                  cells={cols.map((c) => {
                    const n = c.of(r);
                    return c.strong ? <span key={c.label} className="font-semibold"><Qty n={n} /></span> : n ? <span key={c.label} className={n < 0 && !c.sign ? "text-rose-700" : undefined}>{c.sign && n > 0 ? "+" : ""}{fmtQty(n)}</span> : "—";
                  })}
                />
              ))}
              <tr className="bg-slate-50 font-semibold"><Td>Итого: {rows.length}</Td>{cols.map((c) => <Td key={c.label} right>{fmtQty(sum(c.of))}</Td>)}</tr>
            </tbody>
          </Table>
        ) : <Empty>За эти дни ничего не найдено. Чтобы увидеть весь список, выберите «Все товары»</Empty>}
      </Card>
    </>
  );
}
