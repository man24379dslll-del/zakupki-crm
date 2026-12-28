import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { normKey } from "@/lib/normalize";
import { orderNumber } from "@/lib/warehouse/crm";
import { crmStatus, LINK_ON } from "./crm-sync";

/** Сами заказы СРМ: что отправили и что вернулось по дням. Только показ — остатки считает ALL_MOVES в goods.ts */
export type OrderKind = "shipped" | "returned";
export interface OrderDay {
  date: string;
  /** заказов */
  shipped: number;
  returned: number;
  /** штук: наборы разложены на упаковки */
  shippedQty: number;
  returnedQty: number;
}
export interface OrderRow {
  id: number;
  date: string;
  kind: OrderKind;
  cancelled: boolean;
  /** state: ok — списывается со склада, skip — не ведётся, none — не связан */
  lines: { name: string; qty: number; state: "ok" | "skip" | "none" }[];
}

const between = (col: string, from: string, to: string) => sql`${sql.raw(col)} BETWEEN ${from}::date AND ${to}::date`;

/** Заказы и штуки по дням, новые сверху. Дни без отправок и возвратов не возвращаются */
export async function orderDays(start: string, to: string): Promise<OrderDay[]> {
  // раньше первого дня заказов нет, а штуки приблизительные: они только для среднего расхода
  const { first } = await crmStatus();
  if (!first) return [];
  const from = first > start ? first : start;
  const { rows } = await db.execute(sql`
    SELECT date::text AS date, SUM(shipped)::int AS shipped, SUM(returned)::int AS returned, SUM(sq)::int AS "shippedQty", SUM(rq)::int AS "returnedQty" FROM (
      SELECT sent_on AS date, COUNT(*) AS shipped, 0 AS returned, 0 AS sq, 0 AS rq FROM wh_crm_orders WHERE ${between("sent_on", from, to)} GROUP BY 1
      UNION ALL SELECT returned_on, 0, COUNT(*), 0, 0 FROM wh_crm_orders WHERE ${between("returned_on", from, to)} GROUP BY 1
      UNION ALL SELECT d.date, 0, 0, SUM(CASE WHEN d.kind = 'shipped' THEN d.qty * COALESCE(p.qty, 1) ELSE 0 END), SUM(CASE WHEN d.kind = 'returned' THEN d.qty * COALESCE(p.qty, 1) ELSE 0 END)
        FROM wh_crm_days d LEFT JOIN wh_crm_parts p ON p.product_id = d.product_id WHERE ${between("d.date", from, to)} GROUP BY 1
    ) x GROUP BY 1 ORDER BY 1 DESC`);
  return rows as unknown as OrderDay[];
}

/** Товары СРМ, в названии или составе которых есть все слова */
async function productsLike(words: string[]) {
  const { rows } = await db.execute(sql`
    SELECT c.id, c.name || ' ' || COALESCE(string_agg(DISTINCT p.name, ' '), '') || ' ' || COALESCE(string_agg(DISTINCT g.name, ' '), '') AS text
    FROM wh_crm_products c LEFT JOIN wh_crm_parts p ON p.product_id = c.id LEFT JOIN wh_crm_links k ON k.key = p.key LEFT JOIN wh_goods g ON g.id = k.goods_id GROUP BY c.id, c.name`);
  return (rows as { id: number; text: string }[]).filter((r) => words.every((w) => normKey(r.text).includes(w))).map((r) => r.id);
}

export interface OrderFilter {
  from: string;
  to: string;
  /** номер заказа (ищется за все дни) или слова из названия товара */
  q: string;
  kind: string;
}
/** Список заказов, новые сверху. Заказ, который отправили и вернули в эти дни, — две строки */
export async function orderList(f: OrderFilter, page?: { limit: number; offset: number }): Promise<{ rows: OrderRow[]; total: number }> {
  const number = orderNumber(f.q);
  const words = number ? [] : normKey(f.q).split(" ").filter(Boolean);
  const ids = words.length ? await productsLike(words) : null;
  if (ids && !ids.length) return { rows: [], total: 0 };
  const has = ids ? sql`AND EXISTS (SELECT 1 FROM jsonb_array_elements(items) i WHERE (i->>0)::int IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}))` : sql``;
  const when = (col: string) => (number ? sql`${sql.raw(col)} IS NOT NULL AND id::text LIKE ${number + "%"}` : between(col, f.from, f.to));
  const parts = [
    ...(f.kind === "returned" ? [] : [sql`SELECT id, sent_on AS date, 'shipped' AS kind, false AS cancelled, items FROM wh_crm_orders WHERE ${when("sent_on")} ${has}`]),
    ...(f.kind === "shipped" ? [] : [sql`SELECT id, returned_on AS date, 'returned' AS kind, cancelled, items FROM wh_crm_orders WHERE ${when("returned_on")} ${has}`]),
  ];
  const events = sql.join(parts, sql` UNION ALL `);
  const [count, list] = await Promise.all([
    db.execute(sql`SELECT COUNT(*)::int AS n FROM (${events}) e`),
    db.execute(sql`
      WITH ev AS (SELECT * FROM (${events}) e ORDER BY date DESC, id DESC, kind ${page ? sql`LIMIT ${page.limit} OFFSET ${page.offset}` : sql``}),
      l AS (
        SELECT d.id, d.kind, COALESCE(g.name, p.name, c.name, 'Товар ' || d.product_id) AS name, CASE WHEN g.id IS NOT NULL THEN 'ok' WHEN k.key IS NOT NULL THEN 'skip' ELSE 'none' END AS state, SUM(d.n * COALESCE(p.qty, 1))::int AS qty
        FROM (SELECT ev.id, ev.kind, ev.date, (i->>0)::int AS product_id, (i->>1)::int AS n FROM ev, jsonb_array_elements(ev.items) i) d
        LEFT JOIN wh_crm_parts p ON p.product_id = d.product_id LEFT JOIN wh_crm_products c ON c.id = d.product_id ${LINK_ON} LEFT JOIN wh_goods g ON g.id = k.goods_id
        GROUP BY 1, 2, 3, 4
      ), a AS (SELECT id, kind, json_agg(json_build_object('name', name, 'qty', qty, 'state', state) ORDER BY qty DESC, name) AS lines FROM l GROUP BY 1, 2)
      SELECT ev.id, ev.date::text AS date, ev.kind, ev.cancelled, COALESCE(a.lines, '[]'::json) AS lines FROM ev LEFT JOIN a ON a.id = ev.id AND a.kind = ev.kind ORDER BY ev.date DESC, ev.id DESC, ev.kind`),
  ]);
  return { rows: list.rows as unknown as OrderRow[], total: (count.rows[0] as { n: number }).n };
}

/** Сегодня и вчера — для вкладки «Запас». Заказы ещё не читались — null */
export async function ordersNow(now: string, yesterday: string) {
  const { first } = await crmStatus();
  if (!first) return null;
  const days = await orderDays(yesterday, now);
  const of = (d: string) => days.find((x) => x.date === d) ?? { date: d, shipped: 0, returned: 0, shippedQty: 0, returnedQty: 0 };
  return { today: of(now), yesterday: first <= yesterday ? of(yesterday) : null };
}
