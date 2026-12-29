import "server-only";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity } from "@/lib/audit";
import { addDays, fmtDate, today } from "@/lib/format";
import { UserError } from "@/lib/forms";
import { goodsMatcher, insoleSize, isCancelled, isReturned, isSingle, lineKey, PACK_LINES, packLine, SENT, statusDay, type CrmOrder } from "@/lib/warehouse/crm";
import { cancelledFrom, createdTotals, deliveredOn, OrdersApiError, ordersConfig, returnedOn, returnedTotals, sentOn, statusHistory, type OrdersConfig, type Total } from "@/lib/warehouse/crm-api";
import type { Kit } from "@/lib/warehouse/kits-xlsx";
import { groupOf, mainLine } from "@/lib/warehouse/channels";
import { isDate } from "@/lib/warehouse/month";
import { dayLines, ledger } from "@/lib/warehouse/goods";
import { byUrgency, daysLeft, lastDays, limits, perDay, readStockDays, stockState, trend, WEEK, WINDOW, type StockDays } from "@/lib/warehouse/need";
import { addGoods, balancesAt, comingNow, CRM_START, crmStart, goodsHistory, listGoods, lockGoods, turnover } from "./goods";

/**
 * Отправки и возвраты склада Балашихи из заказов СРМ. Раз в час и по кнопке.
 * До дня начала (crmStart) остатки не меняются: данные только показываются. Дальше движение берёт ALL_MOVES в goods.ts.
 */
type Q = Tx | typeof db;
const O = schema.whCrmOrders;
const P = schema.whCrmProducts;
const PARTS = schema.whCrmParts;
const LINKS = schema.whCrmLinks;

/** «Действует всегда»: связь без дня начала */
export const ALWAYS = "2000-01-01";
const EVERY = 60 * 60 * 1000;
/** после долгого перерыва догоняем не больше этого */
const MAX_DAYS = 45;

interface SyncState {
  /** когда закончили обновление */
  at: string | null;
  /** с какого дня есть точные данные: раньше него списывать нельзя */
  first: string;
  /** с какого дня есть приблизительные — для среднего расхода */
  history?: string;
  /** последний прочитанный день */
  day: string;
  /** по какой день искали пропущенные заказы и отмены */
  checked: string;
}
const SYNC = "whCrmSync";
async function setting<T>(key: string, tx: Q = db) {
  const [r] = await tx.select().from(schema.settings).where(eq(schema.settings.key, key));
  return (r?.value ?? null) as T | null;
}
const putSetting = (tx: Q, key: string, value: unknown) => tx.insert(schema.settings).values({ key, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
const lock = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:crm'))`);
const chunks = <T>(list: T[], n = 500) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));

// ---------- запись ----------
interface Entry {
  o: CrmOrder;
  sentOn: string | null;
  /** null — заказ сейчас не вернулся: прежняя отметка о возврате снимается */
  returnedOn: string | null;
  cancelled?: boolean;
}
/** Записывает заказы и пересчитывает дни, которые они задели. Каждый заказ хранится один раз, поэтому дважды не спишется */
async function store(tx: Tx, entries: Entry[], notReturned: number[] = []) {
  await lock(tx);
  const ids = [...new Set([...entries.map((e) => e.o.id), ...notReturned])];
  if (!ids.length) return;
  const have = new Map<number, typeof O.$inferSelect>();
  for (const part of chunks(ids, 5000)) for (const r of await tx.select().from(O).where(inArray(O.id, part))) have.set(r.id, r);
  const days = new Set<string>();
  const next = new Map<number, typeof O.$inferInsert>();
  const put = (r: typeof O.$inferInsert) => {
    const was = have.get(r.id);
    if (was && was.sentOn === r.sentOn && was.returnedOn === r.returnedOn && was.cancelled === r.cancelled && JSON.stringify(was.items) === JSON.stringify(r.items)) return;
    for (const d of [was?.sentOn, was?.returnedOn, r.sentOn, r.returnedOn]) if (d) days.add(d);
    next.set(r.id, r);
  };
  for (const e of entries) {
    const was = have.get(e.o.id);
    const items = e.o.items.map((i): [number, number] => [i.id, i.qty]).sort((a, b) => a[0] - b[0]);
    put({ id: e.o.id, sentOn: was?.sentOn ?? e.sentOn, returnedOn: e.returnedOn && (was?.returnedOn ?? e.returnedOn), cancelled: e.cancelled ?? false, items });
  }
  for (const id of notReturned) if (have.has(id)) put({ ...have.get(id)!, returnedOn: null });
  if (!next.size) return;
  await addProducts(tx, entries.flatMap((e) => e.o.items));
  for (const part of chunks([...next.values()])) await tx.insert(O).values(part).onConflictDoUpdate({ target: O.id, set: { sentOn: sql`excluded.sent_on`, returnedOn: sql`excluded.returned_on`, cancelled: sql`excluded.cancelled`, items: sql`excluded.items` } });
  const list = sql.join([...days].map((d) => sql`${d}::date`), sql`, `);
  await tx.execute(sql`DELETE FROM wh_crm_days WHERE date IN (${list})`);
  await tx.execute(sql`INSERT INTO wh_crm_days (date, kind, product_id, qty)
    SELECT sent_on, 'shipped', (i->>0)::int, SUM((i->>1)::int) FROM wh_crm_orders, jsonb_array_elements(items) i WHERE sent_on IN (${list}) GROUP BY 1, 3
    UNION ALL SELECT returned_on, 'returned', (i->>0)::int, SUM((i->>1)::int) FROM wh_crm_orders, jsonb_array_elements(items) i WHERE returned_on IN (${list}) GROUP BY 1, 3`);
}

