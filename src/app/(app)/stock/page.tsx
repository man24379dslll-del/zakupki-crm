import Link from "next/link";
import { redirect } from "next/navigation";
import { requirePagePerm, requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtQty, today } from "@/lib/format";
import { loadMovement, loadStock, loadStockAt, refreshStatus, type Movement, type StockData } from "@/lib/services/stock";
import { StockApiError } from "@/lib/stock/api";
import { MOVE_METRICS, moveMatrix, stockMatrix, warehouseGroups, type MoveMetric } from "@/lib/stock/matrix";
import { parseView, viewTitle, withView, type StockView } from "@/lib/stock/view";
import { have, pickNorm, weeksLeft } from "@/lib/stock/calc";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Empty, PageHeader, Stat, Table, Tabs, Td, Th } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { refreshStockAction } from "./actions";
import { NewBadge, NewGoodsNote, reportInfo, TestBadge, Weeks } from "./parts";
import { addMove, DateBar, emptyMove, excelHref, MatrixView, MoveHint, MoveTable, type MoveValues } from "./views";

export const metadata = { title: "Остатки" };

/** Откуда данные: подключение к СРМ, ошибка последнего обновления */
function Source({ hasData }: { hasData: boolean }) {
  const st = refreshStatus();
  if (!st.configured)
    return (
      <div className="mb-4">
        <Alert>
          Подключение к СРМ не настроено: на сервере не задан ключ доступа. {hasData ? "Показаны последние полученные данные." : "Пока данных нет."} Ключ выдаёт администратор СРМ, вписывается в настройки сервера
          (переменная STOCK_MCP_TOKEN).
        </Alert>
      </div>
    );
  if (st.error)
    return (
      <div className="mb-4">
        <Alert tone="red">
          Не удалось обновить остатки из СРМ: {st.error}. {hasData ? "Показаны последние полученные данные." : ""} Программа попробует снова через несколько минут.
        </Alert>
      </div>
    );
  return null;
}

export default async function StockPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireUser();
  if (!can(me, PERMS.stockView) && can(me, PERMS.stockEdit)) redirect("/stock/counts");
  await requirePagePerm(PERMS.stockView);
  const sp = await searchParams;
  const { view, error } = parseView({ date: qp(sp, "date"), from: qp(sp, "from"), to: qp(sp, "to") }, today());
  const t = qp(sp, "tab");
  const tab = t === "products" || t === "table" ? t : "warehouses";
  const q = qp(sp, "q");
  let problem: string | null = null;
  let d: StockData | null = null;
  let mv: Movement | null = null;
  try {
    if (view.mode === "now") d = await loadStock();
    else if (view.mode === "date") d = await loadStockAt(view.date);
    else mv = await loadMovement(view.from, view.to);
  } catch (e) {
    if (!(e instanceof StockApiError)) throw e;
    problem = e.message;
  }
  const title = (
    <>
      Остатки
      <TestBadge />
    </>
  );
  const subtitle = d ? reportInfo(d) : mv ? `Движение товара ${viewTitle(view)}, по данным СРМ` : "Остатки, товар в пути и продажи берутся из СРМ сами";
  return (
    <>
      <PageHeader
        help={view.mode === "now" ? "stock" : "stock-dates"}
        title={title}
        subtitle={subtitle}
        actions={
          view.mode === "now" &&
          refreshStatus().configured && (
            <ActionForm action={refreshStockAction} className="flex flex-col items-end text-sm">
              <SubmitButton size="sm" variant="secondary">
                ↻ Обновить из СРМ
              </SubmitButton>
            </ActionForm>
          )
        }
      />
      {view.mode === "now" && <Source hasData={!!d} />}
      <DateBar view={view} base="/stock" tab={tab === "warehouses" ? undefined : tab} error={error} />
      {problem && (
        <div className="mb-4">
          <Alert tone="red">Не удалось получить данные из СРМ: {problem}</Alert>
        </div>
      )}
      {d && view.mode === "now" && <NewGoodsNote d={d} />}
      {d ? (
        <Overview d={d} tab={tab} view={view} q={q} />
      ) : mv ? (
        <PeriodOverview m={mv} tab={tab} view={view} q={q} metric={(MOVE_METRICS as string[]).includes(qp(sp, "m")) ? (qp(sp, "m") as MoveMetric) : "sold"} />
      ) : (
        !problem && (
          <Card>
            <Empty>Данных из СРМ пока нет.</Empty>
          </Card>
        )
      )}
    </>
  );
}

