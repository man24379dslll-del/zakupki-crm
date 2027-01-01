import "server-only";
import { sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import { FIN_LOG_LIKE, logActivity, PAY_LOG } from "@/lib/audit";
import { docTitle } from "@/lib/contracts";
import { fmtDate, fmtMoney, orderNo } from "@/lib/format";
import { deliveryHeadline } from "@/lib/history";
import { changeTransfer, transferTitle } from "./goods";
import { recalcOrderStatus } from "./orders";
import { returnNo, setReturnDeleted } from "./returns";
import { setStockDeleted } from "./trash";
import { setAdvanceDeleted } from "./warehouse";

/**
 * «Отменить действия сотрудника за день» (Настройки → Журнал действий).
 * Мягко удаляет то, что сотрудник СОЗДАЛ в этот день, во всех модулях. В «Остатках» и «Складах» — по правилам самих модулей:
 * начатая инвентаризация и аванс закрытого месяца не удаляются (blocked).
 * Правки, ячейки таблиц и справочники не откатываются — они показываются отдельным списком, их проверяют вручную.
 * Всё удалённое можно вернуть в Настройки → «Удалённые»; статусы заказов пересчитываются.
 */
export interface UndoPlan {
  user: { id: string; name: string };
  day: string;
  orders: { id: string; label: string }[];
  deliveries: { id: string; orderId: string; label: string; order: string }[];
  payments: { id: string; orderId: string | null; label: string }[];
  contracts: { id: string; rootId: string; label: string }[];
  documents: { id: string; entityType: string; entityId: string; label: string }[];
  tasks: { id: string; label: string }[];
  invoices: { id: string; label: string }[];
  counts: { id: string; label: string }[];
  writeoffs: { id: string; label: string }[];
  transfers: { id: string; label: string }[];
  returns: { id: string; label: string }[];
  advances: { id: string; label: string }[];
  /** создано в этот день, но удалить нельзя: что и почему */
  blocked: string[];
  /** правки, которые не отменяются автоматически */
  edits: { at: string; summary: string }[];
}

const DAY = (col: string, day: string) => sql.raw(`(${col} AT TIME ZONE 'Europe/Moscow')::date = '${day.replace(/[^0-9-]/g, "")}'::date`);

export async function undoPlan(userId: string, day: string, canPay: boolean, tx: Tx | typeof db = db): Promise<UndoPlan | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [u] = (await tx.execute(sql`SELECT id, name FROM users WHERE id = ${userId}`)).rows as { id: string; name: string }[];
  if (!u) return null;
  const [orders, deliveries, items, payments, contracts, documents, tasks, invoices, counts, writeoffs, transfers, returns, advances, edits, fin] = await Promise.all([
    tx.execute(sql`SELECT o.id, o.number, s.name AS supplier FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id
      WHERE o.created_by_id = ${userId} AND o.deleted_at IS NULL AND ${DAY("o.created_at", day)} ORDER BY o.number`),
    tx.execute(sql`SELECT d.id, d.order_id, d.date, d.waybill_number, o.number FROM deliveries d JOIN purchase_orders o ON o.id = d.order_id
      WHERE d.created_by_id = ${userId} AND d.deleted_at IS NULL AND ${DAY("d.created_at", day)} ORDER BY d.created_at`),
    tx.execute(sql`SELECT di.delivery_id, pr.name, pr.unit, di.qty, di.price FROM delivery_items di JOIN deliveries d ON d.id = di.delivery_id JOIN products pr ON pr.id = di.product_id
      WHERE d.created_by_id = ${userId} AND d.deleted_at IS NULL AND ${DAY("d.created_at", day)} ORDER BY pr.name`),
    tx.execute(sql`SELECT p.id, p.order_id, p.amount, p.date, s.name AS supplier FROM payments p JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.created_by_id = ${userId} AND p.deleted_at IS NULL AND ${DAY("p.created_at", day)} ORDER BY p.created_at`),
    tx.execute(sql`SELECT c.id, COALESCE(c.parent_id, c.id) AS root_id, c.parent_id, c.number, c.date::text AS date, s.name AS supplier FROM supplier_contracts c JOIN suppliers s ON s.id = c.supplier_id
      WHERE c.created_by_id = ${userId} AND c.deleted_at IS NULL AND ${DAY("c.created_at", day)} ORDER BY c.created_at`),
    tx.execute(sql`SELECT d.id, d.entity_type, d.entity_id, d.file_name, o.number FROM documents d LEFT JOIN purchase_orders o ON d.entity_type = 'order' AND o.id = d.entity_id
      WHERE d.uploaded_by_id = ${userId} AND d.deleted_at IS NULL AND ${DAY("d.created_at", day)} ORDER BY d.created_at`),
    tx.execute(sql`SELECT t.id, t.title FROM tasks t WHERE t.creator_id = ${userId} AND t.deleted_at IS NULL AND ${DAY("t.created_at", day)} ORDER BY t.created_at`),
    tx.execute(sql`SELECT i.id, i.number, i.date, r.name FROM stock_invoices i JOIN stock_contacts r ON r.id = i.recipient_id
      WHERE i.created_by_id = ${userId} AND i.deleted_at IS NULL AND ${DAY("i.created_at", day)} ORDER BY i.number`),
    tx.execute(sql`SELECT c.id, c.number, c.planned_date AS date, c.status, w.short_name AS name FROM stock_counts c JOIN stock_warehouses w ON w.id = c.warehouse_id
      WHERE c.created_by_id = ${userId} AND c.deleted_at IS NULL AND ${DAY("c.created_at", day)} ORDER BY c.number`),
    tx.execute(sql`SELECT a.id, a.number, a.date, w.short_name AS name FROM stock_writeoffs a JOIN stock_warehouses w ON w.id = a.warehouse_id
      WHERE a.created_by_id = ${userId} AND a.deleted_at IS NULL AND ${DAY("a.created_at", day)} ORDER BY a.number`),
    tx.execute(sql`SELECT id, number, direction, partner, sent_on AS date, received_on IS NOT NULL AS received FROM wh_transfers
      WHERE created_by_id = ${userId} AND deleted_at IS NULL AND ${DAY("created_at", day)} ORDER BY number`),
    tx.execute(sql`SELECT id, number, owner, received_on AS date FROM wh_returns WHERE created_by_id = ${userId} AND deleted_at IS NULL AND ${DAY("created_at", day)} ORDER BY number`),
    tx.execute(sql`SELECT a.id, a.amount, a.date, a.month, e.name, EXISTS (SELECT 1 FROM wh_closed_months m WHERE m.month = a.month) AS closed FROM wh_advances a JOIN wh_employees e ON e.id = a.employee_id
      WHERE a.created_by_id = ${userId} AND a.deleted_at IS NULL AND ${DAY("a.created_at", day)} ORDER BY a.created_at`),
    tx.execute(sql`SELECT l.entity_id, l.action, to_char(l.created_at AT TIME ZONE 'Europe/Moscow', 'HH24:MI') AS at, l.summary FROM activity_logs l
      WHERE l.user_id = ${userId} AND (l.action IN ('create', 'update') OR (l.action = 'import' AND l.entity_type = 'warehouse'))
        AND ${canPay ? sql`TRUE` : sql`l.entity_type <> ${PAY_LOG}`} AND l.entity_type NOT LIKE ${FIN_LOG_LIKE}
        -- созданное и уже удалённое не показываем
        AND NOT (l.action = 'create' AND EXISTS (SELECT 1 FROM activity_logs x WHERE x.entity_id = l.entity_id AND x.action = 'delete' AND x.created_at > l.created_at)) AND ${DAY("l.created_at", day)} ORDER BY l.created_at`),
    tx.execute(sql`SELECT (SELECT COUNT(*) FROM fin_requests f WHERE f.created_by_id = ${userId} AND f.status <> 'CANCELLED' AND ${DAY("f.created_at", day)})::int AS requests,
      (SELECT COUNT(*) FROM fin_transfers f WHERE f.created_by_id = ${userId} AND f.status <> 'CANCELLED' AND ${DAY("f.created_at", day)})::int AS transfers`),
  ]);
  const money = fin.rows[0] as { requests: number; transfers: number };
  type Num = { id: string; number: number; date: unknown; name: string };
  const cnt = counts.rows as (Num & { status: string })[];
  const cntLabel = (c: Num) => `№ ${c.number} на ${fmtDate(iso(c.date))} · ${c.name}`;
  const free = (c: { status: string }) => c.status === "PLANNED" || c.status === "CANCELLED";
  const adv = advances.rows as { id: string; amount: string; date: unknown; month: string; name: string; closed: boolean }[];
  const advLabel = (a: (typeof adv)[number]) => `Аванс ${fmtMoney(a.amount, 2)} от ${fmtDate(iso(a.date))} · ${a.name}`;
  const its = items.rows as { delivery_id: string; name: string; unit: string; qty: string; price: string | null }[];
  const known = new Set([orders, deliveries, payments, contracts, documents, tasks, invoices, counts, writeoffs, transfers, returns, advances].flatMap((r) => (r.rows as { id: string }[]).map((x) => x.id)));
  return {
    user: u,
    day,
    orders: (orders.rows as { id: string; number: number; supplier: string }[]).map((o) => ({ id: o.id, label: `${orderNo(o.number)} · ${o.supplier}` })),
    deliveries: (deliveries.rows as { id: string; order_id: string; date: string; waybill_number: string | null; number: number }[]).map((d) => ({
      id: d.id,
      orderId: d.order_id,
      order: orderNo(d.number),
      label: deliveryHeadline(
        iso(d.date),
        its.filter((i) => i.delivery_id === d.id).map((i) => ({ name: i.name, unit: i.unit || "шт", qty: Number(i.qty), price: i.price === null ? null : Number(i.price) })),
      ) + (d.waybill_number ? ` · накладная ${d.waybill_number}` : ""),
    })),
    payments: (payments.rows as { id: string; order_id: string | null; amount: string; date: string | null; supplier: string }[]).map((p) => ({
      id: p.id,
      orderId: p.order_id,
      label: `Оплата ${fmtMoney(p.amount)}${p.date ? ` от ${fmtDate(p.date)}` : ""} · ${p.supplier}${p.order_id ? "" : " (аванс без счёта)"}`,
    })),
    contracts: (contracts.rows as { id: string; root_id: string; parent_id: string | null; number: string | null; date: string | null; supplier: string }[]).map((c) => ({ id: c.id, rootId: c.root_id, label: `${docTitle({ parentId: c.parent_id, number: c.number, date: c.date })} · ${c.supplier}` })),
    documents: (documents.rows as { id: string; entity_type: string; entity_id: string; file_name: string; number: number | null }[]).map((d) => ({
      id: d.id,
      entityType: d.entity_type,
      entityId: d.entity_id,
      label: `${d.file_name}${d.number ? ` · заказ ${orderNo(d.number)}` : ""}`,
    })),
    tasks: (tasks.rows as { id: string; title: string }[]).map((t) => ({ id: t.id, label: t.title })),
    invoices: (invoices.rows as Num[]).map((i) => ({ id: i.id, label: `№ ${i.number} от ${fmtDate(iso(i.date))} · ${i.name}` })),
    counts: cnt.filter(free).map((c) => ({ id: c.id, label: cntLabel(c) })),
    writeoffs: (writeoffs.rows as Num[]).map((a) => ({ id: a.id, label: `№ ${a.number} от ${fmtDate(iso(a.date))} · ${a.name}` })),
    transfers: (transfers.rows as { id: string; number: number; direction: "in" | "out"; partner: string; date: unknown; received: boolean }[]).map((t) => ({ id: t.id, label: `${transferTitle(t)} от ${fmtDate(iso(t.date))}${t.received ? " — уже принято, остаток изменится" : ""}` })),
    returns: (returns.rows as { id: string; number: number; owner: string; date: unknown }[]).map((r) => ({ id: r.id, label: `${returnNo(r.number)} от ${fmtDate(iso(r.date))} · ${r.owner}` })),
    advances: canPay ? adv.filter((a) => !a.closed).map((a) => ({ id: a.id, label: advLabel(a) })) : [],
    blocked: [
      ...cnt.filter((c) => !free(c)).map((c) => `Инвентаризация ${cntLabel(c)}: уже начата`),
      ...(canPay ? adv.filter((a) => a.closed).map((a) => `${advLabel(a)}: месяц закрыт`) : adv.length ? [`Авансы склада: ${adv.length}. Нужно право на зарплату склада`] : []),
      // деньги касс отменяются по одной записи: у каждой свой этап согласования
      ...(money.requests + money.transfers ? [`«Фин СРМ»: заявок — ${money.requests}, переводов — ${money.transfers}. Отменяются в самом модуле`] : []),
    ],
    // создание того, что будет удалено (или показано выше), в «проверить вручную» не повторяем
    edits: (edits.rows as { entity_id: string; action: string; at: string; summary: string }[]).filter((e) => e.action !== "create" || !known.has(e.entity_id)).map((e) => ({ at: e.at, summary: e.summary })),
  };
}