/** Новые товары СРМ. Обычный товар с понятным названием узнаётся сразу, остальное — в списке «Не узнали» */
async function addProducts(tx: Tx, items: { id: number; name: string }[]) {
  const names = new Map(items.map((i) => [i.id, i.name]));
  if (!names.size) return;
  const fresh = await tx.insert(P).values([...names].map(([id, name]) => ({ id, name }))).onConflictDoNothing().returning();
  if (!fresh.length) return;
  const keys = new Set((await tx.selectDistinct({ key: PARTS.key }).from(PARTS)).map((r) => r.key));
  const find = goodsMatcher(await listGoods(tx));
  const known = fresh.filter((p) => isSingle(p.name) && lineKey(p.name) && (keys.has(lineKey(p.name)) || find(lineKey(p.name))));
  if (known.length) await tx.insert(PARTS).values(known.map((p) => ({ productId: p.id, key: lineKey(p.name), name: p.name, qty: 1 })));
  await autoLink(tx);
}

/** Связывает линейки, которых ещё нет в связях, с товарами склада по названию */
export async function autoLink(tx: Tx) {
  const free = (await tx.execute(sql`SELECT DISTINCT key FROM wh_crm_parts p WHERE NOT EXISTS (SELECT 1 FROM wh_crm_links l WHERE l.key = p.key)`)).rows as { key: string }[];
  if (!free.length) return 0;
  const find = goodsMatcher(await listGoods(tx));
  const rows = free.flatMap(({ key }) => {
    const goodsId = find(key);
    return goodsId ? [{ key, since: ALWAYS, goodsId, auto: true }] : [];
  });
  if (rows.length) {
    await tx.insert(LINKS).values(rows).onConflictDoNothing();
    await fillLines(tx, { only: rows.map((r) => r.goodsId) });
  }
  return rows.length;
}

/** Линейка товара склада по справочнику: через связанные с ним товары СРМ. Наборы из разных товаров не считаются */
async function linesByRef(tx: Tx) {
  const rows = (await tx.execute(sql`SELECT k.goods_id AS id, c.line, COUNT(DISTINCT c.id)::int AS n FROM wh_crm_products c JOIN wh_crm_parts p ON p.product_id = c.id JOIN wh_crm_links k ON k.key = p.key
    WHERE c.line IS NOT NULL AND k.goods_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wh_crm_parts x WHERE x.product_id = c.id AND x.key <> p.key) GROUP BY k.goods_id, c.line`)).rows as { id: string; line: string; n: number }[];
  return new Map([...new Set(rows.map((r) => r.id))].map((id) => [id, mainLine(rows.filter((r) => r.id === id))!]));
}
/** Проставляет линейку, а по ней и канал. Меняет пустые и те, что стояли по прошлому справочнику (was); указанное человеком не трогает */
async function fillLines(tx: Tx, { was, only }: { was?: Map<string, string>; only?: string[] } = {}) {
  const now = await linesByRef(tx);
  const todo = (await listGoods(tx)).filter((g) => now.has(g.id) && (!only || only.includes(g.id)) && g.line !== now.get(g.id) && (!g.line || g.line === was?.get(g.id)));
  for (const g of todo) {
    const { channel, line } = groupOf(g.channel, now.get(g.id)!);
    await tx.update(schema.whGoods).set({ channel, line }).where(eq(schema.whGoods.id, g.id));
  }
  return todo.length;
}

/** Справочник загружен раньше, чем появилось деление: размеры стелек и разные упаковки переводим на свои линейки. Указанное человеком не трогаем */
async function splitLines(tx: Tx) {
  const rows = await tx.select({ id: P.id, name: P.name, key: PARTS.key }).from(P).innerJoin(PARTS, eq(PARTS.productId, P.id)).where(and(eq(P.manual, false), or(sql`${P.name} LIKE '%тельк%'`, inArray(PARTS.key, PACK_LINES))));
  for (const r of rows) {
    const line = insoleSize(r.name) && isSingle(r.name) ? r.name : packLine(r.name, r.key);
    if (!line || r.key === lineKey(line)) continue;
    await tx.update(PARTS).set({ key: lineKey(line), name: line }).where(and(eq(PARTS.productId, r.id), eq(PARTS.key, r.key)));
  }
}
const tidy = () =>
  db.transaction(async (tx) => {
    await lock(tx);
    await splitLines(tx);
    await autoLink(tx);
  });

