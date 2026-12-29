import { normKey } from "../normalize";
import type { ApiCard } from "./new-goods";

/**
 * Остатки из складского учёта СРМ по API (MCP: JSON-RPC по HTTPS, ключ — Bearer). Только чтение.
 * Ключ и адрес — переменные сервера STOCK_MCP_TOKEN и STOCK_MCP_URL; в код и журнал ключ не попадает.
 * buildStock — чистая сборка ответов в остатки по складам (тесты: tests/stock.test.ts).
 */
export const DEFAULT_API_URL = "https://reports5.apifito.net/api/private/mcp_stock.php";
/** расход = собрано по заказам × доля выкупа + мелкие продажи (они без возврата); возвраты — для движения за период и доли выкупа */
const ORDER_TYPE = "complect";
export const SALE_TYPES = [ORDER_TYPE, "sales"];
export const RETURN_TYPES = ["return"];
/** нехватка на РЦ делится по расходу за столько дней (решение заказчика): в 3 дня попадают выходные, и доли скачут */
export const LONG_DAYS = 14;
/** через этот склад товар только едет: заводится с пометкой «не учитывать», в заявки не входит, виден только в таблице */
export const isTransitStore = (name: string) => /транзит/i.test(name);

/**
 * У газет и купонов в СРМ стоит условный остаток, бывает и сто триллионов: такое число не помещается в столбец базы,
 * и из-за одной строки не сохранялись остатки по всем складам. Больше миллиарда — просто «очень много».
 */
export const MAX_QTY = 999_999_999;
export const capQty = (v: number) => Math.max(-MAX_QTY, Math.min(MAX_QTY, v));

/** Остатки по складам в общем виде: из них считаются заявки */
export interface StockReport {
  /** за сколько дней продаж посчитан средний расход */
  salesDays: number;
  warehouses: { name: string; items: StockItem[] }[];
  /** все карточки товаров СРМ, в том числе без остатка; нет — список прочитать не удалось */
  cards?: ApiCard[];
}
export interface StockItem {
  name: string;
  qty: number;
  inTransit: number;
  avgDaily: number;
  /** расход за LONG_DAYS дней: по нему делится нехватка на РЦ */
  avgLong?: number;
}

export interface ApiBalance {
  name_store: string;
  name_product_stock: string;
  balance: number | string;
}
export interface ApiTransfer {
  name_store_to: string;
  products?: { name_product_stock: string; quantity: number | string }[];
}
export interface ApiMove {
  name_store: string;
  name_product_stock: string;
  id_type_doc: string;
  income: number | string;
  outcome: number | string;
}

/** Строка журнала движений по заказу */
export interface ApiOrderMove {
  name_store: string;
  name_product_stock: string;
  id_order: number | string | null;
  quantity: number | string;
}
export type Buyout = (store: string, product: string) => number;
/** столько «средних» штук подмешивается к доле: у склада или товара с парой заказов она не скачет от 0 до 100% */
const SMOOTH = 20;

/**
 * Доля выкупа (0…1). Отметки «выкуплено» в СРМ нет: выкуплено = собрано по заказу и не вернулось на склад.
 * packed — сборка за время, когда возвраты уже успели прийти, returned — возвраты с начала того же времени по сегодня.
 * Доля = доля склада × доля товара ÷ общая: по складам выкуп различается вдвое, а по паре «склад и товар» заказов мало.
 */
