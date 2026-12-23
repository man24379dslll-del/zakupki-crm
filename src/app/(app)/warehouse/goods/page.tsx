import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty } from "@/lib/format";
import { turnover } from "@/lib/services/goods";
import { MOVE_KINDS, MOVES } from "@/lib/warehouse/goods";
import { Alert, btnClass, Card, Empty, Input, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { TestBadge } from "../parts";
import { Mark, NoGoods, Qty } from "./parts";
import { filterRows, period, SHOW } from "./view";

export const metadata = { title: "Остатки товара" };

export default async function GoodsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const { from, to } = period(qp(sp, "from"), qp(sp, "to"));
  const all = await turnover(from, to);
  const rows = filterRows(all, { q: qp(sp, "q"), category: qp(sp, "category"), channel: qp(sp, "channel"), show: qp(sp, "show") });
  const active = all.filter((r) => r.g.isActive);
  const uncounted = active.filter((r) => !r.end.countedOn).length;
  const minus = all.filter((r) => r.end.good < 0 || r.end.defect < 0).length;
  const opts = (k: "category" | "channel") => [...new Set(all.flatMap((r) => (r.g[k] ? [r.g[k]] : [])))].sort((a, b) => a.localeCompare(b, "ru")).map((v) => ({ value: v, label: v }));
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  const adjusted = rows.some((r) => r.adjust);
  const coming = rows.some((r) => r.coming);
  const header = (
    <PageHeader
      help="wh-goods"
      title={<>Остатки товара<TestBadge /></>}
      subtitle={`Склад Балашиха, на конец дня ${fmtDate(to)}`}
      actions={<><a href={withQuery("/api/warehouse/goods", sp, { from, to })} className={btnClass()}>Excel</a><Link href="/warehouse/goods/moves" className={btnClass("primary")}>Внести движение</Link></>}
    />
  );
  if (!all.length) return <>{header}<Card pad={false}><NoGoods /></Card></>;
  return (
    <>
      {header}
      {uncounted > 0 && (
        <div className="mb-4">
          <Alert>
            Ещё не считали: {uncounted} из {active.length}. У этих товаров остаток посчитан от нуля и пока неверный. <Link href="/warehouse/goods/count" className="font-medium underline">Внести пересчёт</Link>
          </Alert>
        </div>
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Годный товар, шт." value={fmtQty(sum((r) => r.end.good))} sub="в таблице ниже" />
        <Stat label="Брак на складе, шт." value={fmtQty(sum((r) => r.end.defect))} sub="в годный не входит" />
        <Stat label="Товаров с остатком" value={rows.filter((r) => r.end.good > 0).length} sub={`в списке: ${active.length}`} />
        <Stat label="Меньше нуля" value={minus} tone={minus ? "red" : undefined} sub="ошибка в учёте" href={minus ? "/warehouse/goods?show=minus" : undefined} />
      </div>
      <FilterBar base="/warehouse/goods" sp={sp}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <FSelect name="category" sp={sp} options={opts("category")} placeholder="Все категории" />
        <FSelect name="channel" sp={sp} options={opts("channel")} placeholder="Все каналы" />
        <FSelect name="show" sp={sp} options={Object.entries(SHOW).filter(([k]) => k).map(([value, label]) => ({ value, label }))} placeholder={SHOW[""]} />
        <label className="flex items-center gap-1 text-sm text-slate-600">с <Input type="date" name="from" defaultValue={from} max={to} className="!w-40 !py-1" /></label>
        <label className="flex items-center gap-1 text-sm text-slate-600">по <Input type="date" name="to" defaultValue={to} className="!w-40 !py-1" /></label>
      </FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Товар</Th><Th right>Остаток</Th><Th right>Брак</Th>{coming && <Th right>Едет к нам</Th>}<Th right>Было {fmtDate(from).slice(0, 5)}</Th>
                {MOVE_KINDS.map((k) => <Th key={k} right>{MOVES[k].label}</Th>)}
                {adjusted && <Th right>Пересчёт</Th>}
                <Th right>Считали</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.g.id} className="hover:bg-slate-50">
                  <Td className="min-w-56 max-w-sm">
                    <Link href={`/warehouse/goods/p/${r.g.id}`} className="font-medium text-brand-700 hover:underline">{r.g.name}</Link> <Mark mark={r.g.mark} />
                    {r.g.category && <div className="text-xs text-slate-500">{r.g.category}</div>}
                  </Td>
                  <Td right className="font-semibold"><Qty n={r.end.good} /></Td>
                  <Td right><Qty n={r.end.defect} /></Td>
                  {coming && <Td right>{r.coming ? fmtQty(r.coming) : "—"}</Td>}
                  <Td right><Qty n={r.start.good} /></Td>
                  {MOVE_KINDS.map((k) => <Td key={k} right>{r.moves[k] ? fmtQty(r.moves[k]) : "—"}</Td>)}
                  {adjusted && <Td right>{r.adjust ? `${r.adjust > 0 ? "+" : ""}${fmtQty(r.adjust)}` : "—"}</Td>}
                  <Td right>{r.end.countedOn ? fmtDate(r.end.countedOn) : <span className="text-amber-700">нет</span>}</Td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold">
                <Td>Итого: {rows.length}</Td>
                <Td right>{fmtQty(sum((r) => r.end.good))}</Td>
                <Td right>{fmtQty(sum((r) => r.end.defect))}</Td>
                {coming && <Td right>{fmtQty(sum((r) => r.coming))}</Td>}
                <Td right>{fmtQty(sum((r) => r.start.good))}</Td>
                {MOVE_KINDS.map((k) => <Td key={k} right>{fmtQty(sum((r) => r.moves[k]))}</Td>)}
                {adjusted && <Td right>{fmtQty(sum((r) => r.adjust))}</Td>}
                <Td />
              </tr>
            </tbody>
          </Table>
        ) : <Empty>Ничего не найдено. Чтобы увидеть весь список, выберите «Все товары»</Empty>}
      </Card>
    </>
  );
}
