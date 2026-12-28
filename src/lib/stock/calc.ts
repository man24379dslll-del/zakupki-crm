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
  /** расход за 14 дней: по нему делится нехватка — за 3 дня он скачет из-за выходных; нет — берётся avgDaily */
  avgLong?: number | null;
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

/** Кто претендует на общий запас: склад, снабжаемый напрямую, или ХАБ вместе со своими складами */
export interface Claim {
  /** сколько просит сейчас; 0 — пока хватает, но его долю надо придержать */
  need: number;
  /** общий запас группы (остаток ХАБа), который он может раздать своим складам */
  pool: number;
  members: { have: number; rate: number; target: number }[];
}

/** Сколько штук группе не хватает, чтобы у каждого в ней товара было на weeks недель; toNorm — но не больше его нормы */
function lack(c: Claim, weeks: number, toNorm: boolean): number {
  const sum = c.members.reduce((a, m) => a + Math.max(0, m.rate * 7 * (toNorm ? Math.min(weeks, m.target) : weeks) - m.have), 0);
  return Math.max(0, sum - c.pool);
}

/**
 * Делит запас avail между всеми, кто торгует товаром (решение заказчика).
 * Хватает на всех — каждый получает сколько просит, целыми коробками, если на лишнее в коробке есть свободный товар.
 * Не хватает — поштучно и так, чтобы у всех было на одинаковый срок: первыми получают те, у кого закончится раньше.
 * Доля тех, кто пока не просит, не отправляется, а остаётся (held). weeks — на сколько недель хватит всем; null — делить не пришлось.
 */
