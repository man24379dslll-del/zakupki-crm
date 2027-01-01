import { isReturned, SENT, toOrder, type CrmOrder, type StatusStep } from "./crm";

/**
 * Заказы СРМ по API (MCP: JSON-RPC по HTTPS, ключ — Bearer). Только чтение.
 * Ключ и адрес — переменные сервера ORDERS_MCP_TOKEN и ORDERS_MCP_URL; в код и журнал ключ не попадает.
 */
const DEFAULT_URL = "https://newcc1.apifito.net/mcp";
export function ordersConfig() {
  const token = (process.env.ORDERS_MCP_TOKEN ?? "").trim();
  return token ? { url: (process.env.ORDERS_MCP_URL ?? "").trim() || DEFAULT_URL, token } : null;
}
export type OrdersConfig = NonNullable<ReturnType<typeof ordersConfig>>;
export class OrdersApiError extends Error {}

/** Склад Балашихи в заказах — «Клуб здоровья Москва»: отдел ru200, Почта (1), CDEK (5), 5Post (7) */
const OURS = { country_id: 1, delivery_department_nicks: ["ru200"], delivery_type_ids: [1, 5, 7] };
const STATUS = { sent: 1, delivered: 2, returned: 3, cancelled: 4 };
const PAGE = 50;
/** чаще СРМ отвечает «слишком много запросов» */
const GAP = 1300;
const g = globalThis as unknown as { __ordersNext?: number };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Общий темп запросов для «Складов» и «Фин СРМ» */
export async function call<T>(cfg: OrdersConfig, name: string, args: Record<string, unknown>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const at = Math.max(g.__ordersNext ?? 0, Date.now());
    g.__ordersNext = at + GAP;
    await wait(at - Date.now());
    let error: string;
    try {
      const res = await fetch(cfg.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        signal: AbortSignal.timeout(60_000),
      });
      if (res.status === 401 || res.status === 403) throw new OrdersApiError("СРМ отклонила ключ доступа к заказам: он неверный или его сменили");
      if (res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string }; result?: { isError?: boolean; content?: { text?: string }[] } } | null;
        const text = j?.result?.content?.map((c) => c.text ?? "").join("\n");
        if (j && !j.error && !j.result?.isError && text) return JSON.parse(text) as T;
        // в тексте ошибки могут оказаться данные заказа — наружу его не отдаём
        error = "СРМ вернула неожиданный ответ";
      } else error = res.status === 429 ? "СРМ просит обращаться реже" : `СРМ ответила ошибкой ${res.status}`;
    } catch (e) {
      if (e instanceof OrdersApiError) throw e;
      error = "Нет связи с СРМ";
    }
    if (attempt === 3) throw new OrdersApiError(error);
    g.__ordersNext = Date.now() + 8000 * attempt;
  }
}

type Page = { total: number; orders?: Parameters<typeof toOrder>[0][] };
/** Все страницы поиска. complete — прочитано столько, сколько СРМ насчитала: пока читаем, заказы меняют статус */
async function search(cfg: OrdersConfig, filter: Record<string, unknown>) {
  const orders = new Map<number, CrmOrder>();
  let total = 0;
  for (let page = 1; page === 1 || (page - 1) * PAGE < total; page++) {
    if (page > 400) throw new OrdersApiError("СРМ вернула слишком много заказов");
    const r = await call<Page>(cfg, "orders_search", { ...OURS, ...filter, per_page: PAGE, page });
    if (typeof r.total !== "number" || !Array.isArray(r.orders)) throw new OrdersApiError("СРМ вернула неожиданный ответ");
    total = r.total;
    if (!r.orders.length) break;
    for (const o of r.orders) orders.set(Number(o.id), toOrder(o));
  }
  return { orders: [...orders.values()], complete: orders.size >= total };
}
const day = (d: string) => ({ date_from: d, date_to: d });

/** Сейчас в статусе «Отправлен» и получили его в этот день */
export const sentOn = (cfg: OrdersConfig, d: string) => search(cfg, { ...day(d), date_search_by: "status", status_id: STATUS.sent });
/** Доставлены в этот день */
export const deliveredOn = (cfg: OrdersConfig, d: string) => search(cfg, { ...day(d), date_search_by: "status", status_id: STATUS.delivered });
/** Вернулись в этот день. СРМ добавляет сюда и созданные в этот день, а вернувшиеся позже: их день надо уточнить */
export const returnedOn = (cfg: OrdersConfig, d: string) => search(cfg, { ...day(d), status_id: STATUS.returned, with_returns: true });
/** Отменены, созданы в этом промежутке */
export const cancelledFrom = (cfg: OrdersConfig, from: string, to: string) => search(cfg, { date_from: from, date_to: to, status_id: STATUS.cancelled });

/** Сводка СРМ: сколько штук каждого товара в заказах. Один запрос вместо чтения всех заказов */
export interface Total {
  id: number;
  name: string;
  qty: number;
}
async function totals(cfg: OrdersConfig, filter: Record<string, unknown>): Promise<Total[]> {
  const r = await call<{ groups?: { key: unknown; name?: unknown; quantity?: unknown }[] }>(cfg, "orders_products_summary", { ...OURS, ...filter, group_by: "product" });
  if (!Array.isArray(r.groups)) throw new OrdersApiError("СРМ вернула неожиданный ответ");
  return r.groups.map((x) => ({ id: Number(x.key), name: String(x.name ?? "").replace(/\s+/g, " ").trim(), qty: Number(x.quantity) })).filter((x) => Number.isInteger(x.id) && x.id > 0 && Number.isInteger(x.qty) && x.qty > 0);
}
/** Товар заказов, созданных в этот день и потом отправленных: ещё едут, доставлены, вернулись */
export async function createdTotals(cfg: OrdersConfig, d: string) {
  const [sent, delivered, returned] = await Promise.all([STATUS.sent, STATUS.delivered, STATUS.returned].map((status_id) => totals(cfg, { ...day(d), status_id })));
  return { all: [...sent, ...delivered, ...returned], returned };
}
/** Вернувшееся в этот день вместе с созданным в этот день и вернувшимся позже (createdTotals().returned) */
export const returnedTotals = (cfg: OrdersConfig, d: string) => totals(cfg, { ...day(d), status_id: STATUS.returned, with_returns: true });

export async function statusHistory(cfg: OrdersConfig, id: number): Promise<StatusStep[]> {
  const o = await call<{ status_history?: StatusStep[] }>(cfg, "orders_get", { order_id: id });
  return (o.status_history ?? []).map((h) => ({ to: String(h.to), changed_at: String(h.changed_at) }));
}
export const isSent = (to: string) => to === SENT;
export { isReturned };
