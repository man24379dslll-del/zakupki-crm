"use server";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { logActivity, type Changes } from "@/lib/audit";
import { fnum, fstr, safe, UserError } from "@/lib/forms";
import { StockApiError } from "@/lib/stock/api";
import type { Norms } from "@/lib/stock/calc";
import { loadNorms, loadSalesDays, NORMS_KEY, refreshStock, stockApiConfig } from "@/lib/services/stock";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;

export async function refreshStockAction(_: ActionResult, _fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockView);
    const r = await refreshStock(u.id).catch((e) => {
      throw e instanceof StockApiError ? new UserError(e.message) : e;
    });
    revalidatePath("/stock", "layout");
    const extra = [r.newWarehouses && `новых складов ${r.newWarehouses}`, r.newProducts && `новых товаров ${r.newProducts}`, r.ignored && `из них без учёта остатков (газеты, купоны) ${r.ignored}`].filter(Boolean).join(", ");
    return { ok: `Обновлено: складов ${r.warehouses}, товаров ${r.products}${extra ? ` (${extra})` : ""}. Заявки пересчитаны.` };
  });
}

/** Недели из формы: пусто — null (действует общая норма) */
function weeks(fd: FormData, key: string, what: string): number | null {
  const v = fnum(fd.get(key));
  if (v === null) return null;
  if (!Number.isFinite(v) || v < 0 || v > 104) throw new UserError(`${what}: укажите число недель от 0 до 104`);
  return Math.round(v * 10) / 10;
}
function checkPair(min: number | null, target: number | null, what: string) {
  if (min !== null && target !== null && target < min) throw new UserError(`${what}: «довозить до» не может быть меньше, чем «заявка, если меньше»`);
}
const str = (v: number | null) => (v === null ? null : String(v));
const num = (v: string | null) => (v === null ? null : Number(v));

export async function saveNormsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const [before, daysBefore] = await Promise.all([loadNorms(), loadSalesDays()]);
    const read = (k: "store" | "buy", what: string) => {
      const min = weeks(fd, `${k}Min`, what);
      const target = weeks(fd, `${k}Target`, what);
      if (min === null || target === null) throw new UserError(`${what}: заполните оба числа`);
      checkPair(min, target, what);
      return { min, target };
    };
    const salesDays = fnum(fd.get("salesDays"));
    if (salesDays === null || !Number.isInteger(salesDays) || salesDays < 1 || salesDays > 366) throw new UserError("Продажи: укажите целое число дней от 1 до 366");
    const value: Norms & { salesDays: number } = { store: read("store", "Склады"), buy: read("buy", "Закупка"), salesDays };
    const changes: Changes = {};
    const cmp = (label: string, a: number, b: number) => {
      if (a !== b) changes[label] = [a, b];
    };
    cmp("Склады: заявка, если меньше, нед.", before.store.min, value.store.min);
    cmp("Склады: довозить до, нед.", before.store.target, value.store.target);
    cmp("Закупка: если меньше, нед.", before.buy.min, value.buy.min);
    cmp("Закупка: закупать до, нед.", before.buy.target, value.buy.target);
    cmp("Продажи за, дней", daysBefore, salesDays);
    if (!Object.keys(changes).length) return { ok: "Изменений нет" };
    await db.insert(schema.settings).values({ key: NORMS_KEY, value }).onConflictDoUpdate({ target: schema.settings.key, set: { value } });
    await logActivity(db, { userId: u.id, action: "update", entityType: "stock", entityId: "norms", summary: "Изменены общие нормы остатков", changes });
    // другой период продаж — другой средний расход: сразу забираем продажи из СРМ заново
    if (salesDays !== daysBefore && stockApiConfig()) {
      const err = await refreshStock(u.id).then(() => null, (e) => (e instanceof StockApiError ? e.message : "не удалось обновить"));
      revalidatePath("/stock", "layout");
      if (err) return { ok: `Сохранено. Продажи из СРМ пересчитаются при следующем обновлении: ${err}` };
    }
    revalidatePath("/stock", "layout");
    return { ok: "Сохранено, заявки пересчитаны" };
  });
}

