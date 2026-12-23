import { sql } from "drizzle-orm";
import { db } from "@/db";
import type { SessionUser } from "@/lib/permissions";
import type { ExpectedLine } from "@/lib/expected";
import { ITEM_STATS, orderScope } from "./orders";

/** Заказы, по которым ещё ждём товар */
export const IN_WORK = sql`o.status IN ('SENT','CONFIRMED','AWAITING','PARTIAL')`;

/** Все незакрытые позиции заказов в работе, которые видит сотрудник */
export async function expectedLines(u: SessionUser): Promise<ExpectedLine[]> {
  const res = await db.execute(sql`
    WITH ${ITEM_STATS}
    SELECT o.id AS order_id, o.number, o.order_date, o.invoice_number, o.supplier_id, s.name AS supplier, o.buyer_id,
      ist.product_id, pr.name AS product, pr.unit, ist.qty, ist.delivered, ist.due_date
    FROM item_stats ist
    JOIN purchase_orders o ON o.id = ist.order_id
    JOIN suppliers s ON s.id = o.supplier_id
    JOIN products pr ON pr.id = ist.product_id
    WHERE o.deleted_at IS NULL AND ${orderScope(u)} AND ${IN_WORK} AND NOT ist.is_closed`);
  return (res.rows as { order_id: string; number: number; order_date: string; invoice_number: string | null; supplier_id: string; supplier: string; buyer_id: string | null; product_id: string; product: string; unit: string; qty: string; delivered: string; due_date: string | null }[]).map((r) => ({
    orderId: r.order_id, number: r.number, orderDate: r.order_date, invoiceNumber: r.invoice_number, supplierId: r.supplier_id, supplier: r.supplier, buyerId: r.buyer_id,
    productId: r.product_id, product: r.product, unit: r.unit, qty: Number(r.qty), delivered: Number(r.delivered), due: r.due_date,
  }));
}