const iso = (d: unknown) => {
  if (typeof d === "string") return d;
  const x = d as Date;
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

/** «заказов 2, накладных 1» — только то, что есть */
const PARTS = { orders: "заказов", deliveries: "поставок", payments: "оплат", contracts: "договоров", documents: "документов", tasks: "задач", invoices: "накладных", counts: "инвентаризаций", writeoffs: "актов списания", transfers: "перемещений", returns: "возвратов", advances: "авансов" } as const;
const KINDS = Object.keys(PARTS) as (keyof typeof PARTS)[];
export const planSize = (p: UndoPlan) => KINDS.reduce((s, k) => s + p[k].length, 0);

/** Выполнить отмену: мягкое удаление + пересчёт статусов заказов + записи в журнале. Возвращает товары склада, у которых остаток стал меньше нуля */
export async function applyUndo(tx: Tx, p: UndoPlan, actorId: string): Promise<string[]> {
  const now = new Date();
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);
  const why = `отмена действий: ${p.user.name}, ${fmtDate(p.day)}`;
  const upd = async (table: "purchase_orders" | "deliveries" | "payments" | "supplier_contracts" | "documents" | "tasks", list: string[]) => {
    if (list.length) await tx.execute(sql`UPDATE ${sql.raw(table)} SET deleted_at = ${now} WHERE id = ANY(${sql.raw(`ARRAY[${list.map((x) => `'${x.replace(/[^0-9a-f-]/gi, "")}'`).join(",")}]::uuid[]`)})`);
  };
  await upd("deliveries", ids(p.deliveries));
  await upd("payments", ids(p.payments));
  await upd("supplier_contracts", ids(p.contracts));
  await upd("documents", ids(p.documents));
  await upd("tasks", ids(p.tasks));
  await upd("purchase_orders", ids(p.orders));
  const deletedOrders = new Set(ids(p.orders));
  for (const d of p.deliveries) {
    await logActivity(tx, { userId: actorId, action: "delete", entityType: "delivery", entityId: d.id, summary: `Удалена поставка (${why}): ${d.label}` });
    if (!deletedOrders.has(d.orderId)) await logActivity(tx, { userId: actorId, action: "delete", entityType: "order", entityId: d.orderId, summary: `Удалена поставка (${why}): ${d.label}` });
  }
  for (const x of p.payments) if (x.orderId && !deletedOrders.has(x.orderId)) await logActivity(tx, { userId: actorId, action: "delete", entityType: "order", entityId: x.orderId, summary: `Удалена оплата (${why}): ${x.label}` });
  for (const x of p.contracts) await logActivity(tx, { userId: actorId, action: "delete", entityType: "contract", entityId: x.rootId, summary: `${x.label} — перемещён в удалённые (${why})` });
  for (const x of p.documents) await logActivity(tx, { userId: actorId, action: "delete", entityType: x.entityType, entityId: x.entityId, summary: `Удалён документ (${why}): ${x.label}` });
  for (const o of p.orders) await logActivity(tx, { userId: actorId, action: "delete", entityType: "order", entityId: o.id, summary: `Заказ ${o.label} перемещён в удалённые (${why})` });
  // статусы заказов, где убрали поставки
  for (const orderId of new Set(p.deliveries.map((d) => d.orderId).filter((id) => !deletedOrders.has(id)))) await recalcOrderStatus(tx, orderId);
  const note = ` (${why})`;
  for (const x of p.invoices) await setStockDeleted(tx, "stock_invoice", x.id, true, actorId, note);
  for (const x of p.counts) await setStockDeleted(tx, "stock_count", x.id, true, actorId, note);
  for (const x of p.writeoffs) await setStockDeleted(tx, "stock_writeoff", x.id, true, actorId, note);
  const below = new Set<string>();
  for (const x of p.transfers) for (const name of await changeTransfer(tx, x.id, "cancel", actorId, note)) below.add(name);
  for (const x of p.returns) await setReturnDeleted(tx, x.id, true, actorId, note);
  for (const x of p.advances) await setAdvanceDeleted(tx, x.id, true, actorId, note);
  await logActivity(tx, {
    userId: actorId,
    action: "delete",
    entityType: "user",
    entityId: p.user.id,
    summary: `Отменены действия сотрудника ${p.user.name} за ${fmtDate(p.day)}: ${KINDS.filter((k) => p[k].length).map((k) => `${PARTS[k]} ${p[k].length}`).join(", ")}`,
  });
  return [...below];
}