/** Откуда снабжается: RC — это РЦ, HUB — это ХАБ, DIRECT — напрямую с РЦ, SKIP — не учитывать, иначе id ХАБа */
export async function saveWarehousesAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const all = await db.select().from(schema.stockWarehouses);
    const current = (w: (typeof all)[number]) => (w.isIgnored ? "SKIP" : w.kind === "STORE" ? (w.parentId ?? "DIRECT") : w.kind);
    const pick = (w: (typeof all)[number]) => String(fd.get(`from_${w.id}`) ?? current(w));
    const names = new Map(all.map((w) => [w.id, w.shortName]));
    const hubs = new Set(all.filter((w) => pick(w) === "HUB").map((w) => w.id));
    if (!all.some((w) => pick(w) === "RC")) throw new UserError("Должен остаться хотя бы один склад РЦ — с него отправляется товар");
    const label = (v: string) => ({ RC: "это РЦ", HUB: "это ХАБ", DIRECT: "напрямую с РЦ", SKIP: "не учитывать" })[v] ?? `ХАБ ${names.get(v) ?? ""}`;
    let count = 0;
    await db.transaction(async (tx) => {
      for (const w of all) {
        if (!fd.has(`from_${w.id}`)) continue;
        const v = pick(w);
        if (!["RC", "HUB", "DIRECT", "SKIP"].includes(v) && !hubs.has(v)) throw new UserError(`${w.shortName}: выбранный склад не отмечен как ХАБ — выберите другой ХАБ или «Напрямую с РЦ»`);
        const min = weeks(fd, `min_${w.id}`, w.shortName);
        const target = weeks(fd, `target_${w.id}`, w.shortName);
        checkPair(min, target, w.shortName);
        const was = current(w);
        const changes: Changes = {};
        if (was !== v) changes["Снабжение"] = [label(was), label(v)];
        if (num(w.minWeeks) !== min) changes["Заявка, если меньше, нед."] = [num(w.minWeeks), min];
        if (num(w.targetWeeks) !== target) changes["Довозить до, нед."] = [num(w.targetWeeks), target];
        if (!Object.keys(changes).length) continue;
        count++;
        await tx
          .update(schema.stockWarehouses)
          .set({ kind: v === "RC" || v === "HUB" ? v : "STORE", parentId: hubs.has(v) ? v : null, isIgnored: v === "SKIP", minWeeks: str(min), targetWeeks: str(target) })
          .where(eq(schema.stockWarehouses.id, w.id));
        await logActivity(tx, { userId: u.id, action: "update", entityType: "stock", entityId: w.id, summary: `Остатки: изменён склад «${w.shortName}»`, changes });
      }
    });
    revalidatePath("/stock", "layout");
    return { ok: count ? `Сохранено складов: ${count}. Заявки пересчитаны.` : "Изменений нет" };
  });
}

/** Коробки, нормы и учёт — для строк, которые есть в форме (row = id товара) */
export async function saveStockProductsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const ids = new Set(fd.getAll("row").map(String));
    const all = (await db.select().from(schema.stockProducts)).filter((p) => ids.has(p.id));
    let count = 0;
    await db.transaction(async (tx) => {
      for (const p of all) {
        const box = fnum(fd.get(`box_${p.id}`));
        if (box !== null && (!Number.isInteger(box) || box < 1 || box > 100000)) throw new UserError(`${p.name}: в коробке — целое число от 1`);
        const min = weeks(fd, `min_${p.id}`, p.name);
        const target = weeks(fd, `target_${p.id}`, p.name);
        checkPair(min, target, p.name);
        const shelf = fstr(fd.get(`shelf_${p.id}`))?.slice(0, 40) ?? null;
        const ignored = fd.get(`use_${p.id}`) !== "1";
        const changes: Changes = {};
        if (p.boxQty !== box) changes["В коробке, шт."] = [p.boxQty, box];
        if (p.shelfLife !== shelf) changes["Срок годности"] = [p.shelfLife, shelf];
        if (num(p.minWeeks) !== min) changes["Заявка, если меньше, нед."] = [num(p.minWeeks), min];
        if (num(p.targetWeeks) !== target) changes["Довозить до, нед."] = [num(p.targetWeeks), target];
        if (p.isIgnored !== ignored) changes["Учитывать остатки"] = [p.isIgnored ? "нет" : "да", ignored ? "нет" : "да"];
        if (!Object.keys(changes).length) continue;
        count++;
        await tx.update(schema.stockProducts).set({ boxQty: box, shelfLife: shelf, minWeeks: str(min), targetWeeks: str(target), isIgnored: ignored }).where(eq(schema.stockProducts.id, p.id));
        await logActivity(tx, { userId: u.id, action: "update", entityType: "stock", entityId: p.id, summary: `Остатки: изменён товар «${p.name}»`, changes });
      }
    });
    revalidatePath("/stock", "layout");
    return { ok: count ? `Сохранено товаров: ${count}. Заявки пересчитаны.` : "Изменений нет" };
  });
}

/** Связь с товаром из «Закупок»: по ней в расчёт попадает уже заказанное у поставщиков */
export async function linkProductAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = String(fd.get("id"));
    const productId = fstr(fd.get("productId"));
    if (!UUID.test(id) || (productId && !UUID.test(productId))) throw new UserError("Товар не найден");
    const [p] = await db.select().from(schema.stockProducts).where(eq(schema.stockProducts.id, id));
    if (!p) throw new UserError("Товар не найден");
    if (p.productId === productId) return { ok: "Изменений нет" };
    const nameOf = async (x: string | null) => (x ? ((await db.select({ name: schema.products.name }).from(schema.products).where(eq(schema.products.id, x)))[0]?.name ?? null) : null);
    const name = await nameOf(productId);
    if (productId && !name) throw new UserError("Товар в «Закупках» не найден");
    if (productId) {
      const [busy] = await db.select().from(schema.stockProducts).where(and(eq(schema.stockProducts.productId, productId), ne(schema.stockProducts.id, id)));
      if (busy) throw new UserError(`Этот товар уже связан с «${busy.name}» — иначе заказанное посчиталось бы дважды`);
    }
    await db.update(schema.stockProducts).set({ productId }).where(eq(schema.stockProducts.id, id));
    await logActivity(db, { userId: u.id, action: "update", entityType: "stock", entityId: id, summary: `Остатки: товар «${p.name}» — связь с «Закупками»`, changes: { "Товар в «Закупках»": [await nameOf(p.productId), name] } });
    revalidatePath("/stock", "layout");
    return { ok: "Сохранено" };
  });
}
