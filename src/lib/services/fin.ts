import "server-only";
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { today } from "@/lib/format";
import { deskFinder, type Channel, type Direction, type HandRow, type RequestStatus, type TransferStatus } from "@/lib/fin/rules";
import { can, PERMS, seesAllFin, type SessionUser } from "@/lib/permissions";
import { deskScope, isId } from "./fin-access";

type Q = Tx | typeof db;
/** Все операции с деньгами идут по очереди: остаток проверяется и меняется без гонки */
export const lockFin = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('fin'))`);
/** Статья, на которую вносятся деньги по заказам; создаётся миграцией */
export const ORDERS_ARTICLE = "Выручка по заказам";

export type Desk = typeof schema.finDesks.$inferSelect;
/**
 * Всё движение денег. Расход — в день оплаты, перевод уходит в день отправки, приходит в день подтверждения.
 * Движение раньше дня начала кассы не считается: оно уже в сумме на начало
 */
export const FIN_MOVES = sql`
  SELECT m.* FROM (
    SELECT r.desk_id, r.paid_on AS day, CASE WHEN r.direction = 'IN' THEN r.amount ELSE -r.amount END AS sum, 'request' AS kind, r.id AS ref, r.number, r.created_at FROM fin_requests r WHERE r.status = 'DONE'
    UNION ALL SELECT t.from_id, t.sent_on, -t.amount, 'out', t.id, t.number, t.created_at FROM fin_transfers t WHERE t.status <> 'CANCELLED'
    UNION ALL SELECT t.to_id, t.received_on, t.amount, 'in', t.id, t.number, t.created_at FROM fin_transfers t WHERE t.status = 'DONE'
  ) m JOIN fin_desks md ON md.id = m.desk_id AND m.day >= md.start_on`;

/** Сколько сейчас должно быть в кассе */
export async function balanceOf(deskId: string, tx: Q = db): Promise<number> {
  const [r] = (await tx.execute(sql`SELECT d.start_sum + COALESCE((SELECT SUM(m.sum) FROM (${FIN_MOVES}) m WHERE m.desk_id = d.id), 0) AS sum FROM fin_desks d WHERE d.id = ${deskId}`)).rows as { sum: string }[];
  return Number(r?.sum ?? 0);
}

export async function getDesk(id: string, tx: Q = db): Promise<Desk | null> {
  if (!isId(id)) return null;
  const [d] = await tx.select().from(schema.finDesks).where(eq(schema.finDesks.id, id));
  return d ?? null;
}

export interface DeskRow {
  id: string;
  name: string;
  kind: "CASH" | "ACCOUNT";
  active: boolean;
  people: string | null;
  balance: number;
  toPay: number;
  review: number;
  incoming: number;
  check: { at: Date; diff: number } | null;
}
export async function deskRows(u: SessionUser, tx: Q = db): Promise<DeskRow[]> {
  const res = await tx.execute(sql`
    SELECT d.id, d.name, d.kind, d.is_active AS active,
      (SELECT string_agg(us.name, ', ' ORDER BY us.name) FROM fin_desk_users du JOIN users us ON us.id = du.user_id WHERE du.desk_id = d.id) AS people,
      d.start_sum + COALESCE(b.sum, 0) AS balance,
      COALESCE((SELECT SUM(r.amount) FROM fin_requests r WHERE r.desk_id = d.id AND r.status = 'TO_PAY'), 0) AS to_pay,
      (SELECT COUNT(*) FROM fin_requests r WHERE r.desk_id = d.id AND r.status = 'REVIEW')::int AS review,
      COALESCE((SELECT SUM(t.amount) FROM fin_transfers t WHERE t.to_id = d.id AND t.status = 'PATH'), 0) AS incoming,
      c.created_at AS check_at, c.counted - c.expected AS check_diff
    FROM fin_desks d
    LEFT JOIN (SELECT m.desk_id, SUM(m.sum) AS sum FROM (${FIN_MOVES}) m GROUP BY 1) b ON b.desk_id = d.id
    LEFT JOIN LATERAL (SELECT * FROM fin_checks x WHERE x.desk_id = d.id ORDER BY x.created_at DESC LIMIT 1) c ON TRUE
    WHERE ${deskScope(u, sql`d.id`)} ORDER BY d.is_active DESC, d.kind, d.name`);
  return (res.rows as Record<string, unknown>[]).map((r) => ({
    id: String(r.id), name: String(r.name), kind: r.kind as DeskRow["kind"], active: !!r.active, people: (r.people as string) ?? null,
    balance: Number(r.balance), toPay: Number(r.to_pay), review: Number(r.review), incoming: Number(r.incoming),
    check: r.check_at ? { at: new Date(r.check_at as string), diff: Number(r.check_diff) } : null,
  }));
}

/** Кассы, в которые сотрудник может вносить: назначенные, а согласующему — все действующие */
export async function writableDesks(u: SessionUser, tx: Q = db) {
  const res = await tx.execute(sql`SELECT d.id, d.name FROM fin_desks d WHERE d.is_active AND (${can(u, PERMS.finManage)} OR ${deskScope(u, sql`d.id`, true)}) ORDER BY d.kind, d.name`);
  return res.rows as { id: string; name: string }[];
}
export const activeDesks = (tx: Q = db) => tx.select({ id: schema.finDesks.id, name: schema.finDesks.name }).from(schema.finDesks).where(eq(schema.finDesks.isActive, true)).orderBy(asc(schema.finDesks.name));
export const articles = (tx: Q = db) => tx.select().from(schema.finArticles).orderBy(asc(schema.finArticles.direction), asc(schema.finArticles.name));

// ---------- заявки ----------
export interface RequestRow {
  id: string;
  number: number;
  desk_id: string;
  desk: string;
  direction: Direction;
  article_id: string;
  article: string;
  amount: string;
  period: string;
  due_on: string;
  paid_on: string | null;
  counterparty: string | null;
  comment: string | null;
  status: RequestStatus;
  source: "manual" | "orders";
  note: string | null;
  version: number;
  created_by: string | null;
  created_by_id: string | null;
  created_at: string;
  decided_by: string | null;
  paid_by: string | null;
  files: number;
}
const REQUEST = sql`SELECT r.id, r.number, r.desk_id, d.name AS desk, r.direction, r.article_id, a.name AS article, r.amount, r.period, r.due_on::text AS due_on, r.paid_on::text AS paid_on, r.counterparty, r.comment, r.status, r.source, r.note, r.version,
    cu.name AS created_by, r.created_by_id, r.created_at, du.name AS decided_by, pu.name AS paid_by,
    (SELECT COUNT(*) FROM documents x WHERE x.entity_type = 'fin_request' AND x.entity_id = r.id AND x.deleted_at IS NULL)::int AS files
  FROM fin_requests r JOIN fin_desks d ON d.id = r.desk_id JOIN fin_articles a ON a.id = r.article_id
  LEFT JOIN users cu ON cu.id = r.created_by_id LEFT JOIN users du ON du.id = r.decided_by_id LEFT JOIN users pu ON pu.id = r.paid_by_id`;

export async function getRequest(id: string, tx: Q = db): Promise<RequestRow | null> {
  if (!isId(id)) return null;
  return ((await tx.execute(sql`${REQUEST} WHERE r.id = ${id}`)).rows[0] as unknown as RequestRow) ?? null;
}

const STATUSES: RequestStatus[] = ["DRAFT", "REVIEW", "RETURNED", "TO_PAY", "DONE", "REJECTED", "CANCELLED"];
export interface RequestFilter {
  desk: string;
  direction: string;
  article: string;
  status: string;
  from: string;
  to: string;
  q: string;
}
export async function listRequests(u: SessionUser, f: RequestFilter, limit: number, offset: number) {
  const w: SQL[] = [deskScope(u, sql`r.desk_id`)];
  if (isId(f.desk)) w.push(sql`r.desk_id = ${f.desk}`);
  if (f.direction === "IN" || f.direction === "OUT") w.push(sql`r.direction = ${f.direction}`);
  if (isId(f.article)) w.push(sql`r.article_id = ${f.article}`);
  // отменённые и отклонённые — только по выбору: в суммах они не нужны
  if (STATUSES.includes(f.status as RequestStatus)) w.push(sql`r.status = ${f.status}`);
  else w.push(sql`r.status NOT IN ('CANCELLED', 'REJECTED')`);
  const day = sql`COALESCE(r.paid_on, r.due_on)`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(f.from)) w.push(sql`${day} >= ${f.from}::date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(f.to)) w.push(sql`${day} <= ${f.to}::date`);
  const q = f.q.trim().replace(/^ф-?(?=\d+$)/i, "");
  if (q) w.push(sql`(r.number::text = ${q} OR r.counterparty ILIKE ${`%${q}%`} OR r.comment ILIKE ${`%${q}%`})`);
  const where = sql.join(w, sql` AND `);
  const [rows, sum] = await Promise.all([
    db.execute(sql`${REQUEST} WHERE ${where} ORDER BY (r.status IN ('REVIEW','RETURNED','TO_PAY','DRAFT')) DESC, ${day} DESC, r.number DESC LIMIT ${limit} OFFSET ${offset}`),
    db.execute(sql`SELECT COUNT(*)::int AS total, COALESCE(SUM(r.amount) FILTER (WHERE r.direction = 'IN'), 0) AS income, COALESCE(SUM(r.amount) FILTER (WHERE r.direction = 'OUT'), 0) AS outcome FROM fin_requests r WHERE ${where}`),
  ]);
  const s = sum.rows[0] as { total: number; income: string; outcome: string };
  return { rows: rows.rows as unknown as RequestRow[], total: s.total, income: Number(s.income), outcome: Number(s.outcome) };
}