function Overview({ d, tab, view, q }: { d: StockData; tab: "products" | "warehouses" | "table"; view: StockView; q: string }) {
  const rc = new Set(d.warehouses.filter((w) => w.kind === "RC").map((w) => w.id));
  const sum = (f: (r: StockData["rows"][number]) => number) => d.rows.reduce((a, r) => a + f(r), 0);
  const low = lowMap(d);
  const ship = d.plan.products.reduce((a, p) => a + p.shipped, 0);
  const hubNow = d.plan.fromHubs.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.ship, 0), 0);
  const buy = d.plan.products.filter((p) => p.buy > 0).length;
  const now = view.mode === "now";
  const lowCount = [...low].filter(([k]) => d.warehouses.some((w) => w.id === k)).reduce((a, [, v]) => a + v.low, 0);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Остаток на РЦ" value={`${fmtQty(sum((r) => (rc.has(r.warehouseId) ? r.qty : 0)))} шт.`} />
        <Stat label="На остальных складах" value={`${fmtQty(sum((r) => (rc.has(r.warehouseId) ? 0 : r.qty)))} шт.`} sub={now ? `ещё едет ${fmtQty(sum((r) => r.inTransit))} шт.` : "без товара в пути"} />
        {now ? (
          <>
            <Stat label="К отправке с РЦ" value={`${fmtQty(ship)} шт.`} sub={`и с ХАБов складам: ${fmtQty(hubNow)} шт.`} href="/stock/requests" />
            <Stat label="Пора закупать" value={`${buy} тов.`} tone={buy ? "red" : undefined} sub="запас РЦ ниже нормы" href="/stock/requests?tab=buy" />
          </>
        ) : (
          <Stat label="Позиций ниже нормы" value={`${lowCount}`} tone={lowCount ? "amber" : undefined} sub="на складах, на эту дату" />
        )}
      </div>
      <Tabs
        base={withView("/stock", view)}
        current={tab}
        tabs={[
          {
            key: "warehouses",
            label: "По складам",
            count: d.warehouses.length,
          },
          { key: "products", label: "По товарам", count: d.products.length },
          { key: "table", label: "Таблица" },
        ]}
      />
      {tab === "table" ? (
        <MatrixView m={stockMatrix(d, q)} view={view} q={q} excel={excelHref(view, q)} />
      ) : (
        <Card pad={false}>{tab === "warehouses" ? <ByWarehouse d={d} low={low} view={view} /> : <ByProduct d={d} low={low} rc={rc} view={view} />}</Card>
      )}
    </>
  );
}

function PeriodOverview({ m, tab, view, q, metric }: { m: Movement; tab: "products" | "warehouses" | "table"; view: StockView; q: string; metric: MoveMetric }) {
  const all = m.rows.reduce((a, r) => addMove(a, r), emptyMove());
  const byW = new Map<string, MoveValues>();
  const byP = new Map<string, MoveValues>();
  for (const r of m.rows) {
    addMove(byW.get(r.warehouseId) ?? byW.set(r.warehouseId, emptyMove()).get(r.warehouseId)!, r);
    addMove(byP.get(r.productId) ?? byP.set(r.productId, emptyMove()).get(r.productId)!, r);
  }
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Продано" value={`${fmtQty(all.sold)} шт.`} sub={all.returned ? `вернули ${fmtQty(all.returned)} шт.` : undefined} />
        <Stat label="Пришло на склады" value={`${fmtQty(all.income)} шт.`} sub="приёмка и перемещения" />
        <Stat label="Списано" value={`${fmtQty(all.written)} шт.`} />
        <Stat label="Остаток на конец" value={`${fmtQty(all.end)} шт.`} sub={`на начало ${fmtQty(all.start)} шт.`} />
      </div>
      <Tabs
        base={withView("/stock", view)}
        current={tab}
        tabs={[
          { key: "warehouses", label: "По складам", count: byW.size },
          { key: "products", label: "По товарам", count: byP.size },
          { key: "table", label: "Таблица" },
        ]}
      />
      {tab === "table" ? (
        <MatrixView m={moveMatrix(m, metric, q)} view={view} q={q} metric={metric} excel={excelHref(view, q, metric)} />
      ) : (
        <>
          <Card pad={false}>
            {tab === "warehouses" ? (
              <MoveTable
                first="Склад"
                rows={warehouseGroups(m.warehouses).flatMap((g) => [
                  { key: `g-${g.title}`, group: g.title },
                  ...g.cols.map((w) => ({
                    key: w.id,
                    indent: w.kind === "STORE",
                    bold: w.kind !== "STORE",
                    v: byW.get(w.id) ?? emptyMove(),
                    label: (
                      <Link href={withView(`/stock/w/${w.id}`, view)} className="text-brand-700 hover:underline">
                        {w.name}
                      </Link>
                    ),
                  })),
                ])}
              />
            ) : (
              <MoveTable
                first="Товар"
                rows={m.products
                  .filter((p) => byP.has(p.id))
                  .map((p) => ({
                    key: p.id,
                    v: byP.get(p.id)!,
                    label: (
                      <Link href={withView(`/stock/p/${p.id}`, view)} className="text-brand-700 hover:underline">
                        {p.name}
                      </Link>
                    ),
                  }))}
              />
            )}
          </Card>
          <MoveHint />
        </>
      )}
    </>
  );
}

type Low = Map<string, { low: number; empty: number }>;

