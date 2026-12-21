/**
 * Расчёт заявок по остаткам. Чистые функции без базы — покрыты тестами (tests/stock.test.ts).
 *
 * Правило (ТЗ, п. 4): если товара на складе меньше чем на minWeeks недель — он попадает в заявку,
 * количество такое, чтобы хватило на targetWeeks недель. ХАБ получает с РЦ и для себя, и для своих складов.
 */
import type { WarehouseKind } from "./refs";

export interface Norm {
  min: number;
  target: number;
}
export interface Norms {
  /** склады и ХАБы */
  store: Norm;
  /** закупка: запас РЦ на расход всех складов */
  buy: Norm;
}
/** 2 и 3 недели — из ТЗ. Для закупки больше: поставщик везёт дольше, чем склад складу */
export const DEFAULT_NORMS: Norms = { store: { min: 2, target: 3 }, buy: { min: 4, target: 8 } };

export interface CalcWarehouse {
  id: string;
  name: string;
  kind: WarehouseKind;
  parentId: string | null;
  min: number | null;
  target: number | null;
}
export interface CalcProduct {
  id: string;
  name: string;
  boxQty: number | null;
  min: number | null;
  target: number | null;
  /** уже заказано у поставщиков и ещё не привезли — из модуля «Закупки» */
  ordered: number;
}
export interface CalcRow {
  warehouseId: string;
  productId: string;
  qty: number;
  inTransit: number;
  avgDaily: number;
}

/**
 * Есть на складе или уже едет туда. Минусовой остаток в СРМ — ошибка учёта, считаем как ноль.
 * «Упаковано» не прибавляем (решение заказчика): курьер взял — товар списан, вернул — он снова в остатке.
 */
export const have = (r: { qty: number; inTransit: number }) => Math.max(0, r.qty) + Math.max(0, r.inTransit);

/** На сколько недель хватит; нет продаж — null (сказать нельзя) */
export function weeksLeft(stock: number, avgDaily: number): number | null {
  return avgDaily > 0 ? stock / (avgDaily * 7) : null;
}

/** Норма: у товара → у склада → общая. Верхняя граница не меньше нижней */
export function pickNorm(common: Norm, w?: { min: number | null; target: number | null }, p?: { min: number | null; target: number | null }): Norm {
  const min = p?.min ?? w?.min ?? common.min;
  return { min, target: Math.max(min, p?.target ?? w?.target ?? common.target) };
}

/** Сколько штук не хватает до нормы; 0 — товара достаточно или он не продаётся */
export function shortage(stock: number, avgDaily: number, n: Norm): number {
  const w = weeksLeft(stock, avgDaily);
  if (w === null || w >= n.min) return 0;
  return Math.max(0, Math.ceil(avgDaily * 7 * n.target - stock - 1e-9));
}

export const toBoxes = (qty: number, box: number | null) => (box && box > 1 ? Math.ceil(qty / box) * box : qty);

/**
 * Делит остаток РЦ между получателями. Хватает — всем целыми коробками.
 * Не хватает — пропорционально потребности, по возможности целыми коробками, остаток — кому не хватило больше.
 */
export function allocate(needs: number[], available: number, box: number | null): number[] {
  const b = box && box > 1 ? box : 1;
  const avail = Math.max(0, Math.floor(available));
  const full = needs.map((n) => toBoxes(n, box));
  if (full.reduce((a, x) => a + x, 0) <= avail) return full;
  const total = needs.reduce((a, x) => a + x, 0);
  if (!total || !avail) return needs.map(() => 0);
  const share = Math.min(1, avail / total);
  const out = needs.map((n) => Math.floor((n * share) / b) * b);
  let left = avail - out.reduce((a, x) => a + x, 0);
  while (left > 0) {
    let i = -1;
    needs.forEach((n, j) => {
      if (n - out[j] > 0 && (i < 0 || n - out[j] > needs[i] - out[i])) i = j;
    });
    if (i < 0) break;
    const give = left >= b ? b : Math.min(left, needs[i] - out[i]);
    out[i] += give;
    left -= give;
  }
  return out;
}

export interface ShipLine {
  productId: string;
  /** сейчас у получателя (вместе с тем, что едет) */
  stock: number;
  avgDaily: number;
  weeks: number | null;
  /** сколько нужно: себе и своим складам */
  need: number;
  /** сколько отправить с РЦ: с учётом коробок и остатка РЦ */
  ship: number;
  /** из них складам ХАБа */
  stores: { warehouseId: string; need: number }[];
}
/** Что ХАБ отправляет своему складу: need — нужно, ship — есть на ХАБе прямо сейчас */
export interface HubLine {
  productId: string;
  stock: number;
  avgDaily: number;
  weeks: number | null;
  need: number;
  ship: number;
}
export interface BuyLine {
  productId: string;
  rcStock: number;
  /** всего просят склады и ХАБы */
  need: number;
  shipped: number;
  /** остаток РЦ после отправки */
  rcLeft: number;
  /** едет на РЦ по данным СРМ */
  rcIncoming: number;
  ordered: number;
  avgDaily: number;
  weeks: number | null;
  buy: number;
}
export interface StockPlan {
  shipments: { warehouseId: string; lines: ShipLine[] }[];
  /** с ХАБов на их склады */
  fromHubs: { warehouseId: string; hubId: string; lines: HubLine[] }[];
  /** все товары, по которым есть потребность, остаток РЦ или продажи */
  products: BuyLine[];
}