// ---------- чтение из СРМ ----------
async function knownIds(ids: number[]) {
  const out = new Set<number>();
  for (const part of chunks(ids, 5000)) for (const r of await db.select({ id: O.id }).from(O).where(inArray(O.id, part))) out.add(r.id);
  return out;
}
/** День отправки заказа, который мы не застали в статусе «Отправлен». Ушёл до начала учёта — null */
async function missedSent(cfg: OrdersConfig, o: CrmOrder, first: string) {
  if ((o.handedOn ?? o.createdOn) < first) return null;
  const d = statusDay(await statusHistory(cfg, o.id), (s) => s === SENT, "first");
  return d && d >= first ? d : null;
}

async function readDay(cfg: OrdersConfig, d: string, first: string) {
  const sent = await sentOn(cfg, d);
  const back = await returnedOn(cfg, d);
  const known = await knownIds(back.orders.map((o) => o.id));
  const entries: Entry[] = sent.orders.map((o) => ({ o, sentOn: d, returnedOn: null }));
  for (const o of back.orders) {
    // созданный в этот же день мог вернуться позже: день берём из истории
    const on = o.createdOn === d ? statusDay(await statusHistory(cfg, o.id), isReturned, "last") : d;
    if (on) entries.push({ o, sentOn: known.has(o.id) ? null : await missedSent(cfg, o, first), returnedOn: on });
  }
  await db.transaction(async (tx) => {
    // возврат поставили по ошибке и убрали: в списке СРМ заказа за этот день уже нет
    const ids = new Set(back.orders.map((o) => o.id));
    const gone = back.complete ? (await tx.select({ id: O.id }).from(O).where(sql`${O.returnedOn} = ${d}::date AND NOT ${O.cancelled}`)).map((r) => r.id).filter((id) => !ids.has(id)) : [];
    await store(tx, entries, gone);
  });
}

/** Раз в сутки: заказы, которые успели доставить, пока программа не работала, и отменённые после отправки */
async function check(cfg: OrdersConfig, from: string, to: string, first: string) {
  const entries: Entry[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const { orders } = await deliveredOn(cfg, d);
    const known = await knownIds(orders.map((o) => o.id));
    for (const o of orders) {
      const on = known.has(o.id) ? null : await missedSent(cfg, o, first);
      if (on) entries.push({ o, sentOn: on, returnedOn: null });
    }
  }
  const since = [addDays(to, -MAX_DAYS), addDays(first, -MAX_DAYS)].sort()[1];
  const { orders } = await cancelledFrom(cfg, since, addDays(to, 1));
  const ours = new Set(((await db.execute(sql`SELECT id FROM wh_crm_orders WHERE sent_on IS NOT NULL AND returned_on IS NULL`)).rows as { id: number }[]).map((r) => r.id));
  for (const o of orders.filter((o) => ours.has(o.id))) {
    const on = statusDay(await statusHistory(cfg, o.id), isCancelled, "last");
    if (on) entries.push({ o, sentOn: null, returnedOn: on, cancelled: true });
  }
  await db.transaction((tx) => store(tx, entries));
}

/**
 * Дни до начала учёта — по сводке СРМ, только для среднего расхода. Возврат точный, а отправка приблизительная:
 * дня отправки в сводке нет, берём следующий после создания заказа. Заказов за эти дни в wh_crm_orders нет,
 * поэтому store() эти дни не пересчитывает, а остатки их не видят: день начала не раньше first.
 */
async function readHistory(cfg: OrdersConfig, s: SyncState, target: string) {
  let after: Total[] | null = null;
  for (let d = addDays(s.history ?? s.first, -1); d >= target; d = addDays(d, -1)) {
    const late = after ?? (await createdTotals(cfg, d)).returned;
    const back = await returnedTotals(cfg, d);
    const sent = await createdTotals(cfg, addDays(d, -1));
    after = sent.returned;
    const rows: (typeof schema.whCrmDays.$inferInsert)[] = [];
    const add = (kind: "shipped" | "returned", plus: Total[], minus: Total[]) => {
      const sum = new Map<number, number>();
      for (const t of plus) sum.set(t.id, (sum.get(t.id) ?? 0) + t.qty);
      for (const t of minus) sum.set(t.id, (sum.get(t.id) ?? 0) - t.qty);
      for (const [productId, qty] of sum) if (qty > 0) rows.push({ date: d, kind, productId, qty });
    };
    add("shipped", sent.all, []);
    add("returned", back, late);
    await db.transaction(async (tx) => {
      await lock(tx);
      await addProducts(tx, [...sent.all, ...back]);
      await tx.delete(schema.whCrmDays).where(eq(schema.whCrmDays.date, d));
      if (rows.length) await tx.insert(schema.whCrmDays).values(rows);
      s.history = d;
      await putSetting(tx, SYNC, s);
    });
  }
}

type Run = { running: Promise<void> | null; error: string | null; errorAt: number };
const run: Run = ((globalThis as { __crmSync?: Run }).__crmSync ??= { running: null, error: null, errorAt: 0 });

