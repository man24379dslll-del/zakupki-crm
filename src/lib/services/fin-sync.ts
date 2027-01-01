import "server-only";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { FIN_ORDERS, toFinOrder, type FinOrder, type RawFinOrder } from "@/lib/fin/orders";
import { addDays, today } from "@/lib/format";
import { call, OrdersApiError, ordersConfig, type OrdersConfig } from "@/lib/warehouse/crm-api";
import { finStart, lockFin } from "./fin";

/**
 * Доставленные заказы «Своей курьерской (л)» для «Фин СРМ»: раз в час и по кнопке. Только чтение СРМ.
 * Внесённые в кассу заказы не меняются, даже если в СРМ потом исправили сумму или статус.
 */
const KEY = "finSync";
const EVERY = 60 * 60 * 1000;
/** последние дни перечитываются каждый раз, остальные из RECHECK — раз в сутки: заказ могли закрыть задним числом или вернуть */
const FRESH = 2;
const RECHECK = 14;
export const MAX_BACK = 92;
const PAGE = 50;
const DELIVERED = 2;

interface SyncState {
  at: string | null;
  /** дни с first по day прочитаны */
  first: string;
  day: string;
  /** когда перечитывали последние две недели */
  checked: string;
}
const state = async () => ((await db.select().from(schema.settings).where(eq(schema.settings.key, KEY)))[0]?.value ?? null) as SyncState | null;
const save = (value: SyncState) => db.insert(schema.settings).values({ key: KEY, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });

async function readDay(cfg: OrdersConfig, day: string) {
  const orders = new Map<number, FinOrder>();
  let total = 0;
  let seen = 0;
  for (let page = 1; page === 1 || (page - 1) * PAGE < total; page++) {
    if (page > 200) throw new OrdersApiError("СРМ вернула слишком много заказов");
    const r = await call<{ total: number; orders?: RawFinOrder[] }>(cfg, "orders_search", { ...FIN_ORDERS, date_from: day, date_to: day, date_search_by: "status", status_id: DELIVERED, per_page: PAGE, page });
    if (typeof r.total !== "number" || !Array.isArray(r.orders)) throw new OrdersApiError("СРМ вернула неожиданный ответ");
    total = r.total;
    if (!r.orders.length) break;
    seen += r.orders.length;
    for (const o of r.orders) {
      const x = toFinOrder(o);
      if (x) orders.set(x.id, x);
    }
  }
  const list = [...orders.values()];
  await db.transaction(async (tx) => {
    await lockFin(tx);
    const O = schema.finOrders;
    for (let i = 0; i < list.length; i += 500)
      await tx.insert(O).values(list.slice(i, i + 500).map((o) => ({ id: o.id, channel: o.channel, deliveredOn: day, region: o.region, city: o.city, amount: o.amount === null ? null : o.amount.toFixed(2) })))
        .onConflictDoUpdate({ target: O.id, set: { channel: sql`excluded.channel`, deliveredOn: sql`excluded.delivered_on`, region: sql`excluded.region`, city: sql`excluded.city`, amount: sql`excluded.amount` }, setWhere: isNull(O.requestId) });
    // заказ больше не «Доставлен»: деньги по нему не ждём. Только если день прочитан целиком
    if (seen >= total) await tx.delete(O).where(and(eq(O.deliveredOn, day), isNull(O.requestId), list.length ? notInArray(O.id, list.map((o) => o.id)) : undefined));
  });
}

const g = globalThis as unknown as { __finSync?: { running: Promise<void> | null; error: string | null; errorAt: number }; __finTimer?: NodeJS.Timeout };
const run = (g.__finSync ??= { running: null, error: null, errorAt: 0 });

/** Одно обновление на сервер: второй вызов ждёт первое */
export function syncFin(): Promise<void> {
  if (run.running) return run.running;
  run.running = (async () => {
    try {
      const cfg = ordersConfig();
      if (!cfg) throw new OrdersApiError("Заказы из СРМ не подключены: на сервере не задана переменная ORDERS_MCP_TOKEN");
      const start = await finStart();
      if (!start) return;
      const now = today();
      const yesterday = addDays(now, -1);
      const was = await state();
      // день начала перенесли назад — дочитываем с него
      const s: SyncState = was && start >= was.first ? was : { at: was?.at ?? null, first: start, day: addDays(start, -1), checked: yesterday };
      const back = s.checked < yesterday ? RECHECK : FRESH;
      const from = [[addDays(s.day, 1), addDays(now, -back)].sort()[0], start, addDays(now, -MAX_BACK)].sort().at(-1)!;
      for (let d = from; d <= now; d = addDays(d, 1)) {
        await readDay(cfg, d);
        if (d > s.day) {
          s.day = d;
          await save(s);
        }
      }
      s.checked = yesterday;
      s.at = new Date().toISOString();
      await save(s);
      run.error = null;
    } catch (e) {
      run.error = e instanceof OrdersApiError ? e.message : "Не удалось прочитать заказы из СРМ";
      run.errorAt = Date.now();
      if (!(e instanceof OrdersApiError)) console.error("[фин] заказы из СРМ:", e);
      throw e;
    } finally {
      run.running = null;
    }
  })();
  return run.running;
}

/** Запустить и не ждать: за три месяца чтение идёт несколько минут */
export const kickFin = () => void syncFin().catch(() => {});

/** Раз в час, а после ошибки — через 10 минут */
export function startFinWorker() {
  clearInterval(g.__finTimer);
  const tick = async () => {
    try {
      const at = (await state())?.at;
      if (run.running || (at && Date.now() - Date.parse(at) < EVERY) || Date.now() - run.errorAt < 10 * 60 * 1000) return;
      await syncFin();
    } catch {
      // причина уже в run.error и видна на странице
    }
  };
  setTimeout(tick, 40_000);
  g.__finTimer = setInterval(tick, 5 * 60 * 1000);
}

export async function finSyncStatus() {
  const s = await state();
  return { configured: !!ordersConfig(), start: await finStart(), at: s?.at ?? null, day: s?.day ?? null, running: !!run.running, error: run.error };
}
