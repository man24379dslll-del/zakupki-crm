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

export interface ApiBalance { name_store: string; name_product_stock: string; balance: number | string }
export interface ApiTransfer { name_store_to: string; products?: { name_product_stock: string; quantity: number | string }[] }
export interface ApiMove { name_store: string; name_product_stock: string; id_type_doc: string; income: number | string; outcome: number | string }

export function buildStock(balance: ApiBalance[], transfers: ApiTransfer[], moves: ApiMove[], days: number): StockReport {
  const stores = new Map<string, { name: string; items: Map<string, StockItem> }>();
  const item = (store: string, product: string) => {
    if (isTransitStore(store)) return null;
    const s = stores.get(normKey(store)) ?? stores.set(normKey(store), { name: store.trim(), items: new Map() }).get(normKey(store))!;
    const k = normKey(product);
    return s.items.get(k) ?? s.items.set(k, { name: product.replace(/\s+/g, " ").trim(), qty: 0, inTransit: 0, avgDaily: 0 }).get(k)!;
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
  return { salesDays: days, warehouses: [...stores.values()].map((s) => ({ name: s.name, items: [...s.items.values()] })) };
}

export class StockApiError extends Error {}

/** Запрос к серверу складского учёта; все страницы ответа */
export async function callAll<T>(tool: string, args: Record<string, unknown>, cfg: { url: string; token: string }): Promise<T[]> {
  const rows: T[] = [];
  for (let offset: number | null = 0, page = 0; offset !== null; page++) {
    if (page > 50) throw new StockApiError(`${tool}: слишком много страниц`);
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: page + 1, method: "tools/call", params: { name: tool, arguments: { ...args, limit: 5000, offset } } }),
      signal: AbortSignal.timeout(120_000),
    }).catch((e: Error) => {
      throw new StockApiError(`Нет связи с СРМ: ${e.message}`);
    });
    if (res.status === 401) throw new StockApiError("СРМ отклонила ключ доступа: он неверный или его сменили");
    if (res.status === 429) throw new StockApiError("Слишком много запросов к СРМ, попробуйте через минуту");
    if (!res.ok) throw new StockApiError(`СРМ ответила ошибкой HTTP ${res.status}`);
    const j = (await res.json().catch(() => null)) as { error?: { message?: string }; result?: { isError?: boolean; content?: { text?: string }[] } } | null;
    const text = j?.result?.content?.[0]?.text;
    if (!j || j.error || j.result?.isError || !text) throw new StockApiError(`СРМ: ${(j?.error?.message ?? text ?? "неожиданный ответ").slice(0, 200)}`);
    const p = JSON.parse(text) as { rows: T[]; next_offset: number | null };
    rows.push(...p.rows);
    offset = p.next_offset;
  }
  return rows;
}

/** Остатки сейчас, товар в пути и продажи за последние days полных дней (до вчера включительно) */
export async function fetchStock(cfg: { url: string; token: string }, days: number, today: string): Promise<StockReport> {
  const shift = (n: number) => {
    const d = new Date(today + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const [balance, transfers, moves] = await Promise.all([
    callAll<ApiBalance>("stock_balance", { group_by: "store_product" }, cfg),
    callAll<ApiTransfer>("stock_transfers", { in_transit_only: true, with_products: true }, cfg),
    callAll<ApiMove>("stock_movements_summary", { date_from: shift(-days), date_to: shift(-1), group_by: ["store", "product", "type"], id_type_doc: [...SALE_TYPES, ...RETURN_TYPES] }, cfg),
  ]);
  if (!balance.length) throw new StockApiError("СРМ не вернула остатков");
  return buildStock(balance, transfers, moves, days);
}