/** Одно обновление за раз на весь сервер */
export function syncCrm(): Promise<void> {
  const cfg = ordersConfig();
  if (!cfg) return Promise.reject(new OrdersApiError("Подключение к заказам СРМ не настроено"));
  run.running ??= (async () => {
    try {
      const now = today();
      const yesterday = addDays(now, -1);
      const was = await setting<SyncState>(SYNC);
      const s: SyncState = was ?? { at: null, first: yesterday, day: yesterday, checked: yesterday };
      const from = [addDays(now, -MAX_DAYS), [s.day, yesterday].sort()[0]].sort()[1];
      for (let d = from; d <= now; d = addDays(d, 1)) {
        await readDay(cfg, d, s.first);
        s.day = d;
        await putSetting(db, SYNC, s);
      }
      if (s.checked < yesterday) {
        await check(cfg, [addDays(s.checked, 1), addDays(now, -MAX_DAYS)].sort()[1], yesterday, s.first);
        s.checked = yesterday;
      }
      await tidy();
      s.at = new Date().toISOString();
      await putSetting(db, SYNC, s);
      await readHistory(cfg, s, addDays(now, -WINDOW));
      run.error = null;
    } catch (e) {
      run.error = e instanceof OrdersApiError ? e.message : "Не удалось обновить отправки";
      run.errorAt = Date.now();
      if (!(e instanceof OrdersApiError)) console.error("[склад] отправки из СРМ:", e);
      throw e;
    } finally {
      run.running = null;
    }
  })();
  return run.running;
}

const timer = globalThis as unknown as { __crmTimer?: NodeJS.Timeout };
/** Раз в час, а после ошибки — через 10 минут */
export function startCrmWorker() {
  clearInterval(timer.__crmTimer);
  const tick = async () => {
    try {
      const at = (await setting<SyncState>(SYNC))?.at;
      if (run.running || (at && Date.now() - Date.parse(at) < EVERY) || Date.now() - run.errorAt < 10 * 60 * 1000) return;
      await syncCrm();
    } catch {
      // причина уже записана в run.error и видна на странице
    }
  };
  // после обновления программы разбор товаров исправляется сразу, не дожидаясь чтения заказов
  setTimeout(() => void tidy().catch((e) => console.error("[склад] разбор товаров СРМ:", e)).then(tick), 20_000);
  timer.__crmTimer = setInterval(tick, 5 * 60 * 1000);
}

export async function crmStatus() {
  const s = await setting<SyncState>(SYNC);
  return { configured: !!ordersConfig(), running: !!run.running, error: run.error, at: s?.at ?? null, first: s?.first ?? null };
}

// ---------- что показываем ----------
/** Связь линейки, действующая в день d.date */
export const LINK_ON = sql.raw(`LEFT JOIN wh_crm_links k ON k.key = p.key AND k.since = (SELECT MAX(x.since) FROM wh_crm_links x WHERE x.key = p.key AND x.since <= d.date)`);

export interface CrmRow {
  id: string;
  name: string;
  /** товар склада; null — не связан или не ведётся */
  goodsId: string | null;
  state: "ok" | "skip" | "none";
  shipped: number;
  returned: number;
  days: { date: string; shipped: number; returned: number }[];
}
/** Сколько чего ушло и вернулось за период по дням: товары склада, а несвязанное — под названием из СРМ */
export async function crmReport(from: string, to: string) {
  const [res, totals] = await Promise.all([
    db.execute(sql`
      SELECT p.key, MIN(COALESCE(p.name, c.name, 'Товар ' || d.product_id)) AS line, d.product_id AS product, k.goods_id, g.name AS goods, k.key IS NOT NULL AS linked, d.date::text AS date, d.kind, SUM(d.qty * COALESCE(p.qty, 1))::int AS qty
      FROM wh_crm_days d LEFT JOIN wh_crm_parts p ON p.product_id = d.product_id LEFT JOIN wh_crm_products c ON c.id = d.product_id ${LINK_ON} LEFT JOIN wh_goods g ON g.id = k.goods_id
      WHERE d.date BETWEEN ${from}::date AND ${to}::date GROUP BY p.key, d.product_id, k.goods_id, g.name, k.key, d.date, d.kind`),
    db.execute(sql`SELECT (SELECT COUNT(*) FROM wh_crm_orders WHERE sent_on BETWEEN ${from}::date AND ${to}::date)::int AS sent, (SELECT COUNT(*) FROM wh_crm_orders WHERE returned_on BETWEEN ${from}::date AND ${to}::date)::int AS returned`),
  ]);
  const rows = new Map<string, CrmRow>();
  for (const r of res.rows as { key: string | null; line: string; product: number; goods_id: string | null; goods: string | null; linked: boolean; date: string; kind: "shipped" | "returned"; qty: number }[]) {
    const id = r.goods_id ?? (r.key ? `k:${r.key}` : `p:${r.product}`);
    const row = rows.get(id) ?? { id, name: r.goods ?? r.line, goodsId: r.goods_id, state: r.goods_id ? "ok" : r.linked ? "skip" : "none", shipped: 0, returned: 0, days: [] };
    let day = row.days.find((x) => x.date === r.date);
    if (!day) row.days.push((day = { date: r.date, shipped: 0, returned: 0 }));
    day[r.kind] += r.qty;
    row[r.kind] += r.qty;
    rows.set(id, row);
  }
  for (const r of rows.values()) r.days.sort((a, b) => a.date.localeCompare(b.date));
  return { rows: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, "ru")), orders: totals.rows[0] as { sent: number; returned: number } };
}