export function buildBuyout(packed: ApiOrderMove[], returned: ApiOrderMove[]): Buyout {
  const key = (r: ApiOrderMove) => (r.id_order ? `${r.id_order}|${normKey(r.name_product_stock)}` : null);
  const back = new Map<string, number>();
  for (const r of returned) {
    const k = key(r);
    if (k) back.set(k, (back.get(k) ?? 0) + (Number(r.quantity) || 0));
  }
  type Sum = { packed: number; kept: number };
  const all: Sum = { packed: 0, kept: 0 };
  const stores = new Map<string, Sum>();
  const products = new Map<string, Sum>();
  const of = (m: Map<string, Sum>, k: string) => m.get(k) ?? m.set(k, { packed: 0, kept: 0 }).get(k)!;
  for (const r of packed) {
    const q = Number(r.quantity) || 0;
    const k = key(r);
    const b = k ? Math.min(q, back.get(k) ?? 0) : 0;
    if (k && b) back.set(k, back.get(k)! - b);
    for (const s of [all, of(stores, normKey(r.name_store)), of(products, normKey(r.name_product_stock))]) {
      s.packed += q;
      s.kept += q - b;
    }
  }
  if (!all.packed || !all.kept) return () => 1;
  const total = all.kept / all.packed;
  const share = (s: Sum | undefined) => ((s?.kept ?? 0) + SMOOTH * total) / ((s?.packed ?? 0) + SMOOTH);
  return (store, product) => Math.min(1, (share(stores.get(normKey(store))) * share(products.get(normKey(product)))) / total);
}

export function buildStock(balance: ApiBalance[], transfers: ApiTransfer[], moves: ApiMove[], days: number, buyout: Buyout, long?: ApiMove[]): StockReport {
  const stores = new Map<string, { name: string; items: Map<string, StockItem> }>();
  const item = (store: string, product: string) => {
    const s = stores.get(normKey(store)) ?? stores.set(normKey(store), { name: store.trim(), items: new Map() }).get(normKey(store))!;
    const k = normKey(product);
    return (
      s.items.get(k) ??
      s.items
        .set(k, {
          name: product.replace(/\s+/g, " ").trim(),
          qty: 0,
          inTransit: 0,
          avgDaily: 0,
        })
        .get(k)!
    );
  };
  for (const b of balance) {
    const i = item(b.name_store, b.name_product_stock);
    if (i) i.qty += Number(b.balance) || 0;
  }
  for (const t of transfers)
    for (const p of t.products ?? []) {
      const i = item(t.name_store_to, p.name_product_stock);
      if (i) i.inTransit += Number(p.quantity) || 0;
    }
  const sold = (list: ApiMove[]) => {
    const sum = new Map<StockItem, number>();
    for (const m of list) {
      if (!SALE_TYPES.includes(m.id_type_doc)) continue;
      const i = item(m.name_store, m.name_product_stock);
      const share = m.id_type_doc === ORDER_TYPE ? buyout(m.name_store, m.name_product_stock) : 1;
      if (i) sum.set(i, (sum.get(i) ?? 0) + share * (Number(m.outcome) || 0));
    }
    return sum;
  };
  for (const [i, q] of sold(moves)) i.avgDaily = q / days;
  if (long) for (const [i, q] of sold(long)) i.avgLong = q / LONG_DAYS;
  for (const s of stores.values())
    for (const i of s.items.values()) {
      i.qty = capQty(i.qty);
      i.inTransit = capQty(i.inTransit);
      i.avgDaily = capQty(i.avgDaily);
      if (i.avgLong !== undefined) i.avgLong = capQty(i.avgLong);
    }
  return {
    salesDays: days,
    warehouses: [...stores.values()].map((s) => ({
      name: s.name,
      items: [...s.items.values()],
    })),
  };
}

export class StockApiError extends Error {}

