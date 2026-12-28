import "server-only";
import { cache } from "react";
import { and, desc, eq, inArray, isNull, notInArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity, notify } from "@/lib/audit";
import { normKey } from "@/lib/normalize";
import { buildPlan, DEFAULT_NORMS, type CalcRow, type Norms } from "@/lib/stock/calc";
import { today } from "@/lib/format";
import { DEFAULT_API_URL, fetchBuyout, fetchMovement, fetchStock, fetchStockAt, isTransitStore, shiftDate, StockApiError, type Buyout, type MoveItem, type StockReport } from "@/lib/stock/api";
import { looksPrinted, matchCards, newGoodsNotice } from "@/lib/stock/new-goods";
import { canReviewGoods, effectivePerms } from "@/lib/permissions";
import { FAKE_STOCK, guessBox, guessWarehouse, warehouseShort } from "@/lib/stock/refs";
import { ITEM_STATS } from "./orders";

export const NORMS_KEY = "stockNorms";

export async function loadNorms(): Promise<Norms> {
  const [r] = await db.select().from(schema.settings).where(eq(schema.settings.key, NORMS_KEY));
  const v = (r?.value ?? {}) as Partial<Norms>;
  return { store: { ...DEFAULT_NORMS.store, ...v.store }, buy: { ...DEFAULT_NORMS.buy, ...v.buy } };
}

/** За сколько дней брать продажи для среднего расхода; хранится рядом с нормами */
export const DEFAULT_SALES_DAYS = 14;
export async function loadSalesDays(): Promise<number> {
  const [r] = await db.select().from(schema.settings).where(eq(schema.settings.key, NORMS_KEY));
  const v = Number((r?.value as { salesDays?: number } | undefined)?.salesDays);
  return Number.isInteger(v) && v >= 1 && v <= 366 ? v : DEFAULT_SALES_DAYS;
}

/** Самый большой номер карточки СРМ, который уже видели: всё, что больше, — новые товары */
const LAST_CARD = "stockLastCard";

/** Руководители с модулем «Остатки»: им приходят новые товары */
async function goodsReviewers(tx: Tx): Promise<string[]> {
  const rows = (await tx.execute(sql`SELECT u.id, r.code, r.permissions, u.extra_permissions, u.revoked_permissions FROM users u JOIN roles r ON r.id = u.role_id WHERE u.is_active AND u.deleted_at IS NULL`)).rows as { id: string; code: string; permissions: string[]; extra_permissions: string[]; revoked_permissions: string[] }[];
  return rows.filter((x) => canReviewGoods({ role: x.code, perms: effectivePerms(x.permissions, x.extra_permissions, x.revoked_permissions) })).map((x) => x.id);
}

/**
 * Сохраняет остатки, полученные из СРМ. Новый товар ждёт подтверждения руководителя (is_new), кроме самой первой загрузки. Новые склады и товары заводятся сами: ХАБ, количество в коробке и связь с «Закупками» подставляются по названию.
 * Строки хранятся только у последних снимков: старые занимают место и не нужны (сами снимки остаются — на них ссылаются накладные).
 */