const RECENT = 30;
/** Что встретилось в заказах за месяц, а программа не знает, с какого товара склада списывать */
export async function crmUnknown() {
  const from = addDays(today(), -RECENT);
  const [lines, products] = await Promise.all([
    db.execute(sql`SELECT p.key, MIN(p.name) AS name, SUM(d.qty * p.qty)::int AS qty FROM wh_crm_days d JOIN wh_crm_parts p ON p.product_id = d.product_id ${LINK_ON}
      WHERE d.date >= ${from}::date AND d.kind = 'shipped' AND k.key IS NULL GROUP BY p.key ORDER BY 3 DESC`),
    db.execute(sql`SELECT d.product_id AS id, MIN(c.name) AS name, SUM(d.qty)::int AS qty FROM wh_crm_days d JOIN wh_crm_products c ON c.id = d.product_id
      WHERE d.date >= ${from}::date AND NOT EXISTS (SELECT 1 FROM wh_crm_parts p WHERE p.product_id = d.product_id) GROUP BY 1 ORDER BY 3 DESC`),
  ]);
  return { lines: lines.rows as { key: string; name: string; qty: number }[], products: products.rows as { id: number; name: string; qty: number }[] };
}

/** Все линейки со связями: новые записи — первыми */
export async function crmLinks() {
  const [lines, links] = await Promise.all([
    db.execute(sql`SELECT key, MIN(name) AS name, COUNT(*)::int AS kits FROM wh_crm_parts GROUP BY key`),
    db.select({ key: LINKS.key, since: LINKS.since, goodsId: LINKS.goodsId, auto: LINKS.auto, goods: schema.whGoods.name }).from(LINKS).leftJoin(schema.whGoods, eq(schema.whGoods.id, LINKS.goodsId)),
  ]);
  const by = new Map<string, typeof links>();
  for (const l of links) by.set(l.key, [...(by.get(l.key) ?? []), l]);
  return (lines.rows as { key: string; name: string; kits: number }[])
    .map((r) => ({ ...r, links: (by.get(r.key) ?? []).sort((a, b) => b.since.localeCompare(a.since)) }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
}

/** Наборы СРМ с составом: по словам из названия */
export async function findKits(words: string[], limit = 50) {
  const res = await db.execute(sql`SELECT c.id, c.name, c.manual, COALESCE(jsonb_agg(jsonb_build_object('name', p.name, 'qty', p.qty) ORDER BY p.name) FILTER (WHERE p.key IS NOT NULL), '[]') AS parts
    FROM wh_crm_products c LEFT JOIN wh_crm_parts p ON p.product_id = c.id WHERE ${words.length ? sql.join(words.map((w) => sql`LOWER(REPLACE(REPLACE(c.name, 'ё', 'е'), 'Ё', 'Е')) LIKE ${`%${w.replace(/[%_\\]/g, "\\$&")}%`}`), sql` AND `) : sql`TRUE`}
    GROUP BY c.id ORDER BY c.name LIMIT ${limit}`);
  return res.rows as { id: number; name: string; manual: boolean; parts: { name: string; qty: number }[] }[];
}
export async function getKit(id: number) {
  const [c] = await db.select().from(P).where(eq(P.id, id));
  return c ? { ...c, parts: await db.select().from(PARTS).where(eq(PARTS.productId, id)) } : null;
}
export const kitsLoaded = async () => Number((await db.execute(sql`SELECT COUNT(DISTINCT product_id) AS n FROM wh_crm_parts`)).rows[0].n);

// ---------- расход и запас ----------
const STOCK_DAYS_KEY = "whStockDays";
export const stockDays = async (tx: Q = db) => readStockDays(await setting(STOCK_DAYS_KEY, tx));
export async function saveStockDays(tx: Tx, d: StockDays, userId: string) {
  const was = await stockDays(tx);
  if (was.min === d.min && was.max === d.max) return;
  await putSetting(tx, STOCK_DAYS_KEY, d);
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: "stock-days", summary: `Склад: запас держать от ${d.min} до ${d.max} дней`, changes: { "Запас, дней": [`${was.min}–${was.max}`, `${d.min}–${d.max}`] } });
}

