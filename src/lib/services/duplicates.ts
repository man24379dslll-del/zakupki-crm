import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { dupReasons, isDupPair, type DupOrder, type DupReason } from "@/lib/duplicates";
import { fmtDate, fmtMoney, orderNo } from "@/lib/format";
import { findProductExact } from "./refs";

interface Row extends DupOrder {
  id: string;
  number: number;
  buyerId: string | null;
  buyerName: string | null;
  amount: number;
}

/** Действующие заказы (без удалённых и отменённых) со всем, что нужно для сравнения. Видимость здесь не ограничена: чужой дубль тоже дубль */
async function loadOrders(where: SQL): Promise<Row[]> {
  const rows = (await db.execute(sql`
    SELECT o.id, o.number, o.supplier_id, o.order_date::text AS order_date, o.invoice_number, o.invoice_date::text AS invoice_date, o.buyer_id, o.contract_id, u.name AS buyer_name,
      COALESCE(i.amount, 0)::float AS amount, COALESCE(i.items, '[]'::json) AS items
    FROM purchase_orders o
    LEFT JOIN users u ON u.id = o.buyer_id
    LEFT JOIN LATERAL (
      SELECT SUM(poi.qty * COALESCE(poi.price, 0)) AS amount, json_agg(json_build_object('productId', poi.product_id, 'qty', poi.qty::float)) AS items
      FROM purchase_order_items poi WHERE poi.order_id = o.id) i ON TRUE
    WHERE o.deleted_at IS NULL AND o.status <> 'CANCELLED' AND ${where}
    ORDER BY o.number`)).rows as { id: string; number: number; supplier_id: string; order_date: string; invoice_number: string | null; invoice_date: string | null; buyer_id: string | null; contract_id: string | null; buyer_name: string | null; amount: number; items: Row["items"] }[];
  // новый заказ, созданный переносом части, → заказ, из которого он выделен
  const parent = new Map(
    ((await db.execute(sql`SELECT order_id, new_order_id FROM order_transfers WHERE new_order_id IS NOT NULL`)).rows as { order_id: string; new_order_id: string }[]).map((t) => [t.new_order_id, t.order_id]),
  );
  const root = (id: string) => {
    let x = id;
    for (let p = parent.get(x); p; p = parent.get(x)) x = p;
    return x;
  };
  return rows.map((r) => ({
    id: r.id, number: r.number, supplierId: r.supplier_id, orderDate: r.order_date, invoiceNumber: r.invoice_number, invoiceDate: r.invoice_date,
    buyerId: r.buyer_id, buyerName: r.buyer_name, amount: r.amount, items: r.items, group: root(r.id), contractId: r.contract_id,
  }));
}

const REASON: Record<DupReason, string> = { invoice: "тот же номер счёта", goods: "те же товары и количество" };

/**
 * Предупреждение о похожих заказах или null. Чужой заказ (если нет права видеть все) — только номер, дата и закупщик, без суммы.
 * key — отпечаток показанного: подтверждение действует только для этих заказов.
 */
function warning(u: SessionUser, found: { o: Row; why: DupReason[] }[]): { text: string; key: string } | null {
  if (!found.length) return null;
  const last = found.slice(-5).reverse();
  const lines = last.map(({ o, why }) => {
    const mine = can(u, PERMS.ordersViewAll) || o.buyerId === u.id;
    return `• ${orderNo(o.number)} от ${fmtDate(o.orderDate)}${mine ? ` на ${fmtMoney(o.amount)}` : ""}, закупщик: ${o.buyerName ?? "не назначен"} — ${why.map((w) => REASON[w]).join(", ")}`;
  });
  if (found.length > last.length) lines.push(`и ещё ${found.length - last.length}`);
  return { text: `У этого поставщика уже есть похожий заказ:\n${lines.join("\n")}`, key: `dup:${found.map((f) => f.o.number).join(",")}` };
}

/** Новый заказ: есть ли у поставщика такой же */
export async function similarToNew(u: SessionUser, d: Omit<DupOrder, "items"> & { items: { name: string; qty: number }[] }) {
  const items = await Promise.all(d.items.map(async (i) => ({ productId: (await findProductExact(db, i.name))?.id ?? null, qty: i.qty })));
  const draft: DupOrder = { ...d, items };
  const rows = await loadOrders(sql`o.supplier_id = ${d.supplierId}`);
  return warning(u, rows.map((o) => ({ o, why: dupReasons(draft, o) })).filter((x) => x.why.length));
}

/** Правка реквизитов: предупреждаем только о сходстве, которое появилось из-за этой правки */
export async function similarAfterEdit(u: SessionUser, orderId: string, next: Pick<DupOrder, "supplierId" | "orderDate" | "invoiceNumber" | "invoiceDate">) {
  const [cur] = await loadOrders(sql`o.id = ${orderId}`);
  if (!cur) return null; // отменённый заказ
  const rows = (await loadOrders(sql`o.supplier_id = ${next.supplierId}`)).filter((o) => o.id !== orderId);
  return warning(u, rows.map((o) => ({ o, why: dupReasons({ ...cur, ...next }, o).filter((w) => !dupReasons(cur, o).includes(w)) })).filter((x) => x.why.length));
}

/** Пометки для списка: id заказа → на какие заказы он похож. Без списка поставщиков — по всем заказам */
export async function duplicateMarks(supplierIds?: string[]): Promise<Map<string, { number: number; buyerName: string | null }[]>> {
  const out = new Map<string, { number: number; buyerName: string | null }[]>();
  if (supplierIds && !supplierIds.length) return out;
  const rows = await loadOrders(supplierIds ? sql`o.supplier_id IN (${sql.join([...new Set(supplierIds)].map((i) => sql`${i}`), sql`, `)})` : sql`TRUE`);
  const bySupplier = new Map<string, Row[]>();
  for (const r of rows) bySupplier.set(r.supplierId, [...(bySupplier.get(r.supplierId) ?? []), r]);
  const add = (a: Row, b: Row) => out.set(a.id, [...(out.get(a.id) ?? []), { number: b.number, buyerName: b.buyerName }]);
  for (const list of bySupplier.values())
    list.forEach((a, i) => {
      for (const b of list.slice(i + 1)) if (isDupPair(a, b)) add(a, b), add(b, a);
    });
  return out;
}

/** Условие для фильтра «Возможные дубли» */
export async function duplicatesWhere(): Promise<SQL> {
  const ids = [...(await duplicateMarks()).keys()];
  return ids.length ? sql`o.id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql`FALSE`;
}