export function buildPlan(rows: CalcRow[], warehouses: CalcWarehouse[], products: CalcProduct[], norms: Norms): StockPlan {
  const W = new Map(warehouses.map((w) => [w.id, w]));
  const hubOf = (w: CalcWarehouse) => {
    const p = w.parentId ? W.get(w.parentId) : undefined;
    return w.kind === "STORE" && p?.kind === "HUB" ? p : undefined;
  };
  const byProduct = new Map<string, CalcRow[]>();
  for (const r of rows) if (W.has(r.warehouseId)) (byProduct.get(r.productId) ?? byProduct.set(r.productId, []).get(r.productId)!).push(r);

  const ships = new Map<string, ShipLine[]>();
  const hubShips = new Map<string, { warehouseId: string; hubId: string; lines: HubLine[] }>();
  const buys: BuyLine[] = [];
  for (const p of products) {
    const list = byProduct.get(p.id) ?? [];
    let rcStock = 0;
    let rcIncoming = 0;
    let sales = 0;
    const own = new Map<string, CalcRow>();
    const stores = new Map<string, { warehouseId: string; need: number }[]>();
    const storeRow = new Map<string, CalcRow>();
    for (const r of list) {
      const w = W.get(r.warehouseId)!;
      sales += Math.max(0, r.avgDaily);
      if (w.kind === "RC") {
        rcStock += Math.max(0, r.qty);
        rcIncoming += Math.max(0, r.inTransit);
        continue;
      }
      const hub = hubOf(w);
      if (!hub) {
        own.set(w.id, r);
        continue;
      }
      const need = shortage(have(r), r.avgDaily, pickNorm(norms.store, w, p));
      storeRow.set(w.id, r);
      if (need > 0) (stores.get(hub.id) ?? stores.set(hub.id, []).get(hub.id)!).push({ warehouseId: w.id, need });
    }
    for (const [hubId, list] of stores) {
      const now = allocate(list.map((s) => s.need), own.get(hubId)?.qty ?? 0, null);
      list.forEach((s, i) => {
        const r = storeRow.get(s.warehouseId)!;
        const h = hubShips.get(s.warehouseId) ?? { warehouseId: s.warehouseId, hubId, lines: [] };
        h.lines.push({ productId: p.id, stock: have(r), avgDaily: r.avgDaily, weeks: weeksLeft(have(r), r.avgDaily), need: s.need, ship: now[i] });
        hubShips.set(s.warehouseId, h);
      });
    }
    const lines: (ShipLine & { warehouseId: string })[] = [];
    for (const id of new Set([...own.keys(), ...stores.keys()])) {
      const w = W.get(id)!;
      const r = own.get(id) ?? { warehouseId: id, productId: p.id, qty: 0, inTransit: 0, avgDaily: 0 };
      const n = pickNorm(norms.store, w, p);
      const stock = have(r);
      const st = (stores.get(id) ?? []).sort((a, b) => b.need - a.need);
      const forStores = st.reduce((a, s) => a + s.need, 0);
      // ХАБ сначала отдаёт складам, и только если после этого у него самого станет меньше нормы — просит с РЦ
      const after = stock - forStores;
      const low = after < 0 || (r.avgDaily > 0 && after < r.avgDaily * 7 * n.min);
      const need = low ? Math.max(0, Math.ceil(r.avgDaily * 7 * n.target - after - 1e-9)) : 0;
      if (need > 0) lines.push({ warehouseId: id, productId: p.id, stock, avgDaily: r.avgDaily, weeks: weeksLeft(stock, r.avgDaily), need, ship: 0, stores: st });
    }
    const given = allocate(lines.map((l) => l.need), rcStock, p.boxQty);
    lines.forEach(({ warehouseId, ...l }, i) => {
      l.ship = given[i];
      (ships.get(warehouseId) ?? ships.set(warehouseId, []).get(warehouseId)!).push(l);
    });
    const need = lines.reduce((a, l) => a + l.need, 0);
    const shipped = given.reduce((a, x) => a + x, 0);
    const rcLeft = rcStock - shipped;
    // чего склады просили и не получили, тоже надо закупить
    const free = rcLeft + rcIncoming + p.ordered - Math.max(0, need - shipped);
    const n = pickNorm(norms.buy);
    const low = free < 0 || (sales > 0 && free < sales * 7 * n.min);
    const buy = low ? toBoxes(Math.max(0, Math.ceil(sales * 7 * n.target - free - 1e-9)), p.boxQty) : 0;
    if (need || rcStock || sales) buys.push({ productId: p.id, rcStock, need, shipped, rcLeft, rcIncoming, ordered: p.ordered, avgDaily: sales, weeks: weeksLeft(Math.max(0, free), sales), buy });
  }
  return { shipments: [...ships].map(([warehouseId, lines]) => ({ warehouseId, lines })), fromHubs: [...hubShips.values()], products: buys };
}