export async function ingestReport(report: StockReport, meta: { userId: string | null }) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('stock_ingest'))`);
    const names = new Map(report.warehouses.map((w) => [normKey(w.name), w.name]));
    const newW = names.size
      ? await tx
          .insert(schema.stockWarehouses)
          .values([...names].map(([key, name]) => ({ key, name, shortName: warehouseShort(name), kind: guessWarehouse(name).kind, isIgnored: isTransitStore(name) })))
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
    const T = schema.stockProducts;
    const have = await tx.select({ id: T.id, name: T.name, key: T.key, crmId: T.crmId }).from(T);
    const cards = report.cards ?? [];
    const [seen] = await tx.select().from(schema.settings).where(eq(schema.settings.key, LAST_CARD));
    const last = typeof seen?.value === "number" ? seen.value : null;
    const m = matchCards(have, cards, last);
    for (const l of m.link) await tx.update(T).set({ crmId: l.crmId }).where(eq(T.id, l.id));
    for (const r of m.rename) {
      await tx.update(T).set({ name: r.name, key: r.key }).where(eq(T.id, r.id));
      await logActivity(tx, { userId: meta.userId, action: "update", entityType: "stock", entityId: r.id, summary: `Остатки: товар переименован в СРМ, теперь «${r.name}»`, changes: { Название: [r.from, r.name] } });
    }
    if (cards.length) {
      const value = Math.max(last ?? 0, ...cards.map((c) => c.id));
      if (value !== last) await tx.insert(schema.settings).values({ key: LAST_CARD, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    }
    const known = new Set([...have.map((p) => p.key), ...m.rename.map((r) => r.key)]);
    const add = new Map([...items].filter(([k]) => !known.has(k)));
    for (const c of m.fresh) if (!add.has(c.key)) add.set(c.key, { name: c.name, fake: looksPrinted(c.name) });
    const fresh = [...add];
    const review = have.length > 0;
    if (fresh.length) {
      const purchase = await tx
        .select({ id: schema.products.id, key: schema.products.key })
        .from(schema.products)
        .where(and(isNull(schema.products.mergedIntoId), inArray(schema.products.key, fresh.map(([k]) => k))));
      const byKey = new Map(purchase.map((p) => [p.key, p.id]));
      const cardOf = new Map(cards.map((c) => [normKey(c.name), c.id]));
      await tx.insert(T).values(fresh.map(([key, p]) => ({ key, name: p.name, boxQty: guessBox(p.name), isIgnored: p.fake, productId: byKey.get(key) ?? null, crmId: cardOf.get(key) ?? null, isNew: review })));
      if (review) {
        const n = newGoodsNotice(fresh.map(([, p]) => p.name));
        for (const userId of await goodsReviewers(tx)) await notify(tx, { userId, type: "stock_new_goods", ...n, link: "/stock/new" });
      }
    }
    // карточку завели раньше, чем появился условный остаток газеты
    const fake = [...items].filter(([, p]) => p.fake).map(([k]) => k);
    if (fake.length) await tx.update(T).set({ isIgnored: true }).where(and(eq(T.isNew, true), inArray(T.key, fake)));
    const pId = new Map((await tx.select({ id: schema.stockProducts.id, key: schema.stockProducts.key }).from(schema.stockProducts)).map((p) => [p.key, p.id]));

    const [snap] = await tx.insert(schema.stockSnapshots).values({ source: "api", fileName: null, salesDays: report.salesDays, createdById: meta.userId }).returning();
    const rows = new Map<string, typeof schema.stockRows.$inferInsert>();
    for (const w of report.warehouses)
      for (const i of w.items) {
        const warehouseId = wId.get(normKey(w.name))!;
        const productId = pId.get(normKey(i.name))!;
        rows.set(`${warehouseId}|${productId}`, {
          snapshotId: snap.id, warehouseId, productId, qty: String(i.qty), inTransit: String(i.inTransit), avgDaily: i.avgDaily.toFixed(4), avgLong: (i.avgLong ?? 0).toFixed(4),
        });
      }
    const list = [...rows.values()];
    for (let i = 0; i < list.length; i += 2000) await tx.insert(schema.stockRows).values(list.slice(i, i + 2000));
    const keep = (await tx.select({ id: schema.stockSnapshots.id }).from(schema.stockSnapshots).orderBy(desc(schema.stockSnapshots.createdAt)).limit(3)).map((s) => s.id);
    await tx.delete(schema.stockRows).where(notInArray(schema.stockRows.snapshotId, keep));
    // автообновление раз в час журнал не засоряет: пишем только обновление, запущенное сотрудником
    if (meta.userId) await logActivity(tx, { userId: meta.userId, action: "import", entityType: "stock", entityId: snap.id, summary: `Обновлены остатки из СРМ: складов ${report.warehouses.length}, товаров ${items.size}` });
    return { id: snap.id, warehouses: report.warehouses.length, products: items.size, newWarehouses: newW.length, newProducts: fresh.length, ignored: fresh.filter(([, p]) => p.fake).length };
  });
}

const n = (v: string | null) => (v === null ? null : Number(v));

/** Подключение к СРМ: ключ задаётся переменной сервера, в базе и коде его нет */
export function stockApiConfig() {
  const token = (process.env.STOCK_MCP_TOKEN ?? "").trim();
  return token ? { url: (process.env.STOCK_MCP_URL ?? "").trim() || DEFAULT_API_URL, token } : null;
}
/** Доля выкупа меняется медленно, а заказов за 6 недель много: считается раз в сутки на каждую дату и держится в памяти */
const shares: Map<string, Promise<Buyout>> = ((globalThis as { __stockBuyout?: Map<string, Promise<Buyout>> }).__stockBuyout ??= new Map());
function buyoutOn(cfg: { url: string; token: string }, last: string) {
  const hit = shares.get(last);
  if (hit) return hit;
  if (shares.size > 15) shares.delete(shares.keys().next().value!);
  const job = fetchBuyout(cfg, last);
  shares.set(last, job);
  job.catch(() => shares.delete(last));
  return job;
}

/** Данные старше этого обновляются сами, когда кто-то открывает «Остатки» */
export const STALE_MS = 60 * 60 * 1000;

// одно обновление за раз на весь сервер; состояние — в globalThis, чтобы страницы и действия видели одно и то же
type RefreshState = { running: Promise<unknown> | null; error: string | null; errorAt: Date | null };
const state: RefreshState = ((globalThis as { __stockRefresh?: RefreshState }).__stockRefresh ??= { running: null, error: null, errorAt: null });
export const refreshStatus = () => ({ configured: !!stockApiConfig(), running: !!state.running, error: state.error, errorAt: state.errorAt });

/** Забрать остатки из СРМ и пересчитать заявки. userId — кто нажал кнопку; null — автообновление */
export function refreshStock(userId: string | null) {
  const cfg = stockApiConfig();
  if (!cfg) return Promise.reject(new StockApiError("Подключение к СРМ не настроено: на сервере не задан ключ доступа STOCK_MCP_TOKEN"));
  state.running ??= (async () => {
    try {
      const r = await ingestReport(await fetchStock(cfg, await loadSalesDays(), today(), buyoutOn(cfg, shiftDate(today(), -1))), { userId });
      state.error = null;
      return r;
    } catch (e) {
      state.error = e instanceof StockApiError ? e.message : "Не удалось обновить остатки из СРМ";
      state.errorAt = new Date();
      if (!(e instanceof StockApiError)) console.error("[stock] обновление из СРМ:", e);
      throw e;
    } finally {
      state.running = null;
    }
  })();
  return state.running as Promise<Awaited<ReturnType<typeof ingestReport>>>;
}

const timer = globalThis as unknown as { __stockTimer?: NodeJS.Timeout };
/** Раз в час без участия людей: иначе о новом товаре узнали бы, только когда кто-то откроет «Остатки» */
export function startStockWorker() {
  clearInterval(timer.__stockTimer);
  const tick = async () => {
    try {
      const [last] = await db.select({ at: schema.stockSnapshots.createdAt }).from(schema.stockSnapshots).where(isNull(schema.stockSnapshots.deletedAt)).orderBy(desc(schema.stockSnapshots.createdAt)).limit(1);
      if (last && Date.now() - last.at.getTime() < STALE_MS) return;
      await refreshStock(null);
    } catch {
      // причина уже записана в state.error и видна на странице
    }
  };
  setTimeout(tick, 40_000);
  timer.__stockTimer = setInterval(tick, 10 * 60 * 1000);
}

/** Новые товары, которые ждут подтверждения: сколько их сейчас на складах и в пути */
export async function newGoods() {
  const res = await db.execute(sql`
    SELECT p.id, p.name, p.box_qty AS box, p.shelf_life AS shelf, p.is_ignored AS ignored, p.product_id, p.created_at,
      COALESCE(SUM(r.qty), 0)::float AS qty, COALESCE(SUM(r.in_transit), 0)::float AS transit, COUNT(*) FILTER (WHERE r.qty > 0)::int AS stores
    FROM stock_products p LEFT JOIN stock_rows r ON r.product_id = p.id AND r.snapshot_id = (SELECT id FROM stock_snapshots WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 1)
    WHERE p.is_new GROUP BY p.id ORDER BY p.is_ignored, p.name`);
  return res.rows as { id: string; name: string; box: number | null; shelf: string | null; ignored: boolean; product_id: string | null; created_at: string; qty: number; transit: number; stores: number }[];
}

export interface SnapshotInfo {
  id: string;
  createdAt: Date;
  source: "file" | "api";
  fileName: string | null;
  salesDays: number | null;
  by: string | null;
  /** данные на конец этого дня (прошлая дата); null — текущие */
  at: string | null;
}
type RawRow = { warehouseId: string; productId: string; qty: number; inTransit: number; avgDaily: number; avgLong?: number | null };

/** Склады, товары и нормы — общие для текущих данных, прошлой даты и периода */
const loadRefs = cache(async () => {
  const [allWarehouses, allProducts, norms, orderedRes] = await Promise.all([
    db.select().from(schema.stockWarehouses).orderBy(schema.stockWarehouses.shortName),
    db.select().from(schema.stockProducts).orderBy(schema.stockProducts.name),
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
  const products = allProducts.filter((p) => !p.isIgnored).map((p) => ({ id: p.id, name: p.name, boxQty: p.boxQty, min: n(p.minWeeks), target: n(p.targetWeeks), isNew: p.isNew, ordered: p.productId ? (ordered.get(p.productId) ?? 0) : 0, linked: !!p.productId }));
  // не учитываются (транзитный склад, газеты и купоны) — только для таблицы «товары × склады»
  const hidden = {
    warehouses: allWarehouses.filter((w) => w.isIgnored).map((w) => ({ id: w.id, name: w.shortName, kind: w.kind, parentId: w.parentId, min: null, target: null })),
    products: allProducts.filter((p) => p.isIgnored).map((p) => ({ id: p.id, name: p.name, min: null, target: null, isNew: p.isNew })),
  };
  const wByKey = new Map(allWarehouses.map((w) => [w.key, w.id]));
  const pByKey = new Map(allProducts.map((p) => [p.key, p.id]));
  return { warehouses, products, norms, wByKey, pByKey, hidden };
});
type Refs = Awaited<ReturnType<typeof loadRefs>>;

function assemble(snapshot: SnapshotInfo, refs: Refs, raw: RawRow[]) {
  const { warehouses, products, norms } = refs;
  const okW = new Set(warehouses.map((w) => w.id));
  const okP = new Set(products.map((p) => p.id));
  const rows: CalcRow[] = raw.filter((r) => okW.has(r.warehouseId) && okP.has(r.productId));
  const hidden = { ...refs.hidden, rows: raw.filter((r) => !(okW.has(r.warehouseId) && okP.has(r.productId))) };
  return { snapshot, warehouses, products, rows, norms, hidden, plan: buildPlan(rows, warehouses, products.filter((p) => !p.isNew), norms) };
}

/** Последние данные из СРМ и всё, что по ним посчитано. Итоги не хранятся — считаются при каждом открытии */
export const loadStock = cache(async () => {
  const last = () =>
    db
      .select({ id: schema.stockSnapshots.id, createdAt: schema.stockSnapshots.createdAt, source: schema.stockSnapshots.source, fileName: schema.stockSnapshots.fileName, salesDays: schema.stockSnapshots.salesDays, by: schema.users.name })
      .from(schema.stockSnapshots)
      .leftJoin(schema.users, eq(schema.users.id, schema.stockSnapshots.createdById))
      .where(isNull(schema.stockSnapshots.deletedAt))
      .orderBy(desc(schema.stockSnapshots.createdAt))
      .limit(1);
  let [snapshot] = await last();
  // данных нет — ждём первую загрузку; устарели — обновляем в фоне, а пока показываем то, что есть
  if (stockApiConfig() && (!snapshot || Date.now() - snapshot.createdAt.getTime() > STALE_MS) && !(state.errorAt && Date.now() - state.errorAt.getTime() < 5 * 60 * 1000)) {
    const job = refreshStock(null);
    if (snapshot) job.catch(() => {});
    else [snapshot] = await job.then(last, () => []);
  }
  if (!snapshot) return null;
  const [refs, raw] = await Promise.all([loadRefs(), db.select().from(schema.stockRows).where(eq(schema.stockRows.snapshotId, snapshot.id))]);
  return assemble({ ...snapshot, at: null }, refs, raw.map((r) => ({ warehouseId: r.warehouseId, productId: r.productId, qty: Number(r.qty), inTransit: Number(r.inTransit), avgDaily: Number(r.avgDaily), avgLong: n(r.avgLong) })));
});
export type StockData = ReturnType<typeof assemble>;

// Прошлые даты и периоды не сохраняются: берутся из СРМ при открытии и 10 минут держатся в памяти, чтобы переходы между страницами были быстрыми
const memo: Map<string, { at: number; job: Promise<unknown> }> = ((globalThis as { __stockMemo?: Map<string, { at: number; job: Promise<unknown> }> }).__stockMemo ??= new Map());
function remember<T>(key: string, make: () => Promise<T>): Promise<T> {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.job as Promise<T>;
  for (const [k, v] of memo) if (Date.now() - v.at >= 10 * 60 * 1000) memo.delete(k);
  if (memo.size > 30) memo.delete(memo.keys().next().value!);
  const job = make();
  memo.set(key, { at: Date.now(), job });
  job.catch(() => memo.delete(key));
  return job;
}
function needApi() {
  const cfg = stockApiConfig();
  if (!cfg) throw new StockApiError("Подключение к СРМ не настроено: на сервере не задан ключ доступа");
  return cfg;
}
/** Склады и товары из СРМ — по названию к нашим: новых, которых у нас ещё нет, на прошлую дату не заводим */
const ids = (refs: Refs, store: string, product: string) => ({ warehouseId: refs.wByKey.get(normKey(store)), productId: refs.pByKey.get(normKey(product)) });

/** Остатки на конец прошлого дня: расчёты те же, что для текущих, только товар в пути неизвестен */
export async function loadStockAt(date: string): Promise<StockData> {
  const cfg = needApi();
  const [refs, days] = await Promise.all([loadRefs(), loadSalesDays()]);
  const report = await remember(`at|${date}|${days}`, () => fetchStockAt(cfg, date, days, buyoutOn(cfg, date)));
  const raw: RawRow[] = [];
  for (const w of report.warehouses)
    for (const i of w.items) {
      const k = ids(refs, w.name, i.name);
      if (k.warehouseId && k.productId) raw.push({ warehouseId: k.warehouseId, productId: k.productId, qty: i.qty, inTransit: 0, avgDaily: i.avgDaily });
    }
  return assemble({ id: `at-${date}`, createdAt: new Date(`${date}T21:00:00Z`), source: "api", fileName: null, salesDays: days, by: null, at: date }, refs, raw);
}

/** Движение за период по складам и товарам */
export async function loadMovement(from: string, to: string) {
  const cfg = needApi();
  const refs = await loadRefs();
  const report = await remember(`move|${from}|${to}`, () => fetchMovement(cfg, from, to, today()));
  const okW = new Set(refs.warehouses.map((w) => w.id));
  const okP = new Set(refs.products.map((p) => p.id));
  type Row = { warehouseId: string; productId: string } & Omit<MoveItem, "name">;
  const rows: Row[] = [];
  const hiddenRows: Row[] = [];
  for (const w of report.warehouses)
    for (const { name, ...v } of w.items) {
      const k = ids(refs, w.name, name);
      if (!k.warehouseId || !k.productId || !Object.values(v).some((x) => x)) continue;
      (okW.has(k.warehouseId) && okP.has(k.productId) ? rows : hiddenRows).push({ warehouseId: k.warehouseId, productId: k.productId, ...v });
    }
  return { from, to, warehouses: refs.warehouses, products: refs.products, rows, hidden: { ...refs.hidden, rows: hiddenRows } };
}
export type Movement = Awaited<ReturnType<typeof loadMovement>>;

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
