import "server-only";
import { cache } from "react";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { logActivity } from "@/lib/audit";
import { normKey } from "@/lib/normalize";
import { buildPlan, DEFAULT_NORMS, type CalcRow, type Norms } from "@/lib/stock/calc";
import { FAKE_STOCK, guessBox, guessWarehouse, warehouseShort } from "@/lib/stock/refs";
import type { StockReport } from "@/lib/stock/report";
import { ITEM_STATS } from "./orders";

export const NORMS_KEY = "stockNorms";

export async function loadNorms(): Promise<Norms> {
  const [r] = await db.select().from(schema.settings).where(eq(schema.settings.key, NORMS_KEY));
  const v = (r?.value ?? {}) as Partial<Norms>;
  return { store: { ...DEFAULT_NORMS.store, ...v.store }, buy: { ...DEFAULT_NORMS.buy, ...v.buy } };
}

/**
 * Сохраняет отчёт об остатках. Источник не важен: сейчас файл, позже — API.
 * Новые склады и товары заводятся сами: ХАБ, количество в коробке и связь с «Закупками» подставляются по названию.
 */
export async function ingestReport(report: StockReport, meta: { source: "file" | "api"; fileName: string | null; userId: string | null }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stock_ingest'))`);
    const names = new Map(report.warehouses.map((w) => [normKey(w.name), w.name]));
    const newW = names.size
      ? await tx
          .insert(schema.stockWarehouses)
          .values([...names].map(([key, name]) => ({ key, name, shortName: warehouseShort(name), kind: guessWarehouse(name).kind })))
          .onConflictDoNothing()
          .returning()
      : [];
    const allW = await tx.select().from(schema.stockWarehouses);
    const wId = new Map(allW.map((w) => [w.key, w.id]));
    for (const w of newW) {
      const hub = guessWarehouse(w.name).hub;
      const parent = hub ? allW.find((x) => x.kind === "HUB" && normKey(x.shortName) === normKey(hub)) : undefined;
      if (parent) await tx.update(schema.stockWarehouses).set({ parentId: parent.id }).where(eq(schema.stockWarehouses.id, w.id));
    }

    const items = new Map<string, { name: string; fake: boolean }>();
    for (const w of report.warehouses)
      for (const i of w.items) {
        const k = normKey(i.name);
        const e = items.get(k) ?? { name: i.name, fake: false };
        if (i.qty >= FAKE_STOCK) e.fake = true;
        items.set(k, e);
      }
    const known = new Set((await tx.select({ key: schema.stockProducts.key }).from(schema.stockProducts)).map((p) => p.key));
    const fresh = [...items].filter(([k]) => !known.has(k));
    if (fresh.length) {
      const purchase = await tx
        .select({ id: schema.products.id, key: schema.products.key })
        .from(schema.products)
        .where(and(isNull(schema.products.mergedIntoId), inArray(schema.products.key, fresh.map(([k]) => k))));
      const byKey = new Map(purchase.map((p) => [p.key, p.id]));
      await tx.insert(schema.stockProducts).values(fresh.map(([key, p]) => ({ key, name: p.name, boxQty: guessBox(p.name), isIgnored: p.fake, productId: byKey.get(key) ?? null })));
    }
    const pId = new Map((await tx.select({ id: schema.stockProducts.id, key: schema.stockProducts.key }).from(schema.stockProducts)).map((p) => [p.key, p.id]));

    const [snap] = await tx.insert(schema.stockSnapshots).values({ source: meta.source, fileName: meta.fileName, salesDays: report.salesDays, createdById: meta.userId }).returning();
    const rows = new Map<string, typeof schema.stockRows.$inferInsert>();
    for (const w of report.warehouses)
      for (const i of w.items) {
        const warehouseId = wId.get(normKey(w.name))!;
        const productId = pId.get(normKey(i.name))!;
        rows.set(`${warehouseId}|${productId}`, {
          snapshotId: snap.id, warehouseId, productId, qty: String(i.qty), inTransit: String(i.inTransit), packed: String(i.packed),
          returns: String(i.returns), returnsForecast: String(i.returnsForecast), avgDaily: i.avgDaily.toFixed(4),
        });
      }
    const list = [...rows.values()];
    for (let i = 0; i < list.length; i += 2000) await tx.insert(schema.stockRows).values(list.slice(i, i + 2000));
    await logActivity(tx, { userId: meta.userId, action: "import", entityType: "stock", entityId: snap.id, summary: `Загружен отчёт об остатках${meta.fileName ? ` «${meta.fileName}»` : ""}: складов ${report.warehouses.length}, товаров ${items.size}` });
    return { id: snap.id, warehouses: report.warehouses.length, products: items.size, newWarehouses: newW.length, newProducts: fresh.length, ignored: fresh.filter(([, p]) => p.fake).length };
  });
}