// ---------- переводы ----------
export interface TransferRow {
  id: string;
  number: number;
  from_id: string;
  from_name: string;
  to_id: string;
  to_name: string;
  amount: string;
  sent_on: string;
  received_on: string | null;
  status: TransferStatus;
  comment: string | null;
  created_by: string | null;
  received_by: string | null;
  from_mine: boolean;
  to_mine: boolean;
}
export async function listTransfers(u: SessionUser, f: { desk: string; status: string; id?: string }, limit: number, offset: number, tx: Q = db) {
  const w: SQL[] = [sql`(${deskScope(u, sql`t.from_id`)} OR ${deskScope(u, sql`t.to_id`)})`];
  if (isId(f.id)) w.push(sql`t.id = ${f.id}`);
  if (isId(f.desk)) w.push(sql`(t.from_id = ${f.desk} OR t.to_id = ${f.desk})`);
  if (["PATH", "DONE", "CANCELLED"].includes(f.status)) w.push(sql`t.status = ${f.status}`);
  const res = await tx.execute(sql`SELECT t.id, t.number, t.from_id, a.name AS from_name, t.to_id, b.name AS to_name, t.amount, t.sent_on::text AS sent_on, t.received_on::text AS received_on, t.status, t.comment, cu.name AS created_by, ru.name AS received_by,
      ${deskScope(u, sql`t.from_id`, true)} AS from_mine, ${deskScope(u, sql`t.to_id`, true)} AS to_mine, COUNT(*) OVER()::int AS total
    FROM fin_transfers t JOIN fin_desks a ON a.id = t.from_id JOIN fin_desks b ON b.id = t.to_id LEFT JOIN users cu ON cu.id = t.created_by_id LEFT JOIN users ru ON ru.id = t.received_by_id
    WHERE ${sql.join(w, sql` AND `)} ORDER BY (t.status = 'PATH') DESC, t.sent_on DESC, t.number DESC LIMIT ${limit} OFFSET ${offset}`);
  const rows = res.rows as unknown as (TransferRow & { total: number })[];
  return { rows, total: rows[0]?.total ?? 0 };
}