/** Запас: по каждому товару остаток, средний расход за 4 недели и пределы. compare — остатки списываются по заказам, их можно сравнивать с пределами */
export async function stockView() {
  const now = today();
  const [s, days, start, goods, bal, coming] = await Promise.all([setting<SyncState>(SYNC), stockDays(), crmStart(), listGoods(), balancesAt(now), comingNow()]);
  const available = s && (s.history ?? s.first);
  const month = available ? lastDays(now, WINDOW, available) : null;
  const week = month && month.days >= 2 * WEEK ? lastDays(now, WEEK, month.from) : null;
  const compare = !!month && !!start && start <= now;
  const report = month ? (await crmReport(month.from, month.to)).rows : [];
  const used = new Map(report.flatMap((r) => (r.goodsId ? [[r.goodsId, r.days] as const] : [])));
  const rows = goods.flatMap((g) => {
    const b = bal.get(g.id);
    const list = used.get(g.id) ?? [];
    const row = { g, good: b?.countedOn || b?.good ? b.good : null, defect: b?.defect ?? 0, coming: coming.get(g.id) ?? 0 };
    if (!g.isActive && !row.good && !row.defect && !row.coming && !list.length) return [];
    const avg = month ? perDay(list, month) : { shipped: 0, returned: 0, net: 0 };
    const l = limits(avg.net, days);
    const w = week && perDay(list, week).shipped;
    const known = compare && b?.countedOn ? b.good : null;
    return [{ ...row, avg, ...l, week: w, trend: w === null ? null : trend(w, avg.shipped), left: known === null ? null : daysLeft(known, avg.net), state: month ? stockState(known, avg.net, l) : null }];
  });
  const key = (r: (typeof rows)[number]) => ({ left: r.left, net: r.avg.net, good: r.good });
  return { month, days, compare, rows: rows.sort((a, b) => byUrgency(key(a), key(b))), uncounted: goods.filter((g) => g.isActive && !bal.get(g.id)?.countedOn).length, active: goods.filter((g) => g.isActive).length };
}
export type StockRow = Awaited<ReturnType<typeof stockView>>["rows"][number];

/** Движение за период. До дня начала списания заказы СРМ идут отдельно (crm): остаток они не меняют */
export async function movement(from: string, to: string) {
  const [list, s, start] = await Promise.all([turnover(from, to), setting<SyncState>(SYNC), crmStart()]);
  // раньше первого дня данные приблизительные, они только для среднего расхода
  const since = s?.first && s.first <= to ? [from, s.first].sort()[1] : null;
  const report = since ? await crmReport(since, to) : null;
  const crm = new Map<string, { shipped: number; returned: number }>();
  for (const r of report?.rows ?? []) {
    if (!r.goodsId) continue;
    const own = r.days.filter((d) => !start || d.date < start);
    crm.set(r.goodsId, { shipped: own.reduce((a, d) => a + d.shipped, 0), returned: own.reduce((a, d) => a + d.returned, 0) });
  }
  const all = (k: "shipped" | "returned") => report!.rows.reduce((a, r) => a + r[k], 0);
  const rows = list.map((r) => ({ ...r, crm: crm.get(r.g.id) ?? { shipped: 0, returned: 0 } }));
  return {
    rows: rows.sort((a, b) => b.moves.shipped + b.crm.shipped - a.moves.shipped - a.crm.shipped),
    orders: report && since ? { since, shipped: all("shipped"), returned: all("returned"), ...{ sentOrders: report.orders.sent, returnedOrders: report.orders.returned } } : null,
  };
}

/** Последние дни одного товара — под строкой в «Остатках» */
export async function goodsRecent(id: string) {
  const [h, s, start] = await Promise.all([goodsHistory(id), setting<SyncState>(SYNC), crmStart()]);
  if (!h) return null;
  const crm = s?.first
    ? ((
        await db.execute(sql`SELECT d.date::text AS date, COALESCE(SUM(d.qty * p.qty) FILTER (WHERE d.kind = 'shipped'), 0)::int AS shipped, COALESCE(SUM(d.qty * p.qty) FILTER (WHERE d.kind = 'returned'), 0)::int AS returned
          FROM wh_crm_days d JOIN wh_crm_parts p ON p.product_id = d.product_id ${LINK_ON} WHERE k.goods_id = ${id} AND d.date >= ${s.first}::date AND (${start}::date IS NULL OR d.date < ${start}::date) GROUP BY 1`)
      ).rows as { date: string; shipped: number; returned: number }[])
    : [];
  const counted = h.counts.filter((c) => c.qty !== null).map((c) => c.date).sort().pop() ?? null;
  return { lines: dayLines(ledger(h.moves, h.counts), crm), counted, crm: crm.sort((a, b) => b.date.localeCompare(a.date)) };
}

