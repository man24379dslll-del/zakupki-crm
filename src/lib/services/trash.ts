import "server-only";
import { and, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity } from "@/lib/audit";
import { UserError } from "@/lib/forms";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { changeTransfer } from "./goods";
import { recalcOrderStatus } from "./orders";
import { setReturnDeleted } from "./returns";
import { setAdvanceDeleted } from "./warehouse";

/** «Удалённые» — одна корзина на все модули. Новая таблица с deleted_at: добавить в listTrash и restoreRecord, а то, что создаёт сотрудник, — ещё и в undo.ts */
export const TRASH_MODULES = { purchases: "Закупки", stock: "Остатки", warehouse: "Склады", users: "Пользователи" } as const;
export type TrashModule = keyof typeof TRASH_MODULES;

export interface TrashRow {
  module: TrashModule;
  type: string;
  id: string;
  deleted_at: string;
  label: string;
  total: number;
}

const NO = (col: string) => sql.raw(`'З-' || lpad(${col}::text, 5, '0')`);
const DMY = (col: string) => sql.raw(`to_char(${col}, 'DD.MM.YYYY')`);

export async function listTrash(u: SessionUser, f: { module?: string; q?: string; limit: number; offset: number }): Promise<TrashRow[]> {
  // суммы авансов — только с правом на зарплату
  const advances = can(u, PERMS.whPay)
    ? sql`UNION ALL SELECT 'warehouse', 'wh_advance', a.id, a.deleted_at, 'Аванс ' || a.amount || ' ₽ от ' || ${DMY("a.date")} || ' · ' || e.name FROM wh_advances a JOIN wh_employees e ON e.id = a.employee_id WHERE a.deleted_at IS NOT NULL`
    : sql``;
  const w = [sql`TRUE`];
  if (f.module && f.module in TRASH_MODULES) w.push(sql`t.module = ${f.module}`);
  if (f.q) w.push(sql`t.label ILIKE ${"%" + f.q + "%"}`);
  const res = await db.execute(sql`
    SELECT t.*, COUNT(*) OVER()::int AS total FROM (
      SELECT 'purchases' AS module, 'order' AS type, o.id, o.deleted_at, 'Заказ ' || ${NO("o.number")} || ' · ' || s.name AS label FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id WHERE o.deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'supplier', id, deleted_at, 'Поставщик ' || name FROM suppliers WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'contract', c.id, c.deleted_at, CASE WHEN c.parent_id IS NULL THEN 'Договор ' ELSE 'Доп. соглашение ' END || COALESCE('№ ' || c.number || ' ', '') || '· ' || s.name FROM supplier_contracts c JOIN suppliers s ON s.id = c.supplier_id WHERE c.deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'delivery', d.id, d.deleted_at, 'Поставка от ' || ${DMY("d.date")} || ' по заказу ' || ${NO("o.number")} FROM deliveries d JOIN purchase_orders o ON o.id = d.order_id WHERE d.deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'payment', p.id, p.deleted_at, 'Оплата ' || p.amount || ' ₽ от ' || COALESCE(${DMY("p.date")}, '—') FROM payments p WHERE p.deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'document', d.id, d.deleted_at, 'Документ «' || d.file_name || '»' || COALESCE(' · заказ ' || ${NO("o.number")}, '') FROM documents d LEFT JOIN purchase_orders o ON d.entity_type = 'order' AND o.id = d.entity_id WHERE d.deleted_at IS NOT NULL
      UNION ALL SELECT 'purchases', 'task', id, deleted_at, 'Задача «' || title || '»' FROM tasks WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'users', 'user', id, deleted_at, 'Сотрудник ' || name || ' (логин ' || login || ') — восстановится заблокированным' FROM users WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'stock', 'stock_invoice', i.id, i.deleted_at, 'Накладная № ' || i.number || ' от ' || ${DMY("i.date")} || ' · ' || r.name FROM stock_invoices i JOIN stock_contacts r ON r.id = i.recipient_id WHERE i.deleted_at IS NOT NULL
      UNION ALL SELECT 'stock', 'stock_count', c.id, c.deleted_at, 'Инвентаризация № ' || c.number || ' на ' || ${DMY("c.planned_date")} || ' · ' || w.short_name FROM stock_counts c JOIN stock_warehouses w ON w.id = c.warehouse_id WHERE c.deleted_at IS NOT NULL
      UNION ALL SELECT 'stock', 'stock_writeoff', a.id, a.deleted_at, 'Акт списания № ' || a.number || ' от ' || ${DMY("a.date")} || ' · ' || w.short_name FROM stock_writeoffs a JOIN stock_warehouses w ON w.id = a.warehouse_id WHERE a.deleted_at IS NOT NULL
      UNION ALL SELECT 'warehouse', 'wh_transfer', id, deleted_at, 'Перемещение П-' || number || ' от ' || ${DMY("sent_on")} || CASE direction WHEN 'in' THEN ', к нам с «' ELSE ', от нас на «' END || partner || '»' FROM wh_transfers WHERE deleted_at IS NOT NULL
      UNION ALL SELECT 'warehouse', 'wh_return', id, deleted_at, 'Возврат В-' || number || ' от ' || ${DMY("received_on")} || ' · ' || owner FROM wh_returns WHERE deleted_at IS NOT NULL
      ${advances}
    ) t WHERE ${sql.join(w, sql` AND `)} ORDER BY t.deleted_at DESC, t.label LIMIT ${f.limit} OFFSET ${f.offset}`);
  return res.rows as unknown as TrashRow[];
}

