import { normKey } from "../normalize";

/**
 * Остатки из складского учёта СРМ по API (MCP: JSON-RPC по HTTPS, ключ — Bearer). Только чтение.
 * Ключ и адрес — переменные сервера STOCK_MCP_TOKEN и STOCK_MCP_URL; в код и журнал ключ не попадает.
 * buildStock — чистая сборка ответов в остатки по складам (тесты: tests/stock.test.ts).
 */
export const DEFAULT_API_URL = "https://reports5.apifito.net/api/private/mcp_stock.php";
/** продажи = списано по заказам и мелкие продажи минус возвращённое курьером */
export const SALE_TYPES = ["complect", "sales"];
export const RETURN_TYPES = ["return"];
/** через этот склад товар только едет — в остатки и заявки он не входит */
export const isTransitStore = (name: string) => /транзит/i.test(name);

/** Остатки по складам в общем виде: из них считаются заявки */
export interface StockReport {
  /** за сколько дней продаж посчитан средний расход */
  salesDays: number;
  warehouses: { name: string; items: StockItem[] }[];
}
export interface StockItem {
  name: string;
  qty: number;
  inTransit: number;
  avgDaily: number;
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

export function buildStock(balance: ApiBalance[], transfers: ApiTransfer[], moves: ApiMove[], days: number): StockReport {
  const stores = new Map<string, { name: string; items: Map<string, StockItem> }>();
  const item = (store: string, product: string) => {
    if (isTransitStore(store)) return null;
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
  const sold = new Map<StockItem, number>();
  for (const m of moves) {
    const sign = SALE_TYPES.includes(m.id_type_doc) ? 1 : RETURN_TYPES.includes(m.id_type_doc) ? -1 : 0;
    if (!sign) continue;
    const i = item(m.name_store, m.name_product_stock);
    if (i) sold.set(i, (sold.get(i) ?? 0) + sign * (Number(sign > 0 ? m.outcome : m.income) || 0));
  }
  // вернули больше, чем продали за период (возврат старой продажи) — считаем, что продаж не было
  for (const [i, q] of sold) i.avgDaily = Math.max(0, q) / days;
  return {
    salesDays: days,
    warehouses: [...stores.values()].map((s) => ({
      name: s.name,
      items: [...s.items.values()],
    })),
  };
}

export class StockApiError extends Error {}

/** Запрос к серверу складского учёта; все страницы ответа */
export async function callAll<T>(tool: string, args: Record<string, unknown>, cfg: { url: string; token: string }): Promise<T[]> {
  const rows: T[] = [];
  for (let offset: number | null = 0, page = 0; offset !== null; page++) {
    if (page > 50) throw new StockApiError(`${tool}: слишком много страниц`);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: page + 1,
        method: "tools/call",
        params: { name: tool, arguments: { ...args, limit: 5000, offset } },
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
    const p = JSON.parse(text) as { rows: T[]; next_offset: number | null };
    rows.push(...p.rows);
    offset = p.next_offset;
  }
  return rows;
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
      id_type_doc: [...SALE_TYPES, ...RETURN_TYPES],
    },
    cfg,
  );

/** Остатки сейчас, товар в пути и продажи за последние days полных дней (до вчера включительно) */
export async function fetchStock(cfg: Cfg, days: number, today: string): Promise<StockReport> {
  const [balance, transfers, moves] = await Promise.all([
    callAll<ApiBalance>("stock_balance", { group_by: "store_product" }, cfg),
    callAll<ApiTransfer>("stock_transfers", { in_transit_only: true, with_products: true }, cfg),
    sales(shiftDate(today, -days), shiftDate(today, -1), cfg),
  ]);
  if (!balance.length) throw new StockApiError("СРМ не вернула остатков");
  return buildStock(balance, transfers, moves, days);
}

/** Остатки на конец дня date и продажи за days дней по этот день включительно. Товар в пути на прошлую дату СРМ не отдаёт */
export async function fetchStockAt(cfg: Cfg, date: string, days: number): Promise<StockReport> {
  const [balance, moves] = await Promise.all([callAll<ApiBalance>("stock_balance", { group_by: "store_product", date: shiftDate(date, 1) }, cfg), sales(shiftDate(date, 1 - days), date, cfg)]);
  return buildStock(balance, [], moves, days);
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
    if (isTransitStore(store)) return null;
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