// ---------- лента кассы ----------
export interface Move {
  day: string;
  sum: number;
  kind: "request" | "out" | "in";
  ref: string;
  number: number;
  what: string;
  who: string | null;
}
/** Движение кассы за период и остаток на его начало */
export async function deskLedger(desk: Desk, from: string, to: string) {
  const [before, rows] = await Promise.all([
    db.execute(sql`SELECT COALESCE(SUM(m.sum), 0) AS sum FROM (${FIN_MOVES}) m WHERE m.desk_id = ${desk.id} AND m.day < ${from}::date`),
    db.execute(sql`SELECT m.day::text AS day, m.sum, m.kind, m.ref, m.number,
        CASE WHEN m.kind = 'request' THEN a.name WHEN m.kind = 'out' THEN 'В кассу «' || tb.name || '»' ELSE 'Из кассы «' || ta.name || '»' END AS what,
        COALESCE(NULLIF(concat_ws(', ', r.counterparty, r.comment), ''), t.comment) AS who
      FROM (${FIN_MOVES}) m LEFT JOIN fin_requests r ON m.kind = 'request' AND r.id = m.ref LEFT JOIN fin_articles a ON a.id = r.article_id
      LEFT JOIN fin_transfers t ON m.kind <> 'request' AND t.id = m.ref LEFT JOIN fin_desks ta ON ta.id = t.from_id LEFT JOIN fin_desks tb ON tb.id = t.to_id
      WHERE m.desk_id = ${desk.id} AND m.day BETWEEN ${from}::date AND ${to}::date ORDER BY m.day, m.created_at, m.number`),
  ]);
  const open = Number(desk.startSum) + Number((before.rows[0] as { sum: string }).sum);
  return { open, moves: (rows.rows as Record<string, unknown>[]).map((r) => ({ ...r, sum: Number(r.sum) }) as Move) };
}
export const deskChecks = async (deskId: string) =>
  (await db.execute(sql`SELECT c.id, c.counted, c.expected, c.comment, c.created_at, u.name AS who FROM fin_checks c LEFT JOIN users u ON u.id = c.created_by_id WHERE c.desk_id = ${deskId} ORDER BY c.created_at DESC LIMIT 10`)).rows as { id: string; counted: string; expected: string; comment: string | null; created_at: string; who: string | null }[];