/** Удалить или вернуть запись «Остатков». Правила те же, что у кнопок в самом модуле */
export async function setStockDeleted(tx: Tx, type: "stock_invoice" | "stock_count" | "stock_writeoff", id: string, deleted: boolean, userId: string, why = "") {
  const at = deleted ? new Date() : null;
  let name: string | null = null;
  if (type === "stock_invoice") {
    const t = schema.stockInvoices;
    const [r] = await tx.update(t).set({ deletedAt: at }).where(and(eq(t.id, id), deleted ? isNull(t.deletedAt) : isNotNull(t.deletedAt))).returning({ n: t.number });
    if (r) name = `${deleted ? "Удалена" : "Восстановлена"} накладная № ${r.n}`;
  } else if (type === "stock_writeoff") {
    const t = schema.stockWriteoffs;
    const [r] = await tx.update(t).set({ deletedAt: at }).where(and(eq(t.id, id), deleted ? isNull(t.deletedAt) : isNotNull(t.deletedAt))).returning({ n: t.number });
    if (r) name = `${deleted ? "Удалён" : "Восстановлен"} акт списания № ${r.n}`;
  } else {
    const t = schema.stockCounts;
    const [c] = await tx.select().from(t).where(eq(t.id, id)).for("update");
    if (c && !!c.deletedAt !== deleted) {
      if (deleted && !["PLANNED", "CANCELLED"].includes(c.status)) throw new UserError(`Инвентаризация № ${c.number} уже начата — удалить её нельзя`);
      if (!deleted && c.status === "PLANNED") {
        const [busy] = await tx.select({ n: t.number }).from(t).where(and(eq(t.warehouseId, c.warehouseId), ne(t.id, id), isNull(t.deletedAt), inArray(t.status, ["PLANNED", "COUNTING", "RECOUNT", "REVIEW"])));
        if (busy) throw new UserError(`По этому складу уже идёт инвентаризация № ${busy.n}: сначала завершите или отмените её`);
      }
      await tx.update(t).set({ deletedAt: at }).where(eq(t.id, id));
      name = `${deleted ? "Удалена" : "Восстановлена"} инвентаризация № ${c.number}`;
    }
  }
  if (!name) throw new UserError(deleted ? "Запись уже удалена: обновите страницу" : "Запись уже восстановлена: обновите страницу");
  await logActivity(tx, { userId, action: deleted ? "delete" : "restore", entityType: "stock", entityId: id, summary: name + why });
}

const TABLES = { order: schema.purchaseOrders, supplier: schema.suppliers, contract: schema.supplierContracts, delivery: schema.deliveries, payment: schema.payments, user: schema.users, document: schema.documents, task: schema.tasks };

/** Вернуть запись из корзины. Товары склада, у которых после этого остаток меньше нуля, — в ответе */
export async function restoreRecord(tx: Tx, u: SessionUser, type: string, id: string): Promise<{ below: string[] }> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new UserError("Запись не найдена");
  if (type === "wh_transfer") return { below: await changeTransfer(tx, id, "restore", u.id) };
  if (type === "wh_return") await setReturnDeleted(tx, id, false, u.id);
  else if (type === "wh_advance") {
    if (!can(u, PERMS.whPay)) throw new UserError("Вернуть аванс может тот, у кого есть право на зарплату склада");
    await setAdvanceDeleted(tx, id, false, u.id);
  } else if (type === "stock_invoice" || type === "stock_count" || type === "stock_writeoff") await setStockDeleted(tx, type, id, false, u.id);
  else {
    const t = Object.hasOwn(TABLES, type) ? TABLES[type as keyof typeof TABLES] : null;
    if (!t) throw new UserError("Неверный тип");
    if (type === "user" && !can(u, PERMS.usersManage)) throw new UserError("Восстановить сотрудника может тот, у кого есть право «Управлять пользователями»");
    if (type === "contract") {
      const c = schema.supplierContracts;
      const [doc] = await tx.select({ parentId: c.parentId }).from(c).where(eq(c.id, id));
      const [main] = doc?.parentId ? await tx.select({ deletedAt: c.deletedAt }).from(c).where(eq(c.id, doc.parentId)) : [];
      if (main?.deletedAt) throw new UserError("Сначала восстановите основной договор этого допсоглашения");
    }
    await tx.update(t).set({ deletedAt: null } as never).where(eq(t.id, id));
    if (type === "delivery") {
      const [d] = await tx.select({ orderId: schema.deliveries.orderId }).from(schema.deliveries).where(eq(schema.deliveries.id, id));
      if (d) await recalcOrderStatus(tx, d.orderId);
    }
    await logActivity(tx, { userId: u.id, action: "restore", entityType: type, entityId: id, summary: "Запись восстановлена из удалённых" });
  }
  return { below: [] };
}

