import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtQty } from "@/lib/format";
import { loadStock, refreshStatus, type StockData } from "@/lib/services/stock";
import { have, pickNorm, weeksLeft } from "@/lib/stock/calc";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Empty, PageHeader, Stat, Table, Tabs, Td, Th } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { refreshStockAction } from "./actions";
import { reportInfo, TestBadge, Weeks } from "./parts";

export const metadata = { title: "Остатки" };

/** Откуда данные: подключение к СРМ, ошибка последнего обновления */
function Source({ hasData }: { hasData: boolean }) {
  const st = refreshStatus();
  if (!st.configured)
    return (
      <div className="mb-4">
        <Alert>
          Подключение к СРМ не настроено: на сервере не задан ключ доступа. {hasData ? "Показаны последние полученные данные." : "Пока данных нет."} Ключ выдаёт администратор СРМ, вписывается в настройки сервера (переменная STOCK_MCP_TOKEN).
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
  await requirePagePerm(PERMS.stockView);
  const sp = await searchParams;
  const d = await loadStock();
  const title = (
    <>
      Остатки
      <TestBadge />
    </>
  );
  const tab = qp(sp, "tab") === "products" ? "products" : "warehouses";
  return (
    <>
      <PageHeader
        help="stock"
        title={title}
        subtitle={d ? reportInfo(d) : "Остатки, товар в пути и продажи берутся из СРМ сами"}
        actions={
          refreshStatus().configured && (
            <ActionForm action={refreshStockAction} className="flex flex-col items-end text-sm">
              <SubmitButton size="sm" variant="secondary">
                ↻ Обновить из СРМ
              </SubmitButton>
            </ActionForm>
          )
        }
      />
      <Source hasData={!!d} />
      {d ? (
        <Overview d={d} tab={tab} />
      ) : (
        <Card>
          <Empty>Данных из СРМ пока нет.</Empty>
        </Card>
      )}
    </>
  );
}

function Overview({ d, tab }: { d: StockData; tab: "products" | "warehouses" }) {
  const rc = new Set(d.warehouses.filter((w) => w.kind === "RC").map((w) => w.id));
  const sum = (f: (r: StockData["rows"][number]) => number) => d.rows.reduce((a, r) => a + f(r), 0);
  const low = lowMap(d);
  const ship = d.plan.products.reduce((a, p) => a + p.shipped, 0);
  const hubNow = d.plan.fromHubs.reduce((a, s) => a + s.lines.reduce((b, l) => b + l.ship, 0), 0);
  const buy = d.plan.products.filter((p) => p.buy > 0).length;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Остаток на РЦ" value={`${fmtQty(sum((r) => (rc.has(r.warehouseId) ? r.qty : 0)))} шт.`} />
        <Stat label="На остальных складах" value={`${fmtQty(sum((r) => (rc.has(r.warehouseId) ? 0 : r.qty)))} шт.`} sub={`ещё едет ${fmtQty(sum((r) => r.inTransit))} шт.`} />
        <Stat label="К отправке с РЦ" value={`${fmtQty(ship)} шт.`} sub={`и с ХАБов складам: ${fmtQty(hubNow)} шт.`} href="/stock/requests" />
        <Stat label="Пора закупать" value={`${buy} тов.`} tone={buy ? "red" : undefined} sub="запас РЦ ниже нормы" href="/stock/requests?tab=buy" />
      </div>
      <Tabs base="/stock" current={tab} tabs={[{ key: "warehouses", label: "По складам", count: d.warehouses.length }, { key: "products", label: "По товарам", count: d.products.length }]} />
      <Card pad={false}>{tab === "warehouses" ? <ByWarehouse d={d} low={low} /> : <ByProduct d={d} low={low} rc={rc} />}</Card>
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
    const w = weeksLeft(have(r), r.avgDaily);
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

function ByWarehouse({ d, low }: { d: StockData; low: Low }) {
  const tot = new Map<string, { qty: number; transit: number; avg: number }>();
  for (const r of d.rows) {
    const t = tot.get(r.warehouseId) ?? { qty: 0, transit: 0, avg: 0 };
    t.qty += r.qty;
    t.transit += r.inTransit;
    t.avg += r.avgDaily;
    tot.set(r.warehouseId, t);
  }
  const hubs = d.warehouses.filter((w) => w.kind === "HUB");
  const hubIds = new Set(hubs.map((h) => h.id));
  const groups = [
    { title: "Центральный склад", list: d.warehouses.filter((w) => w.kind === "RC") },
    ...hubs.map((h) => ({ title: `ХАБ ${h.name}`, list: [h, ...d.warehouses.filter((w) => w.kind === "STORE" && w.parentId === h.id)] })),
    { title: "Напрямую с РЦ", list: d.warehouses.filter((w) => w.kind === "STORE" && !(w.parentId && hubIds.has(w.parentId))) },
  ].filter((g) => g.list.length);
  return (
    <Table>
      <thead>
        <tr>
          <Th>Склад</Th>
          <Th right>Остаток, шт.</Th>
          <Th right>Едет</Th>
          <Th right>Расход в неделю</Th>
          <Th right>Товаров ниже нормы</Th>
        </tr>
      </thead>
      {groups.map((g) => (
        <tbody key={g.title}>
          <tr>
            <td colSpan={5} className="border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-600">
              {g.title}
            </td>
          </tr>
          {g.list.map((w) => {
            const t = tot.get(w.id);
            return (
              <tr key={w.id} className="hover:bg-slate-50">
                <Td className={w.kind === "STORE" ? "pl-7" : "font-medium"}>
                  <Link href={`/stock/w/${w.id}`} className="text-brand-700 hover:underline">
                    {w.name}
                  </Link>
                </Td>
                <Td right>{fmtQty(t?.qty ?? 0)}</Td>
                <Td right>{t?.transit ? fmtQty(t.transit) : "—"}</Td>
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

function ByProduct({ d, low, rc }: { d: StockData; low: Low; rc: Set<string> }) {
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
          <Th right>Едет</Th>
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
                <Link href={`/stock/p/${p.id}`} className="text-brand-700 hover:underline">
                  {p.name}
                </Link>
              </Td>
              <Td right>{fmtQty(t.rc)}</Td>
              <Td right>{fmtQty(t.stores)}</Td>
              <Td right>{t.transit ? fmtQty(t.transit) : "—"}</Td>
              <Td right>{t.avg ? fmtQty(Math.round(t.avg * 7)) : "—"}</Td>
              <Td right>
                <Weeks value={weeksLeft(Math.max(0, t.rc + t.stores + t.transit), t.avg)} min={d.norms.buy.min} />
              </Td>
              <LowCell v={low.get(p.id)} />
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