export function shareOut(claims: Claim[], avail: number, box: number | null): { ship: number[]; held: number; weeks: number | null } {
  const stock = Math.max(0, Math.floor(avail));
  const part = (c: Claim, weeks: number) => {
    const ship = Math.min(c.need, lack(c, weeks, false));
    return { ship, hold: Math.max(0, lack(c, weeks, true) - ship) };
  };
  const full = claims.map((c) => ({ ship: c.need, hold: Math.max(0, lack(c, Infinity, true) - c.need) }));
  const sum = (l: { ship: number; hold: number }[]) => l.reduce((a, x) => a + x.ship + x.hold, 0);
  if (sum(full) <= stock) {
    const ship = claims.map((c) => c.need);
    const held = Math.floor(full.reduce((a, x) => a + x.hold, 0) + 1e-6);
    let spare = stock - held - ship.reduce((a, x) => a + x, 0);
    const extra = claims.map((c, i) => ({ i, add: toBoxes(c.need, box) - c.need })).sort((a, b) => a.add - b.add);
    for (const { i, add } of extra) {
      if (add > spare) break;
      ship[i] += add;
      spare -= add;
    }
    return { ship, held, weeks: null };
  }
  if (!stock) return { ship: claims.map(() => 0), held: 0, weeks: null };
  let lo = 0;
  let hi = 1;
  while (hi < 1e6 && sum(claims.map((c) => part(c, hi))) < stock) hi *= 2;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (sum(claims.map((c) => part(c, mid))) <= stock) lo = mid;
    else hi = mid;
  }
  // до целых штук: доли округляются вниз, остаток — у кого отброшено больше; при равенстве — тем, кто просит сейчас
  const exact = claims.map((c) => part(c, lo));
  const parts = [...exact.map((x) => x.ship), ...exact.map((x) => x.hold)];
  const out = parts.map((x) => Math.floor(x + 1e-6));
  let left = stock - out.reduce((a, x) => a + x, 0);
  const order = parts.map((x, i) => ({ i, rest: x - out[i] })).filter((x) => x.rest > 1e-6).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) if (left > 0) (out[i]++, left--);
  return { ship: out.slice(0, claims.length), held: out.slice(claims.length).reduce((a, x) => a + x, 0), weeks: lo };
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
  /** складам ХАБа: need — нужно, later — сколько отдать каждому, когда товар придёт на ХАБ */
  stores: { warehouseId: string; need: number; later: number }[];
}
/** Что ХАБ отправляет своему складу: need — нужно, ship — отдать прямо сейчас, later — когда товар придёт на ХАБ */
export interface HubLine {
  productId: string;
  stock: number;
  avgDaily: number;
  weeks: number | null;
  need: number;
  ship: number;
  later: number;
}
export interface BuyLine {
  productId: string;
  rcStock: number;
  /** всего просят склады и ХАБы */
  need: number;
  shipped: number;
  /** остаток РЦ после отправки */
  rcLeft: number;
  /** из остатка РЦ придержано для складов, которым пока хватает */
  held: number;
  /** товара на РЦ мало и он поделён: на сколько недель хватит всем; null — делить не пришлось */
  evenWeeks: number | null;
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
    const stores = new Map<string, { warehouseId: string; need: number; later: number }[]>();
    const members = new Map<string, Claim["members"]>();
    const storeRow = new Map<string, CalcRow>();
    const member = (r: CalcRow, w: CalcWarehouse, stock: number) => ({ have: stock, rate: r.avgLong && r.avgLong > 0 ? r.avgLong : Math.max(0, r.avgDaily), target: pickNorm(norms.store, w, p).target });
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
      (members.get(hub.id) ?? members.set(hub.id, []).get(hub.id)!).push(member(r, w, have(r)));
      if (need > 0) (stores.get(hub.id) ?? stores.set(hub.id, []).get(hub.id)!).push({ warehouseId: w.id, need, later: 0 });
    }
    const lines: (ShipLine & { warehouseId: string })[] = [];
    const claims: Claim[] = [];
    for (const id of new Set([...own.keys(), ...members.keys()])) {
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
      lines.push({ warehouseId: id, productId: p.id, stock, avgDaily: r.avgDaily, weeks: weeksLeft(stock, r.avgDaily), need, ship: 0, stores: st });
      claims.push({ need, pool: stock, members: [member(r, w, 0), ...(members.get(id) ?? [])] });
    }
    const { ship: given, held, weeks: evenWeeks } = shareOut(claims, rcStock, p.boxQty);
    lines.forEach(({ warehouseId, ...l }, i) => {
      l.ship = given[i];
      if (l.stores.length) {
        // ХАБ раздаёт своим складам: хватает — всё, что просят; нет — поровну по сроку, считая и его собственный расход
        const claim = (id: string, need: number): Claim => ({ need, pool: 0, members: [member(storeRow.get(id)!, W.get(id)!, have(storeRow.get(id)!))] });
        const asks = new Map(l.stores.map((x) => [x.warehouseId, x.need]));
        const all = [...storeRow.keys()].filter((id) => W.get(id)!.parentId === warehouseId);
        const self: Claim = { need: 0, pool: 0, members: [claims[i].members[0]] };
        const got = l.ship >= l.need ? null : shareOut([...all.map((id) => claim(id, asks.get(id) ?? 0)), self], l.stock + l.ship, null).ship;
        const give = l.stores.map((x) => (got ? got[all.indexOf(x.warehouseId)] : x.need));
        // прямо сейчас — только из того, что уже лежит на ХАБе
        const now = shareOut(l.stores.map((x, k) => ({ ...claim(x.warehouseId, give[k]), members: claim(x.warehouseId, 0).members.map((m) => ({ ...m, target: 0 })) })), own.get(warehouseId)?.qty ?? 0, null).ship;
        l.stores.forEach((x, k) => {
          x.later = give[k] - now[k];
          const sr = storeRow.get(x.warehouseId)!;
          const h = hubShips.get(x.warehouseId) ?? { warehouseId: x.warehouseId, hubId: warehouseId, lines: [] };
          h.lines.push({ productId: p.id, stock: have(sr), avgDaily: sr.avgDaily, weeks: weeksLeft(have(sr), sr.avgDaily), need: x.need, ship: now[k], later: x.later });
          hubShips.set(x.warehouseId, h);
        });
      }
      if (!l.need) return;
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
    if (need || rcStock || sales) buys.push({ productId: p.id, rcStock, need, shipped, rcLeft, held, evenWeeks, rcIncoming, ordered: p.ordered, avgDaily: sales, weeks: weeksLeft(Math.max(0, free), sales), buy });
  }
  return { shipments: [...ships].map(([warehouseId, lines]) => ({ warehouseId, lines })), fromHubs: [...hubShips.values()], products: buys };
}
