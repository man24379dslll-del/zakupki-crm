import "server-only";
import { aliasedTable, and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { normKey } from "@/lib/normalize";
import { callAll, StockApiError } from "@/lib/stock/api";
import { FAKE_STOCK } from "@/lib/stock/refs";
import type { CountLine, CountStatus, Regrade } from "@/lib/stock/count";
import { contactPerson } from "@/lib/stock/invoice";
import { stockApiConfig } from "./stock";
import { allProductsAvg } from "./prices";

const UUID = /^[0-9a-f-]{36}$/;
const n = (v: string | number | null) => (v === null ? null : Number(v));

/** Кто может вносить пересчёт: тот, кто назначает (stock.edit), или сам ответственный с правом пересчёта */
export const canWork = (u: SessionUser, c: { responsibleId: string | null }) => can(u, PERMS.stockEdit) || (can(u, PERMS.stockCount) && c.responsibleId === u.id);
export const ACTIVE: CountStatus[] = ["PLANNED", "COUNTING", "RECOUNT", "REVIEW"];

const resp = aliasedTable(schema.users, "resp");
const appr = aliasedTable(schema.users, "appr");
const author = aliasedTable(schema.users, "author");

export async function listCounts(u: SessionUser) {
  const own = !can(u, PERMS.stockEdit);
  return db
    .select({
      id: schema.stockCounts.id,
      number: schema.stockCounts.number,
      plannedDate: schema.stockCounts.plannedDate,
      status: schema.stockCounts.status,
      warehouse: schema.stockWarehouses.shortName,
      responsible: sql<string | null>`COALESCE(${resp.name}, ${schema.stockCounts.responsibleName})`,
      startedAt: schema.stockCounts.startedAt,
      approvedAt: schema.stockCounts.approvedAt,
    })
    .from(schema.stockCounts)
    .innerJoin(schema.stockWarehouses, eq(schema.stockWarehouses.id, schema.stockCounts.warehouseId))
    .leftJoin(resp, eq(resp.id, schema.stockCounts.responsibleId))
    .where(and(isNull(schema.stockCounts.deletedAt), own ? eq(schema.stockCounts.responsibleId, u.id) : undefined))
    .orderBy(desc(schema.stockCounts.plannedDate), desc(schema.stockCounts.number));
}

export async function getCount(id: string) {
  if (!UUID.test(id)) return null;
  const [c] = await db
    .select({
      c: schema.stockCounts,
      warehouse: schema.stockWarehouses.shortName,
      warehouseName: schema.stockWarehouses.name,
      warehouseKey: schema.stockWarehouses.key,
      responsibleUser: resp.name,
      approvedBy: appr.name,
      author: author.name,
    })
    .from(schema.stockCounts)
    .innerJoin(schema.stockWarehouses, eq(schema.stockWarehouses.id, schema.stockCounts.warehouseId))
    .leftJoin(resp, eq(resp.id, schema.stockCounts.responsibleId))
    .leftJoin(appr, eq(appr.id, schema.stockCounts.approvedById))
    .leftJoin(author, eq(author.id, schema.stockCounts.createdById))
    .where(eq(schema.stockCounts.id, id));
  if (!c) return null;
  const [raw, regs] = await Promise.all([
    db.select().from(schema.stockCountLines).where(eq(schema.stockCountLines.countId, id)).orderBy(asc(schema.stockCountLines.sortOrder)),
    db.select().from(schema.stockCountRegrades).where(eq(schema.stockCountRegrades.countId, id)).orderBy(asc(schema.stockCountRegrades.createdAt)),
  ]);
  const lines: (CountLine & { productId: string | null })[] = raw.map((l) => ({
    id: l.id,
    productId: l.productId,
    name: l.name,
    book: Number(l.bookQty),
    cost: n(l.cost),
    counted: n(l.counted),
    recounted: n(l.recounted),
    defect: Number(l.defect),
    isExtra: l.isExtra,
    reason: l.reason,
  }));
  const regrades: Regrade[] = regs.map((g) => ({ id: g.id, shortLineId: g.shortLineId, surplusLineId: g.surplusLineId, qty: Number(g.qty) }));
  const [writeoff] = await db
    .select({ id: schema.stockWriteoffs.id, number: schema.stockWriteoffs.number })
    .from(schema.stockWriteoffs)
    .where(and(eq(schema.stockWriteoffs.countId, id), isNull(schema.stockWriteoffs.deletedAt)));
  return {
    ...c.c,
    warehouse: c.warehouse,
    warehouseName: c.warehouseName,
    warehouseKey: c.warehouseKey,
    responsible: c.responsibleUser ?? c.c.responsibleName,
    approvedBy: c.approvedBy,
    author: c.author,
    lines,
    regrades,
    writeoff: writeoff ?? null,
  };
}
export type CountData = NonNullable<Awaited<ReturnType<typeof getCount>>>;

/** Строки для повторного пересчёта: первый счёт не сошёлся с учётом */
export const recountIds = (c: CountData) => new Set(c.lines.filter((l) => l.counted !== null && l.counted !== l.book).map((l) => l.id));

/** Сотрудники, которых можно назначить ответственными: с правом пересчёта или назначения */
export async function countPeople() {
  const rows = await db
    .select({ id: schema.users.id, name: schema.users.name, position: schema.users.position })
    .from(schema.users)
    .innerJoin(schema.roles, eq(schema.roles.id, schema.users.roleId))
    .where(
      and(
        eq(schema.users.isActive, true),
        isNull(schema.users.deletedAt),
        sql`(${schema.users.extraPermissions} && ARRAY['stock.count','stock.edit']::text[] OR (${schema.roles.permissions} && ARRAY['stock.count','stock.edit']::text[] AND NOT ${schema.users.revokedPermissions} @> ARRAY['stock.count','stock.edit']::text[]))`,
      ),
    )
    .orderBy(asc(schema.users.name));
  return rows;
}

/**
 * Себестоимость из закупок: средневзвешенная цена поставок за 6 месяцев (как в карточке товара),
 * нет поставок за это время — цена последней поставки. Товар остатков связан с товаром закупок
 * в «Товары и коробки», иначе — по совпадению названия. Ключ — ключ товара остатков.
 */
export async function purchaseCosts(): Promise<Map<string, number>> {
  const goods = await db.select({ key: schema.stockProducts.key, productId: schema.stockProducts.productId }).from(schema.stockProducts).where(eq(schema.stockProducts.isIgnored, false));
  const out = new Map<string, number>();
  if (!goods.length) return out;
  const byKey = await db.execute(
    sql`SELECT id, key FROM products WHERE merged_into_id IS NULL AND key IN (${sql.join(
      goods.map((g) => sql`${g.key}`),
      sql`, `,
    )})`,
  );
  const keyId = new Map((byKey.rows as { id: string; key: string }[]).map((r) => [r.key, r.id]));
  const link = new Map(goods.map((g) => [g.key, g.productId ?? keyId.get(g.key) ?? null]));
  const ids = [...new Set([...link.values()].filter((x): x is string => !!x))];
  if (!ids.length) return out;
  const [{ map: avg }, last] = await Promise.all([
    allProductsAvg(6),
    db.execute(sql`
      SELECT DISTINCT ON (di.product_id) di.product_id, COALESCE(di.price, poi.price) AS price
      FROM delivery_items di
      JOIN deliveries d ON d.id = di.delivery_id AND d.deleted_at IS NULL
      JOIN purchase_order_items poi ON poi.id = di.order_item_id
      JOIN purchase_orders o ON o.id = poi.order_id AND o.deleted_at IS NULL AND o.status <> 'CANCELLED'
      WHERE di.product_id IN (${sql.join(
        ids.map((x) => sql`${x}`),
        sql`, `,
      )}) AND di.exclude_from_price = false AND COALESCE(di.price, poi.price) IS NOT NULL AND di.qty > 0
      ORDER BY di.product_id, d.date DESC`),
  ]);
  const lastBy = new Map((last.rows as { product_id: string; price: string }[]).map((r) => [r.product_id, Number(r.price)]));
  for (const [key, pid] of link) {
    if (!pid) continue;
    const c = avg.get(pid)?.avg ?? lastBy.get(pid) ?? null;
    if (c !== null && c > 0) out.set(key, Math.round(c * 10000) / 10000);
  }
  return out;
}

/** Цена за штуку из последних перемещений СРМ — запасной вариант, когда в остатках себестоимость нулевая. 10 минут в памяти */
const g = globalThis as unknown as { __trCost?: { at: number; map: Map<string, number> } };
export async function transferCosts(): Promise<Map<string, number>> {
  if (g.__trCost && Date.now() - g.__trCost.at < 10 * 60 * 1000) return g.__trCost.map;
  const cfg = stockApiConfig();
  if (!cfg) return new Map();
  const from = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
  const rows = await callAll<{ date_add: string; products?: { name_product_stock: string; cost_product: number | string | null }[] }>(
    "stock_transfers",
    { with_products: true, date_from: from, date_to: crmTime(new Date()).slice(0, 10) },
    cfg,
  ).catch(() => []);
  rows.sort((a, b) => a.date_add.localeCompare(b.date_add));
  const map = new Map<string, number>();
  for (const d of rows)
    for (const p of d.products ?? []) {
      const c = Number(p.cost_product);
      if (c > 0) map.set(normKey(p.name_product_stock), Math.round(c * 10000) / 10000);
    }
  g.__trCost = { at: Date.now(), map };
  return map;
}

type ApiBal = { name_store: string; name_product_stock: string; balance: number | string; balance_cost?: number | string | null };

/** Учётный остаток склада из СРМ прямо сейчас и себестоимость за штуку (своя по складу, иначе средняя по всем складам) */
export async function bookFromApi(warehouseKey: string) {
  const cfg = stockApiConfig();
  if (!cfg) throw new StockApiError("Подключение к СРМ не настроено: на сервере не задан ключ доступа STOCK_MCP_TOKEN");
  const [all, tr, buy] = await Promise.all([callAll<ApiBal>("stock_balance", { group_by: "store_product" }, cfg), transferCosts(), purchaseCosts()]);
  const qty = new Map<string, number>();
  const own = new Map<string, number>();
  const sum = new Map<string, { q: number; c: number }>();
  let found = false;
  for (const r of all) {
    const k = normKey(r.name_product_stock);
    const b = Number(r.balance) || 0;
    const c = Number(r.balance_cost);
    if (b > 0 && Number.isFinite(c) && c > 0 && b < FAKE_STOCK) {
      const e = sum.get(k) ?? { q: 0, c: 0 };
      e.q += b;
      e.c += c;
      sum.set(k, e);
    }
    if (normKey(r.name_store) !== warehouseKey) continue;
    found = true;
    qty.set(k, (qty.get(k) ?? 0) + b);
    if (b > 0 && Number.isFinite(c) && c > 0) own.set(k, c / b);
  }
  if (!found) throw new StockApiError("В СРМ не найден этот склад или на нём нет ни одного товара. Проверьте название склада в «Нормы и склады»");
  // себестоимость: из закупок → по складу в СРМ → средняя в СРМ → из перемещений СРМ
  const cost = (k: string) => {
    const b = buy.get(k);
    if (b) return b;
    const o = own.get(k);
    if (o) return Math.round(o * 10000) / 10000;
    const s = sum.get(k);
    return s && s.q ? Math.round((s.c / s.q) * 10000) / 10000 : (tr.get(k) ?? null);
  };
  return { qty, cost };
}

/** Время СРМ (московское) строкой «YYYY-MM-DD HH:mm:ss» — так пишет журнал движений */
export function crmTime(d: Date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

/** Движения по складу в СРМ, пока шёл пересчёт (отгрузки не остановили): сколько записей и по каким товарам */
export async function movesSince(warehouseKey: string, from: Date): Promise<{ count: number; products: { name: string; qty: number }[] } | null> {
  const cfg = stockApiConfig();
  if (!cfg) return null;
  const start = crmTime(from);
  const rows = await callAll<{ date_add: string; name_store: string; name_product_stock: string; direction: string; quantity: number | string; balance_end: number | string }>(
    "stock_movements_search",
    { date_from: start.slice(0, 10), date_to: crmTime(new Date()).slice(0, 10) },
    cfg,
  );
  const mine = rows.filter((r) => normKey(r.name_store) === warehouseKey && r.date_add >= start && Number(r.balance_end) < FAKE_STOCK);
  const by = new Map<string, number>();
  for (const r of mine) by.set(r.name_product_stock, (by.get(r.name_product_stock) ?? 0) + Number(r.quantity) * (r.direction === "income" ? 1 : -1));
  return {
    count: mine.length,
    products: [...by]
      .map(([name, qty]) => ({ name, qty }))
      .sort((a, b) => Math.abs(b.qty) - Math.abs(a.qty))
      .slice(0, 30),
  };
}

/** Напоминание ответственному накануне и в день инвентаризации (один раз) */
export async function ensureCountReminders() {
  await db.execute(sql`
    WITH due AS (
      UPDATE stock_counts c SET reminded_at = now()
      WHERE c.deleted_at IS NULL AND c.status = 'PLANNED' AND c.reminded_at IS NULL AND c.responsible_id IS NOT NULL
        AND c.planned_date <= (now() AT TIME ZONE 'Europe/Moscow')::date + 1
      RETURNING c.id, c.number, c.planned_date, c.responsible_id, c.warehouse_id
    )
    INSERT INTO notifications (user_id, type, title, body, link)
    SELECT due.responsible_id, 'stock_count',
      CASE WHEN due.planned_date <= (now() AT TIME ZONE 'Europe/Moscow')::date THEN 'Сегодня инвентаризация' ELSE 'Завтра инвентаризация' END,
      w.short_name || ': инвентаризация № ' || due.number || ' на ' || to_char(due.planned_date, 'DD.MM.YYYY') || '. Перед началом остановите отгрузки со склада.',
      '/stock/counts/' || due.id
    FROM due JOIN stock_warehouses w ON w.id = due.warehouse_id`);
}

// ---------- акты списания ----------
export async function listWriteoffs() {
  return db
    .select({
      id: schema.stockWriteoffs.id,
      number: schema.stockWriteoffs.number,
      date: schema.stockWriteoffs.date,
      status: schema.stockWriteoffs.status,
      warehouse: schema.stockWarehouses.shortName,
      countNumber: schema.stockCounts.number,
      deletedAt: schema.stockWriteoffs.deletedAt,
      qty: sql<string>`(SELECT COALESCE(SUM(qty), 0) FROM stock_writeoff_items i WHERE i.writeoff_id = ${schema.stockWriteoffs.id})`,
      sum: sql<string>`(SELECT COALESCE(SUM(qty * cost), 0) FROM stock_writeoff_items i WHERE i.writeoff_id = ${schema.stockWriteoffs.id})`,
    })
    .from(schema.stockWriteoffs)
    .innerJoin(schema.stockWarehouses, eq(schema.stockWarehouses.id, schema.stockWriteoffs.warehouseId))
    .leftJoin(schema.stockCounts, eq(schema.stockCounts.id, schema.stockWriteoffs.countId))
    .orderBy(desc(schema.stockWriteoffs.date), desc(schema.stockWriteoffs.number));
}

export async function getWriteoff(id: string) {
  if (!UUID.test(id)) return null;
  const [w] = await db
    .select({
      w: schema.stockWriteoffs,
      warehouse: schema.stockWarehouses.shortName,
      warehouseName: schema.stockWarehouses.name,
      le: schema.legalEntities.name,
      leShort: schema.legalEntities.shortName,
      inn: schema.legalEntities.inn,
      approvedBy: appr.name,
      author: author.name,
      countNumber: schema.stockCounts.number,
    })
    .from(schema.stockWriteoffs)
    .innerJoin(schema.stockWarehouses, eq(schema.stockWarehouses.id, schema.stockWriteoffs.warehouseId))
    .leftJoin(schema.legalEntities, eq(schema.legalEntities.id, schema.stockWriteoffs.legalEntityId))
    .leftJoin(appr, eq(appr.id, schema.stockWriteoffs.approvedById))
    .leftJoin(author, eq(author.id, schema.stockWriteoffs.createdById))
    .leftJoin(schema.stockCounts, eq(schema.stockCounts.id, schema.stockWriteoffs.countId))
    .where(eq(schema.stockWriteoffs.id, id));
  if (!w) return null;
  const items = (await db.select().from(schema.stockWriteoffItems).where(eq(schema.stockWriteoffItems.writeoffId, id)).orderBy(asc(schema.stockWriteoffItems.sortOrder))).map((i) => ({
    ...i,
    qty: Number(i.qty),
    cost: n(i.cost),
  }));
  return { ...w.w, warehouse: w.warehouse, warehouseName: w.warehouseName, organization: w.le, organizationShort: w.leShort, inn: w.inn, approvedBy: w.approvedBy, author: w.author, countNumber: w.countNumber, items };
}
export type WriteoffData = NonNullable<Awaited<ReturnType<typeof getWriteoff>>>;

/** Себестоимость за штуку по товарам — средняя по всем складам (для актов, созданных вручную) */
export async function costsFromApi(): Promise<Map<string, number>> {
  const cfg = stockApiConfig();
  const [rows, tr, buy] = await Promise.all([
    cfg ? callAll<{ name_product_stock: string; balance: number | string; balance_cost?: number | string | null }>("stock_balance", { group_by: "product" }, cfg).catch(() => []) : [],
    transferCosts(),
    purchaseCosts(),
  ]);
  // приоритет: закупки → остатки СРМ → перемещения СРМ
  const out = new Map<string, number>(tr);
  for (const r of rows) {
    const b = Number(r.balance);
    const c = Number(r.balance_cost);
    if (b > 0 && b < FAKE_STOCK && c > 0) out.set(normKey(r.name_product_stock), Math.round((c / b) * 10000) / 10000);
  }
  for (const [k, c] of buy) out.set(k, c);
  return out;
}

/** Товары для списков: без газет и купонов */
export const stockGoods = () =>
  db
    .select({ id: schema.stockProducts.id, name: schema.stockProducts.name, key: schema.stockProducts.key })
    .from(schema.stockProducts)
    .where(eq(schema.stockProducts.isIgnored, false))
    .orderBy(asc(schema.stockProducts.name));

/** Ответственные по складам — ФИО получателя из «Кому и от кого», у которого указан этот склад */
export async function warehousePeople(): Promise<Map<string, string>> {
  const rows = await db
    .select({ warehouseId: schema.stockContacts.warehouseId, details: schema.stockContacts.details })
    .from(schema.stockContacts)
    .where(and(eq(schema.stockContacts.isActive, true), sql`${schema.stockContacts.warehouseId} IS NOT NULL`))
    .orderBy(asc(schema.stockContacts.name));
  const out = new Map<string, string>();
  for (const r of rows) {
    const p = contactPerson(r.details);
    if (p && r.warehouseId && !out.has(r.warehouseId)) out.set(r.warehouseId, p);
  }
  return out;
}

export const activeWarehouses = () =>
  db
    .select({ id: schema.stockWarehouses.id, name: schema.stockWarehouses.shortName, kind: schema.stockWarehouses.kind, key: schema.stockWarehouses.key })
    .from(schema.stockWarehouses)
    .where(eq(schema.stockWarehouses.isIgnored, false))
    .orderBy(asc(schema.stockWarehouses.shortName));