/** Сколько позиций ниже нормы и сколько закончилось — по складам и по товарам */
function lowMap(d: StockData): Low {
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const P = new Map(d.products.map((p) => [p.id, p]));
  const out: Low = new Map();
  for (const r of d.rows) {
    const w = P.get(r.productId)?.isNew ? null : weeksLeft(have(r), r.avgDaily);
    if (w === null || w >= pickNorm(d.norms.store, W.get(r.warehouseId), P.get(r.productId)).min) continue;
    for (const k of [r.warehouseId, r.productId]) {
      const e = out.get(k) ?? { low: 0, empty: 0 };
      e.low++;
      if (r.qty <= 0) e.empty++;
      out.set(k, e);
    }
  }
  return out;
}

const LowCell = ({ v }: { v?: { low: number; empty: number } }) => (
  <Td right>
    {v ? (
      <>
        {v.empty > 0 && <span className="mr-2 text-xs text-rose-600">закончилось {v.empty}</span>}
        <span className="font-medium text-amber-700">{v.low}</span>
      </>
    ) : (
      <span className="text-emerald-700">0</span>
    )}
  </Td>
);

function ByWarehouse({ d, low, view }: { d: StockData; low: Low; view: StockView }) {
  const now = view.mode === "now";
  const tot = new Map<string, { qty: number; transit: number; avg: number }>();
  for (const r of d.rows) {
    const t = tot.get(r.warehouseId) ?? { qty: 0, transit: 0, avg: 0 };
    t.qty += r.qty;
    t.transit += r.inTransit;
    t.avg += r.avgDaily;
    tot.set(r.warehouseId, t);
  }
  const groups = warehouseGroups(d.warehouses).map((g) => ({
    title: g.title,
    list: g.cols,
  }));
  return (
    <Table>
      <thead>
        <tr>
          <Th>Склад</Th>
          <Th right>Остаток, шт.</Th>
          {now && <Th right>Едет</Th>}
          <Th right>Расход в неделю</Th>
          <Th right>Товаров ниже нормы</Th>
        </tr>
      </thead>
      {groups.map((g) => (
        <tbody key={g.title}>
          <tr>
            <td colSpan={now ? 5 : 4} className="border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-600">
              {g.title}
            </td>
          </tr>
          {g.list.map((w) => {
            const t = tot.get(w.id);
            return (
              <tr key={w.id} className="hover:bg-slate-50">
                <Td className={w.kind === "STORE" ? "pl-7" : "font-medium"}>
                  <Link href={withView(`/stock/w/${w.id}`, view)} className="text-brand-700 hover:underline">
                    {w.name}
                  </Link>
                </Td>
                <Td right>{fmtQty(t?.qty ?? 0)}</Td>
                {now && <Td right>{t?.transit ? fmtQty(t.transit) : "—"}</Td>}
                <Td right>{t?.avg ? fmtQty(Math.round(t.avg * 7)) : "—"}</Td>
                {w.kind === "RC" ? <Td right>—</Td> : <LowCell v={low.get(w.id)} />}
              </tr>
            );
          })}
        </tbody>
      ))}
    </Table>
  );
}

function ByProduct({ d, low, rc, view }: { d: StockData; low: Low; rc: Set<string>; view: StockView }) {
  const now = view.mode === "now";
  const tot = new Map<string, { rc: number; stores: number; transit: number; avg: number }>();
  for (const r of d.rows) {
    const t = tot.get(r.productId) ?? { rc: 0, stores: 0, transit: 0, avg: 0 };
    if (rc.has(r.warehouseId)) t.rc += r.qty;
    else t.stores += r.qty;
    t.transit += r.inTransit;
    t.avg += r.avgDaily;
    tot.set(r.productId, t);
  }
  return (
    <Table>
      <thead>
        <tr>
          <Th>Товар</Th>
          <Th right>На РЦ</Th>
          <Th right>На складах</Th>
          {now && <Th right>Едет</Th>}
          <Th right>Расход в неделю</Th>
          <Th right>Всего хватит на</Th>
          <Th right>Складов ниже нормы</Th>
        </tr>
      </thead>
      <tbody>
        {d.products.map((p) => {
          const t = tot.get(p.id);
          if (!t) return null;
          return (
            <tr key={p.id} className="hover:bg-slate-50">
              <Td>
                <Link href={withView(`/stock/p/${p.id}`, view)} className="text-brand-700 hover:underline">
                  {p.name}
                </Link>
                {p.isNew && <NewBadge />}
              </Td>
              <Td right>{fmtQty(t.rc)}</Td>
              <Td right>{fmtQty(t.stores)}</Td>
              {now && <Td right>{t.transit ? fmtQty(t.transit) : "—"}</Td>}
              <Td right>{t.avg ? fmtQty(Math.round(t.avg * 7)) : "—"}</Td>
              <Td right>
                <Weeks value={weeksLeft(Math.max(0, t.rc + t.stores + t.transit), t.avg)} min={d.norms.buy.min} />
              </Td>
              {p.isNew ? <Td right>—</Td> : <LowCell v={low.get(p.id)} />}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