// ---------- правка ----------
/** Справочник наборов из Excel. Состав, указанный человеком, не меняется */
export async function saveKits(tx: Tx, kits: Kit[], userId: string) {
  await lock(tx);
  const was = await linesByRef(tx);
  const manual = new Set((await tx.select({ id: P.id }).from(P).where(eq(P.manual, true))).map((r) => r.id));
  const list = kits.filter((k) => !manual.has(k.id));
  for (const part of chunks(list)) {
    await tx.insert(P).values(part.map((k) => ({ id: k.id, name: k.name }))).onConflictDoUpdate({ target: P.id, set: { name: sql`excluded.name` } });
    await tx.delete(PARTS).where(inArray(PARTS.productId, part.map((k) => k.id)));
    const rows = part.flatMap((k) => (k.parts ?? []).map((p) => ({ productId: k.id, ...p })));
    if (rows.length) await tx.insert(PARTS).values(rows);
  }
  // линейка нужна и у товаров, состав которых исправил человек
  for (const part of chunks(kits)) await tx.execute(sql`UPDATE wh_crm_products c SET line = v.line FROM (VALUES ${sql.join(part.map((k) => sql`(${k.id}::int, ${k.line}::text)`), sql`, `)}) v(id, line) WHERE c.id = v.id AND c.line IS DISTINCT FROM v.line`);
  await autoLink(tx);
  const lined = await fillLines(tx, { was });
  const unclear = list.filter((k) => !k.parts).length;
  await logActivity(tx, { userId, action: "import", entityType: "warehouse", entityId: "crm-kits", summary: `Склад: справочник наборов из Excel, товаров: ${list.length}${unclear ? `, без состава: ${unclear}` : ""}${lined ? `, линейка проставлена у товаров склада: ${lined}` : ""}` });
  return { total: list.length, unclear, lined, kept: kits.length - list.length };
}

async function goodsName(tx: Tx, id: string) {
  const [g] = await tx.select().from(schema.whGoods).where(eq(schema.whGoods.id, id));
  if (!g) throw new UserError("Товар не найден в списке склада");
  return g.name;
}
const sinceText = (d: string) => (d === ALWAYS ? "всегда" : `с ${fmtDate(d)}`);

/** Линейка → товар склада с указанного дня; goodsId null — «не вести» */
export async function saveLink(tx: Tx, key: string, goodsId: string | null, since: string, userId: string) {
  await lock(tx);
  const [line] = await tx.select({ name: PARTS.name }).from(PARTS).where(eq(PARTS.key, key)).limit(1);
  if (!line) throw new UserError("Товар не найден: обновите страницу");
  if (!isDate(since)) throw new UserError("Укажите день");
  const name = goodsId ? await goodsName(tx, goodsId) : "не вести";
  await tx.insert(LINKS).values({ key, since, goodsId, auto: false }).onConflictDoUpdate({ target: [LINKS.key, LINKS.since], set: { goodsId, auto: false } });
  if (goodsId) await fillLines(tx, { only: [goodsId] });
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: "crm-links", summary: `Склад: «${line.name}» из СРМ — ${goodsId ? `списывать с «${name}»` : name}, ${sinceText(since)}` });
  return { line: line.name, name };
}
export async function removeLink(tx: Tx, key: string, since: string, userId: string) {
  await lock(tx);
  const [gone] = await tx.delete(LINKS).where(sql`${LINKS.key} = ${key} AND ${LINKS.since} = ${since}::date`).returning();
  if (!gone) throw new UserError("Эту связь уже убрали: обновите страницу");
  await logActivity(tx, { userId, action: "delete", entityType: "warehouse", entityId: "crm-links", summary: `Склад: убрана связь товара СРМ «${key}», действовала ${sinceText(since)}` });
}

/** Состав набора вручную; пустой список — «не вести» */
/** Товара из СРМ ещё нет в списке склада: заводим под тем же названием. from — линейка (key) или товар СРМ (id) */
export async function addFromCrm(tx: Tx, from: { key: string } | { id: number }, userId: string): Promise<string> {
  await lock(tx);
  const [row] = "key" in from ? await tx.select({ name: PARTS.name }).from(PARTS).where(eq(PARTS.key, from.key)).limit(1) : await tx.select({ name: P.name }).from(P).where(eq(P.id, from.id));
  const name = row?.name.replace(/\s+/g, " ").trim().slice(0, 300);
  if (!name) throw new UserError("Товар не найден: обновите страницу");
  const [g] = await addGoods(tx, [{ name }], userId);
  if (!g) throw new UserError(`«${name}» уже есть в списке товаров. Выберите его в поле, а если там его нет — он скрыт, верните его в «Списке товаров»`);
  await logActivity(tx, { userId, action: "create", entityType: "warehouse", entityId: g.id, summary: `Склад: добавлен товар ${name}` });
  return g.id;
}

