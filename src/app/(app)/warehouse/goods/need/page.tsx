import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { crmStatus, goodsNeed, type NeedRow } from "@/lib/services/crm-sync";
import { MAX_STOCK_DAYS, WINDOW } from "@/lib/warehouse/need";
import { Alert, Badge, Card, Empty, Input, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { FilterBar, FSelect, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { saveStockDaysAction } from "../crm/actions";
import { Mark } from "../parts";

export const metadata = { title: "Расход и запас" };

/** Меньше десяти в день — с десятыми: 0,4 и 0 это разный товар */
const day = (n: number) => (Math.abs(n) >= 9.95 ? fmtQty(Math.round(n)) : fmtQty(Math.round(n * 10) / 10));
const LEVEL = { low: { label: "мало", tone: "red" }, ok: { label: "в норме", tone: "green" }, high: { label: "много", tone: "amber" } } as const;
const SHOW: Record<string, (r: NeedRow) => boolean> = {
  low: (r) => r.level === "low",
  high: (r) => r.level === "high",
  up: (r) => r.trend === "up",
  down: (r) => r.trend === "down",
};

export default async function NeedPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const [st, d] = await Promise.all([crmStatus(), goodsNeed()]);
  const words = normKey(qp(sp, "q")).split(" ").filter(Boolean);
  const show = SHOW[qp(sp, "show")];
  const category = qp(sp, "category");
  const rows = d.rows.filter((r) => words.every((w) => normKey(r.g.name).includes(w)) && (!category || r.g.category === category) && (!show || show(r)));
  const sum = (f: (r: NeedRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  const categories = [...new Set(d.rows.flatMap((r) => (r.g.category ? [r.g.category] : [])))].sort((a, b) => a.localeCompare(b, "ru"));
  const options = [...(d.compare ? [{ value: "low", label: "Мало на складе" }, { value: "high", label: "Много на складе" }] : []), { value: "up", label: "Отправляют больше обычного" }, { value: "down", label: "Отправляют меньше обычного" }];
  return (
    <>
      <PageHeader
        help="wh-need"
        title={<>Расход и запас<TestBadge /></>}
        subtitle={d.month ? `Средний расход за ${d.month.days} дн.: ${fmtDate(d.month.from)} – ${fmtDate(d.month.to)}, по заказам СРМ` : "Сколько товара уходит в день и сколько держать на складе"}
      />
      <div className="mb-4 space-y-3 empty:hidden">
        {st.running && d.month && d.month.days < WINDOW && <Alert tone="blue">Дочитываются заказы за прошлые недели. Откройте страницу заново через несколько минут, числа станут точнее.</Alert>}
        {!st.running && d.month && d.month.days < WINDOW && <Alert>Данных пока за {d.month.days} дн. вместо {WINDOW}: среднее ещё неточное.</Alert>}
        {d.unknown > 0 && <Alert>Не связано с товаром склада: {d.unknown}. Этих товаров в таблице нет, а если связана только часть наборов, расход занижен. <Link href="/warehouse/goods/crm/links" className="font-medium underline">Связать</Link></Alert>}
        {d.month && !d.compare && <Alert tone="blue">Сравнения с остатком пока нет: остатки ещё не списываются по заказам СРМ. Расход и пределы от этого не зависят.</Alert>}
      </div>
      <Card title="Сколько дней держать запас" className="mb-4">
        <ActionForm key={`${d.days.min}-${d.days.max}`} action={saveStockDaysAction}>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <label className="flex items-center gap-2">от <Input type="number" name="min" min={1} max={MAX_STOCK_DAYS} required defaultValue={d.days.min} className="!w-20" /></label>
            <label className="flex items-center gap-2">до <Input type="number" name="max" min={1} max={MAX_STOCK_DAYS} required defaultValue={d.days.max} className="!w-20" /></label>
            <span>дней</span>
            <SubmitButton variant="secondary">Сохранить</SubmitButton>
          </div>
        </ActionForm>
      </Card>
      {d.month && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Отправляем в день, шт." value={day(sum((r) => r.avg.shipped))} sub="в таблице ниже" />
          <Stat label="Возвращается в день, шт." value={day(sum((r) => r.avg.returned))} />
          <Stat label="Расход в день, шт." value={day(sum((r) => r.avg.net))} sub="отправки минус возвраты" />
          {d.compare ? <Stat label="Мало на складе" value={d.rows.filter((r) => r.level === "low").length} tone={d.rows.some((r) => r.level === "low") ? "red" : undefined} sub="товаров" href="/warehouse/goods/need?show=low" /> : <Stat label="Товаров с расходом" value={rows.filter((r) => r.avg.net > 0).length} />}
        </div>
      )}
      <FilterBar base="/warehouse/goods/need" sp={sp}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <FSelect name="category" sp={sp} options={categories.map((v) => ({ value: v, label: v }))} placeholder="Все категории" />
        <FSelect name="show" sp={sp} options={options} placeholder="Все товары" />
      </FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Товар</Th><Th right>Отправляем в день</Th><Th right>Возврат в день</Th><Th right>Расход в день</Th><Th right>Держать от</Th><Th right>до</Th>
                {d.compare && <><Th right>Остаток</Th><Th right>Хватит, дней</Th></>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.g.id} className="hover:bg-slate-50">
                  <Td className="min-w-56 max-w-sm">
                    <Link href={`/warehouse/goods/p/${r.g.id}`} className="font-medium text-brand-700 hover:underline">{r.g.name}</Link> <Mark mark={r.g.mark} />
                  </Td>
                  <Td right>
                    {day(r.avg.shipped)}
                    {r.trend && r.week !== null && <div className={`whitespace-nowrap text-xs ${r.trend === "up" ? "text-red-600" : "text-slate-500"}`}>{r.trend === "up" ? "↑" : "↓"} за неделю {day(r.week)}</div>}
                  </Td>
                  <Td right>{r.avg.returned ? day(r.avg.returned) : "—"}</Td>
                  <Td right className="font-semibold">{r.avg.net > 0 ? day(r.avg.net) : <span className="font-normal text-slate-500">возвращается больше</span>}</Td>
                  <Td right className="font-semibold">{fmtQty(r.low)}</Td>
                  <Td right className="font-semibold">{fmtQty(r.high)}</Td>
                  {d.compare && (
                    <>
                      <Td right className="whitespace-nowrap">{r.good === null ? <span className="text-slate-400">не считали</span> : <>{fmtQty(r.good)} {r.level && <Badge tone={LEVEL[r.level].tone}>{LEVEL[r.level].label}</Badge>}</>}</Td>
                      <Td right>{r.left ?? "—"}</Td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{d.rows.length ? "Ничего не найдено" : d.month ? "Отправок по связанным товарам ещё не было" : "Расход появится, когда программа прочитает заказы из СРМ"}</Empty>}
      </Card>
    </>
  );
}