const n = (v: string | null) => (v === null ? null : Number(v));

/** Последний отчёт и всё, что по нему посчитано. Итоги не хранятся — считаются при каждом открытии */
export const loadStock = cache(async () => {
  const [snapshot] = await db
    .select({ id: schema.stockSnapshots.id, createdAt: schema.stockSnapshots.createdAt, fileName: schema.stockSnapshots.fileName, salesDays: schema.stockSnapshots.salesDays, by: schema.users.name })
    .from(schema.stockSnapshots)
    .leftJoin(schema.users, eq(schema.users.id, schema.stockSnapshots.createdById))
    .where(isNull(schema.stockSnapshots.deletedAt))
    .orderBy(desc(schema.stockSnapshots.createdAt))
    .limit(1);
  if (!snapshot) return null;
  const [allWarehouses, allProducts, raw, norms, orderedRes] = await Promise.all([
    db.select().from(schema.stockWarehouses).orderBy(schema.stockWarehouses.shortName),
    db.select().from(schema.stockProducts).orderBy(schema.stockProducts.name),
    db.select().from(schema.stockRows).where(eq(schema.stockRows.snapshotId, snapshot.id)),
    loadNorms(),
    // заказано у поставщиков и ещё не привезли
    db.execute(sql`
      WITH ${ITEM_STATS}
      SELECT s.product_id, SUM(GREATEST(s.qty - s.delivered, 0)) AS qty
      FROM item_stats s JOIN purchase_orders o ON o.id = s.order_id
      WHERE o.deleted_at IS NULL AND o.status NOT IN ('DRAFT', 'CANCELLED', 'DELIVERED') AND NOT s.is_closed
        AND s.product_id IN (SELECT product_id FROM stock_products WHERE product_id IS NOT NULL)
      GROUP BY s.product_id`),
  ]);
  const ordered = new Map((orderedRes.rows as { product_id: string; qty: string }[]).map((r) => [r.product_id, Number(r.qty)]));
  const warehouses = allWarehouses.filter((w) => !w.isIgnored).map((w) => ({ id: w.id, name: w.shortName, kind: w.kind, parentId: w.parentId, min: n(w.minWeeks), target: n(w.targetWeeks) }));
  const products = allProducts.filter((p) => !p.isIgnored).map((p) => ({ id: p.id, name: p.name, boxQty: p.boxQty, min: n(p.minWeeks), target: n(p.targetWeeks), ordered: p.productId ? (ordered.get(p.productId) ?? 0) : 0, linked: !!p.productId }));
  const okW = new Set(warehouses.map((w) => w.id));
  const okP = new Set(products.map((p) => p.id));
  const rows: (CalcRow & { packed: number })[] = raw
    .filter((r) => okW.has(r.warehouseId) && okP.has(r.productId))
    .map((r) => ({ warehouseId: r.warehouseId, productId: r.productId, qty: Number(r.qty), inTransit: Number(r.inTransit), packed: Number(r.packed), avgDaily: Number(r.avgDaily) }));
  return { snapshot, warehouses, products, rows, norms, plan: buildPlan(rows, warehouses, products, norms) };
});
export type StockData = NonNullable<Awaited<ReturnType<typeof loadStock>>>;

/** Заявки с ХАБов на склады: по ХАБам, внутри — по складам */
export function hubShipmentsInOrder(d: StockData) {
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const P = new Map(d.products.map((p) => [p.id, p]));
  return d.plan.fromHubs
    .map((s) => ({ ...s, warehouse: W.get(s.warehouseId)!, hub: W.get(s.hubId)!, lines: [...s.lines].sort((a, b) => P.get(a.productId)!.name.localeCompare(P.get(b.productId)!.name, "ru")) }))
    .sort((a, b) => a.hub.name.localeCompare(b.hub.name, "ru") || a.warehouse.name.localeCompare(b.warehouse.name, "ru"));
}

/** Получатели заявок по порядку: ХАБы, затем склады, которые снабжает РЦ напрямую */
export function shipmentsInOrder(d: StockData) {
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const P = new Map(d.products.map((p) => [p.id, p]));
  return d.plan.shipments
    .map((s) => ({ ...s, warehouse: W.get(s.warehouseId)!, lines: [...s.lines].sort((a, b) => P.get(a.productId)!.name.localeCompare(P.get(b.productId)!.name, "ru")) }))
    .sort((a, b) => Number(b.warehouse.kind === "HUB") - Number(a.warehouse.kind === "HUB") || a.warehouse.name.localeCompare(b.warehouse.name, "ru"));
}