export async function saveKit(tx: Tx, id: number, parts: { goodsId: string; qty: number }[], userId: string) {
  await lock(tx);
  const [c] = await tx.select().from(P).where(eq(P.id, id));
  if (!c) throw new UserError("Набор не найден: обновите страницу");
  const rows: { productId: number; key: string; name: string; qty: number }[] = [];
  const text: string[] = [];
  for (const p of parts) {
    const name = await goodsName(tx, p.goodsId);
    // линейка, которая сейчас списывается с этого товара; нет такой — заводим по названию товара
    const mine = (await tx.execute(sql`SELECT k.key, (SELECT MIN(x.name) FROM wh_crm_parts x WHERE x.key = k.key) AS name FROM wh_crm_links k WHERE k.goods_id = ${p.goodsId} AND k.since = (SELECT MAX(x.since) FROM wh_crm_links x WHERE x.key = k.key AND x.since <= ${today()}::date) ORDER BY k.key = ${lineKey(name)} DESC, k.key LIMIT 1`)).rows[0] as { key: string; name: string | null } | undefined;
    let key = mine?.key;
    if (!key) {
      const [busy] = await tx.select().from(LINKS).where(eq(LINKS.key, lineKey(name))).limit(1);
      key = busy || !lineKey(name) ? `${lineKey(name)} ${p.goodsId.slice(0, 8)}` : lineKey(name);
      await tx.insert(LINKS).values({ key, since: ALWAYS, goodsId: p.goodsId, auto: false });
    }
    if (rows.some((r) => r.key === key)) throw new UserError("Один и тот же товар указан дважды");
    rows.push({ productId: id, key, name: mine?.name ?? name, qty: p.qty });
    text.push(`${name} × ${p.qty}`);
  }
  if (!parts.length) {
    const key = `не вести ${id}`;
    rows.push({ productId: id, key, name: c.name, qty: 1 });
    await tx.insert(LINKS).values({ key, since: ALWAYS, goodsId: null, auto: false }).onConflictDoNothing();
  }
  await tx.delete(PARTS).where(eq(PARTS.productId, id));
  await tx.insert(PARTS).values(rows);
  await tx.update(P).set({ manual: true }).where(eq(P.id, id));
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: "crm-kits", summary: `Склад: состав «${c.name}» из СРМ — ${text.join(" + ") || "не вести"}` });
  return { name: c.name, text: text.join(" + ") };
}

/** День, с которого остатки меняются по заказам СРМ. null — выключить */
export async function setCrmStart(tx: Tx, day: string | null, userId: string, force: boolean): Promise<{ ask: string } | { ok: string }> {
  await lockGoods(tx);
  const was = await crmStart(tx);
  if (!day) {
    if (!was) throw new UserError("Списание уже выключено: обновите страницу");
    if (!force) return { ask: `Всё, что списано и возвращено по заказам СРМ с ${fmtDate(was)}, уйдёт из остатков. «Отправлено» и «Возвраты» снова придётся вносить вручную.\n\nВыключить?` };
    await tx.delete(schema.settings).where(eq(schema.settings.key, CRM_START));
    await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: "crm-start", summary: "Склад: списание по заказам СРМ выключено", changes: { "Списание с": [was, null] } });
    return { ok: "Списание по заказам СРМ выключено" };
  }
  const now = today();
  if (!isDate(day)) throw new UserError("Укажите день");
  if (day === was) return { ok: "Этот день уже стоит" };
  if (day > addDays(now, 31)) throw new UserError("Выберите день не позже чем через месяц");
  const first = (await setting<SyncState>(SYNC, tx))?.first;
  if (!first) throw new UserError("Данных из СРМ ещё нет: сначала обновите их");
  if (day < first) throw new UserError(`Данные из СРМ есть только с ${fmtDate(first)}. Выберите этот день или позже`);
  const byHand = (await tx.execute(sql`SELECT date::text AS date, COUNT(*)::int AS n FROM wh_goods_moves WHERE kind IN ('shipped', 'returned') AND date >= ${day}::date GROUP BY 1 ORDER BY 1`)).rows as { date: string; n: number }[];
  if (byHand.length) throw new UserError(`«Отправлено» и «Возвраты» уже внесены вручную: ${byHand.slice(0, 5).map((d) => fmtDate(d.date)).join(", ")}${byHand.length > 5 ? ` и ещё ${byHand.length - 5} дн.` : ""}. Иначе товар посчитается дважды: очистите их в «Внести за день» или выберите день позже`);
  if (!force) {
    const [bal, goods, un] = await Promise.all([balancesAt(addDays(day, -1), tx), listGoods(tx), crmUnknown()]);
    const old = goods.filter((x) => x.isActive && bal.get(x.id)?.countedOn !== addDays(day, -1));
    const ask = [
      `С ${fmtDate(day)} остатки будут меняться по заказам СРМ. «Отправлено» и «Возвраты» с этого дня вручную не вносят.`,
      old.length ? `Нет пересчёта на конец ${fmtDate(addDays(day, -1))}: ${old.length} из ${goods.filter((x) => x.isActive).length} товаров. У них остаток пойдёт от прошлого пересчёта и может быть неверным.` : "",
      un.lines.length + un.products.length ? `Программа ещё не узнаёт товаров: ${un.lines.length + un.products.length}. Их отправки в остаток не попадут, пока вы их не свяжете.` : "",
    ].filter(Boolean);
    return { ask: `${ask.join("\n\n")}\n\nНачать списывать?` };
  }
  await putSetting(tx, CRM_START, day);
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: "crm-start", summary: `Склад: остатки списываются по заказам СРМ с ${fmtDate(day)}`, changes: { "Списание с": [was, day] } });
  return { ok: `Готово: остатки меняются по заказам СРМ с ${fmtDate(day)}` };
}