// ---------- деньги по заказам ----------
export const FIN_START = "finStart";
/** С какого дня считаем деньги по заказам; null — ещё не включено */
export async function finStart(tx: Q = db): Promise<string | null> {
  const [r] = await tx.select().from(schema.settings).where(eq(schema.settings.key, FIN_START));
  return typeof r?.value === "string" ? r.value : null;
}
export const finAreas = (tx: Q = db) => tx.select().from(schema.finAreas).orderBy(asc(schema.finAreas.region), asc(schema.finAreas.city));

/** Касса × день. Внесённые относятся к кассе, в которую внесли, остальные — к кассе области */
export async function handRows(u: SessionUser, from: string, tx: Q = db): Promise<{ rows: HandRow[]; noSum: number }> {
  const start = await finStart(tx);
  if (!start) return { rows: [], noSum: 0 };
  const [areas, desks, res] = await Promise.all([
    finAreas(tx),
    tx.execute(sql`SELECT d.id, d.start_on::text AS start FROM fin_desks d WHERE ${deskScope(u, sql`d.id`)}`),
    tx.execute(sql`SELECT o.region, o.city, o.delivered_on::text AS day, o.channel, r.desk_id, COUNT(*)::int AS orders, COALESCE(SUM(o.amount), 0) AS sum, COUNT(*) FILTER (WHERE o.amount IS NULL)::int AS no_sum
      FROM fin_orders o LEFT JOIN fin_requests r ON r.id = o.request_id
      WHERE o.delivered_on >= ${start}::date AND (o.request_id IS NULL OR o.delivered_on >= ${from}::date) GROUP BY 1, 2, 3, 4, 5`),
  ]);
  const find = deskFinder(areas);
  const mine = new Map((desks.rows as { id: string; start: string }[]).map((d) => [d.id, d.start]));
  const all = seesAllFin(u);
  let noSum = 0;
  const rows = (res.rows as { region: string; city: string; day: string; channel: Channel; desk_id: string | null; orders: number; sum: string; no_sum: number }[]).flatMap((r) => {
    const deskId = r.desk_id ?? find(r.region, r.city);
    if (deskId ? !mine.has(deskId) || (!r.desk_id && r.day < mine.get(deskId)!) : !all) return [];
    noSum += r.no_sum;
    return [{ deskId, day: r.day, channel: r.channel, handed: !!r.desk_id, orders: r.orders, sum: Number(r.sum) }];
  });
  return { rows, noSum };
}