/** Один запрос к серверу складского учёта */
async function callOnce<T>(tool: string, args: Record<string, unknown>, cfg: { url: string; token: string }): Promise<T> {
  const res = await fetch(cfg.url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: tool, arguments: args },
    }),
    signal: AbortSignal.timeout(120_000),
  }).catch((e: Error) => {
    throw new StockApiError(`Нет связи с СРМ: ${e.message}`);
  });
  if (res.status === 401) throw new StockApiError("СРМ отклонила ключ доступа: он неверный или его сменили");
  if (res.status === 429) throw new StockApiError("Слишком много запросов к СРМ, попробуйте через минуту");
  if (!res.ok) throw new StockApiError(`СРМ ответила ошибкой HTTP ${res.status}`);
  const j = (await res.json().catch(() => null)) as {
    error?: { message?: string };
    result?: { isError?: boolean; content?: { text?: string }[] };
  } | null;
  const text = j?.result?.content?.[0]?.text;
  if (!j || j.error || j.result?.isError || !text) throw new StockApiError(`СРМ: ${(j?.error?.message ?? text ?? "неожиданный ответ").slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Все страницы ответа */
export async function callAll<T>(tool: string, args: Record<string, unknown>, cfg: { url: string; token: string }): Promise<T[]> {
  const rows: T[] = [];
  for (let offset: number | null = 0, page = 0; offset !== null; page++) {
    if (page > 50) throw new StockApiError(`${tool}: слишком много страниц`);
    const p: { rows: T[]; next_offset: number | null } = await callOnce(tool, { ...args, limit: 5000, offset }, cfg);
    rows.push(...p.rows);
    offset = p.next_offset;
  }
  return rows;
}

/**
 * Карточки товаров, в том числе без остатка. Списка целиком СРМ не отдаёт, только поиск по части названия, до 100 за раз:
 * спрашиваем по буквам. Если карточку так и не нашли, она попадёт к нам, когда товар появится на складе.
 */
const LETTERS = [..."абвгдежзиклмнопрстуфхцчшыьэюяaeiouy"];
async function fetchCards(cfg: Cfg): Promise<ApiCard[]> {
  const out = new Map<number, string>();
  for (let i = 0; i < LETTERS.length; i += 6)
    await Promise.all(
      LETTERS.slice(i, i + 6).map(async (product_search) => {
        const r = await callOnce<{ products?: { id_product_stock: number | string; name_product_stock: string }[] }>("stock_filter_options", { product_search }, cfg);
        for (const p of r.products ?? []) out.set(Number(p.id_product_stock), p.name_product_stock);
      }),
    );
  return [...out].map(([id, name]) => ({ id, name }));
}

export const shiftDate = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
type Cfg = { url: string; token: string };
const sales = (from: string, to: string, cfg: Cfg) =>
  callAll<ApiMove>(
    "stock_movements_summary",
    {
      date_from: from,
      date_to: to,
      group_by: ["store", "product", "type"],
      id_type_doc: SALE_TYPES,
    },
    cfg,
  );

/** Почти все возвраты (98%) приходят за 14 дней: доля выкупа — по заказам, собранным за 4 недели до этого */
export const RETURN_LAG = 14;
const BUYOUT_DAYS = 28;
/** Доля выкупа по данным на конец дня last (включительно) */
export async function fetchBuyout(cfg: Cfg, last: string): Promise<Buyout> {
  const to = shiftDate(last, -RETURN_LAG);
  const from = shiftDate(to, 1 - BUYOUT_DAYS);
  const [packed, returned] = await Promise.all([
    callAll<ApiOrderMove>("stock_movements_search", { date_from: from, date_to: to, id_type_doc: [ORDER_TYPE] }, cfg),
    callAll<ApiOrderMove>("stock_movements_search", { date_from: from, date_to: last, id_type_doc: RETURN_TYPES }, cfg),
  ]);
  return buildBuyout(packed, returned);
}

/** Остатки сейчас, товар в пути и расход за последние days полных дней (до вчера включительно) */
export async function fetchStock(cfg: Cfg, days: number, today: string, buyout: Promise<Buyout>): Promise<StockReport> {
  const [balance, transfers, moves, long, share, cards] = await Promise.all([
    callAll<ApiBalance>("stock_balance", { group_by: "store_product" }, cfg),
    callAll<ApiTransfer>("stock_transfers", { in_transit_only: true, with_products: true }, cfg),
    sales(shiftDate(today, -days), shiftDate(today, -1), cfg),
    sales(shiftDate(today, -LONG_DAYS), shiftDate(today, -1), cfg),
    buyout,
    // без списка карточек остатки всё равно обновляются
    fetchCards(cfg).catch((): ApiCard[] => []),
  ]);
  if (!balance.length) throw new StockApiError("СРМ не вернула остатков");
  return { ...buildStock(balance, transfers, moves, days, share, long), cards: cards.length ? cards : undefined };
}

/** Остатки на конец дня date и расход за days дней по этот день включительно. Товар в пути на прошлую дату СРМ не отдаёт */
export async function fetchStockAt(cfg: Cfg, date: string, days: number, buyout: Promise<Buyout>): Promise<StockReport> {
  const [balance, moves, share] = await Promise.all([callAll<ApiBalance>("stock_balance", { group_by: "store_product", date: shiftDate(date, 1) }, cfg), sales(shiftDate(date, 1 - days), date, cfg), buyout]);
  return buildStock(balance, [], moves, days, share);
}

/** Движение товара за период по складу и товару. other — всё, что не попало в остальные столбцы (инвентаризация и т. п.): начало + движение = конец */
export interface MoveItem {
  name: string;
  start: number;
  income: number;
  returned: number;
  sold: number;
  movedOut: number;
  written: number;
  other: number;
  end: number;
}
export interface MovementReport {
  warehouses: { name: string; items: MoveItem[] }[];
}
export const MOVE_TYPES = {
  income: ["posting", "accept", "moveposting"],
  returned: RETURN_TYPES,
  sold: SALE_TYPES,
  movedOut: ["moveloses"],
  written: ["loses", "util"],
} as const;
type MoveKey = keyof typeof MOVE_TYPES;
const KIND = new Map<string, MoveKey>(Object.entries(MOVE_TYPES).flatMap(([k, list]) => list.map((t) => [t, k as MoveKey] as const)));

export function buildMovement(start: ApiBalance[], end: ApiBalance[], moves: ApiMove[]): MovementReport {
  const stores = new Map<string, { name: string; items: Map<string, MoveItem> }>();
  const item = (store: string, product: string) => {
    const s = stores.get(normKey(store)) ?? stores.set(normKey(store), { name: store.trim(), items: new Map() }).get(normKey(store))!;
    const k = normKey(product);
    return (
      s.items.get(k) ??
      s.items
        .set(k, {
          name: product.replace(/\s+/g, " ").trim(),
          start: 0,
          income: 0,
          returned: 0,
          sold: 0,
          movedOut: 0,
          written: 0,
          other: 0,
          end: 0,
        })
        .get(k)!
    );
  };
  for (const b of start) {
    const i = item(b.name_store, b.name_product_stock);
    if (i) i.start += Number(b.balance) || 0;
  }
  for (const b of end) {
    const i = item(b.name_store, b.name_product_stock);
    if (i) i.end += Number(b.balance) || 0;
  }
  for (const m of moves) {
    const k = KIND.get(m.id_type_doc);
    if (!k) continue;
    const i = item(m.name_store, m.name_product_stock);
    if (!i) continue;
    const inc = Number(m.income) || 0;
    const out = Number(m.outcome) || 0;
    i[k] += k === "income" || k === "returned" ? inc - out : out - inc;
  }
  for (const s of stores.values())
    for (const i of s.items.values()) {
      const v = i.end - i.start - i.income - i.returned + i.sold + i.movedOut + i.written;
      i.other = Math.abs(v) < 1e-9 ? 0 : v;
    }
  return {
    warehouses: [...stores.values()].map((s) => ({
      name: s.name,
      items: [...s.items.values()],
    })),
  };
}

/** Движение с from по to включительно; to — сегодня: конечный остаток текущий */
export async function fetchMovement(cfg: Cfg, from: string, to: string, today: string): Promise<MovementReport> {
  const [start, end, moves] = await Promise.all([
    callAll<ApiBalance>("stock_balance", { group_by: "store_product", date: from }, cfg),
    callAll<ApiBalance>("stock_balance", to >= today ? { group_by: "store_product" } : { group_by: "store_product", date: shiftDate(to, 1) }, cfg),
    callAll<ApiMove>("stock_movements_summary", { date_from: from, date_to: to, group_by: ["store", "product", "type"] }, cfg),
  ]);
  return buildMovement(start, end, moves);
}