export interface FinOrderRow {
  id: number;
  channel: Channel;
  day: string;
  region: string;
  city: string;
  amount: number | null;
}
/** Ещё не внесённые заказы этой кассы */
export async function openOrders(desk: Desk, from: string | null, to: string | null, tx: Q = db): Promise<FinOrderRow[]> {
  const start = await finStart(tx);
  if (!start) return [];
  const since = [start, desk.startOn, from ?? start].sort().at(-1)!;
  const [areas, res] = await Promise.all([finAreas(tx), tx.execute(sql`SELECT id, channel, delivered_on::text AS day, region, city, amount FROM fin_orders WHERE request_id IS NULL AND delivered_on BETWEEN ${since}::date AND ${to ?? today()}::date ORDER BY delivered_on, city, id`)]);
  const find = deskFinder(areas);
  return (res.rows as (Omit<FinOrderRow, "amount"> & { amount: string | null })[]).filter((o) => find(o.region, o.city) === desk.id).map((o) => ({ ...o, amount: o.amount === null ? null : Number(o.amount) }));
}
/** Заказы, внесённые заявкой */
export const requestOrders = async (requestId: string) =>
  (await db.select().from(schema.finOrders).where(eq(schema.finOrders.requestId, requestId)).orderBy(asc(schema.finOrders.deliveredOn), asc(schema.finOrders.id))).map((o) => ({ id: o.id, channel: o.channel, day: o.deliveredOn, region: o.region, city: o.city, amount: o.amount === null ? null : Number(o.amount) }) as FinOrderRow);

/** Области из заказов: сколько заказов и в какую кассу идут */
export async function regionStats() {
  const start = await finStart();
  const res = await db.execute(sql`SELECT region, COUNT(*)::int AS orders, COALESCE(SUM(amount), 0) AS sum FROM fin_orders WHERE delivered_on >= ${start ?? "2000-01-01"}::date GROUP BY 1 ORDER BY 2 DESC`);
  return (res.rows as { region: string; orders: number; sum: string }[]).map((r) => ({ ...r, sum: Number(r.sum) }));
}
export const activeArticle = async (id: string, direction: Direction, tx: Q = db) => {
  if (!isId(id)) return null;
  const [a] = await tx.select().from(schema.finArticles).where(and(eq(schema.finArticles.id, id), eq(schema.finArticles.direction, direction)));
  return a ?? null;
};
/** Кто уже сдавал деньги в эту кассу — для подсказки */
export const knownCouriers = async (deskId: string) =>
  ((await db.execute(sql`SELECT counterparty AS name FROM fin_requests WHERE desk_id = ${deskId} AND source = 'orders' AND counterparty IS NOT NULL GROUP BY 1 ORDER BY MAX(created_at) DESC LIMIT 50`)).rows as { name: string }[]).map((r) => r.name);
/** Кого можно назначить на кассу: действующие сотрудники с правом вести кассы */
export const deskPeople = async () =>
  (await db.execute(sql`SELECT us.id, us.name FROM users us JOIN roles r ON r.id = us.role_id WHERE us.is_active AND us.deleted_at IS NULL AND r.code NOT IN ('WAREHOUSE', 'WAREHOUSE_HEAD')
    AND ((${PERMS.finWork} = ANY(r.permissions) AND NOT ${PERMS.finWork} = ANY(us.revoked_permissions)) OR ${PERMS.finWork} = ANY(us.extra_permissions)) ORDER BY us.name`)).rows as { id: string; name: string }[];
/** Склады Lucky Stock, для которых кассы ещё нет */
export const freeWarehouses = async () =>
  (await db.execute(sql`SELECT w.id, w.short_name AS name FROM stock_warehouses w WHERE NOT w.is_ignored AND w.kind <> 'RC' AND NOT EXISTS (SELECT 1 FROM fin_desks d WHERE d.warehouse_id = w.id) ORDER BY w.short_name`)).rows as { id: string; name: string }[];
