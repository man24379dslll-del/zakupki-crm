import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity, type Changes } from "@/lib/audit";
import { addDays, fmtDate, fmtDateTime, today } from "@/lib/format";
import { UserError } from "@/lib/forms";
import { normKey } from "@/lib/normalize";
import { COUNT_FIELDS, CRM_KINDS, LINE_FIELDS, MOVE_KINDS, MOVES, fieldsOf, lineDiff, lineFields, notReceived, parseGoodsCell, type CountField, type GoodsSheet, type LineField, type Move, type MoveKind } from "@/lib/warehouse/goods";
import { isDate, shortDate } from "@/lib/warehouse/month";
import type { Cell, SaveResult } from "./warehouse";

export type Goods = typeof schema.whGoods.$inferSelect;
type Q = Tx | typeof db;

export const listGoods = (tx: Q = db) => tx.select().from(schema.whGoods).orderBy(asc(schema.whGoods.name));

/** Список и движение меняет кто-то один: иначе два одинаковых товара или затёртые ячейки */
export const lockGoods = (tx: Tx) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:goods'))`);

export interface Balance {
  good: number;
  defect: number;
  /** когда последний раз считали годный товар; null — ни разу */
  countedOn: string | null;
}

const sign = (f: "good" | "defect") => sql.raw(`CASE m.kind ${MOVE_KINDS.map((k) => `WHEN '${k}' THEN ${MOVES[k][f]}`).join(" ")} ELSE 0 END`);

/** День, с которого «Отправлено» и «Возвраты» берутся из заказов СРМ (src/lib/services/crm-sync.ts); null — вносят вручную */
export const CRM_START = "whCrmStart";
export async function crmStart(tx: Q = db): Promise<string | null> {
  const [r] = await tx.select().from(schema.settings).where(eq(schema.settings.key, CRM_START));
  return typeof r?.value === "string" ? r.value : null;
}

/** Всё движение: внесённое за день, перемещения и заказы СРМ с дня начала. Правило для перемещений — то же, что в transferMoves() */
const ALL_MOVES = sql.raw(`(
  SELECT goods_id, date, kind, qty FROM wh_goods_moves
  UNION ALL SELECT l.goods_id, t.sent_on, 'sent', l.sent FROM wh_transfer_lines l JOIN wh_transfers t ON t.id = l.transfer_id WHERE t.deleted_at IS NULL AND t.direction = 'out' AND l.sent > 0
  UNION ALL SELECT l.goods_id, t.received_on, 'income', l.received FROM wh_transfer_lines l JOIN wh_transfers t ON t.id = l.transfer_id WHERE t.deleted_at IS NULL AND t.direction = 'in' AND t.received_on IS NOT NULL AND l.received > 0
  UNION ALL SELECT l.goods_id, t.received_on, 'defect', l.defect FROM wh_transfer_lines l JOIN wh_transfers t ON t.id = l.transfer_id WHERE t.deleted_at IS NULL AND t.direction = 'in' AND t.received_on IS NOT NULL AND l.defect > 0
  UNION ALL SELECT k.goods_id, d.date, d.kind, d.qty * p.qty FROM wh_crm_days d JOIN settings s ON s.key = '${CRM_START}' AND d.date >= (s.value #>> '{}')::date JOIN wh_crm_parts p ON p.product_id = d.product_id
    JOIN wh_crm_links k ON k.key = p.key AND k.goods_id IS NOT NULL AND k.since = (SELECT MAX(x.since) FROM wh_crm_links x WHERE x.key = p.key AND x.since <= d.date)
)`);

/** Остаток на конец дня: последний пересчёт плюс движение после него. То же правило — в ledger() */
export async function balancesAt(date: string, tx: Q = db): Promise<Map<string, Balance>> {
  const last = (f: CountField) => sql`SELECT DISTINCT ON (goods_id) goods_id, date, ${sql.raw(f)} AS n FROM wh_goods_counts WHERE ${sql.raw(f)} IS NOT NULL AND date <= ${date}::date ORDER BY goods_id, date DESC`;
  const res = await tx.execute(sql`
    WITH q AS (${last("qty")}), d AS (${last("defect")})
    SELECT g.id, q.date::text AS counted,
      COALESCE(q.n, 0) + COALESCE(SUM(${sign("good")} * m.qty) FILTER (WHERE m.date > COALESCE(q.date, '-infinity'::date)), 0) AS good,
      COALESCE(d.n, 0) + COALESCE(SUM(${sign("defect")} * m.qty) FILTER (WHERE m.date > COALESCE(d.date, '-infinity'::date)), 0) AS defect
    FROM wh_goods g LEFT JOIN q ON q.goods_id = g.id LEFT JOIN d ON d.goods_id = g.id LEFT JOIN ${ALL_MOVES} m ON m.goods_id = g.id AND m.date <= ${date}::date
    GROUP BY g.id, q.date, q.n, d.date, d.n`);
  return new Map((res.rows as { id: string; counted: string | null; good: string; defect: string }[]).map((r) => [r.id, { good: Number(r.good), defect: Number(r.defect), countedOn: r.counted }]));
}

export interface TurnoverRow {
  g: Goods;
  start: Balance;
  moves: Record<MoveKind, number>;
  /** на сколько остаток поправили пересчёты: конец − начало − движение; первый пересчёт — тоже сюда */
  adjust: number;
  end: Balance;
  /** едет к нам: отправлено, но ещё не принято (на сейчас) */
  coming: number;
}

/** Едет к нам: отправлено, но ещё не принято */
export async function comingNow(): Promise<Map<string, number>> {
  const r = await db.execute(sql`SELECT l.goods_id, SUM(l.sent) AS n FROM wh_transfer_lines l JOIN wh_transfers t ON t.id = l.transfer_id WHERE t.deleted_at IS NULL AND t.direction = 'in' AND t.received_on IS NULL AND l.sent > 0 GROUP BY 1`);
  return new Map((r.rows as { goods_id: string; n: string }[]).map((x) => [x.goods_id, Number(x.n)]));
}

/** Остатки и движение за период по каждому товару */
export async function turnover(from: string, to: string): Promise<TurnoverRow[]> {
  const [goods, start, end, sums, coming] = await Promise.all([
    listGoods(),
    balancesAt(addDays(from, -1)),
    balancesAt(to),
    db.execute(sql`SELECT goods_id, kind, SUM(qty) AS n FROM ${ALL_MOVES} m WHERE date BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2`),
    comingNow(),
  ]);
  const moves = new Map<string, Record<MoveKind, number>>();
  const zero = () => Object.fromEntries(MOVE_KINDS.map((k) => [k, 0])) as Record<MoveKind, number>;
  for (const r of sums.rows as { goods_id: string; kind: MoveKind; n: string }[]) {
    if (!moves.has(r.goods_id)) moves.set(r.goods_id, zero());
    moves.get(r.goods_id)![r.kind] = Number(r.n);
  }
  const none: Balance = { good: 0, defect: 0, countedOn: null };
  return goods.map((g) => {
    const s = start.get(g.id) ?? none;
    const e = end.get(g.id) ?? none;
    const m = moves.get(g.id) ?? zero();
    return { g, start: s, moves: m, end: e, coming: coming.get(g.id) ?? 0, adjust: e.good - s.good - MOVE_KINDS.reduce((a, k) => a + MOVES[k].good * m[k], 0) };
  });
}

/** Ячейки «товар|дата|поле» за день — как на экране */
export async function loadGoodsSheet(kind: "moves" | "count", date: string, tx: Q = db): Promise<Record<string, string>> {
  if (kind === "moves") {
    const rows = await tx.select().from(schema.whGoodsMoves).where(eq(schema.whGoodsMoves.date, date));
    return Object.fromEntries(rows.map((r) => [`${r.goodsId}|${date}|${r.kind}`, String(r.qty)]));
  }
  const rows = await tx.select().from(schema.whGoodsCounts).where(eq(schema.whGoodsCounts.date, date));
  return Object.fromEntries(rows.flatMap((r) => COUNT_FIELDS.flatMap((f) => (r[f] === null ? [] : [[`${r.goodsId}|${date}|${f}`, String(r[f])] as const]))));
}

type Todo = { goodsId: string; field: string; value: number | null }[];

/** Сверяет присланные ячейки «область|поле» с базой: что писать, что изменил кто-то другой */
function compareCells(kind: GoodsSheet, scope: string, fields: Record<string, string>, goods: Map<string, Goods>, current: Record<string, string>, cells: Cell[], force: boolean): { conflicts: string[] } | { todo: Todo; changes: Changes } {
  if (cells.length > 10_000) throw new UserError("Слишком много изменений за один раз: сохраните частями");
  const changes: Changes = {};
  const conflicts: string[] = [];
  const todo: Todo = [];
  const seen = new Set<string>();
  for (const c of cells) {
    const g = goods.get(c.e);
    const [s, field] = c.c.split("|");
    const key = `${c.e}|${c.c}`;
    if (!g || s !== scope || !Object.hasOwn(fields, field ?? "") || seen.has(key)) throw new UserError("Таблица устарела: обновите страницу и повторите");
    seen.add(key);
    const label = `${g.name}, ${fields[field].toLowerCase()}`;
    const next = parseGoodsCell(kind, c.now);
    if (!next) throw new UserError(`${label}: не понимаю «${c.now}». Введите целое число`);
    const have = current[key] ?? "";
    if (have === next.text) continue;
    if (have !== (parseGoodsCell(kind, c.was)?.text ?? "") && !force) conflicts.push(`${label}: сейчас «${have || "пусто"}», вы ставите «${next.text || "пусто"}»`);
    changes[label] = [have || null, next.text || null];
    todo.push({ goodsId: c.e, field, value: next.value });
  }
  return conflicts.length ? { conflicts } : { todo, changes };
}

/** У каких из этих товаров остаток сейчас меньше нуля */
async function belowZero(tx: Tx, ids: string[], goods: Map<string, Goods>) {
  const now = await balancesAt(today(), tx);
  return [...new Set(ids)].filter((id) => now.get(id)!.good < 0 || now.get(id)!.defect < 0).map((id) => goods.get(id)!.name);
}

/** Сохраняет изменённые ячейки одного дня: всё или ничего. Конфликты — как в saveCells */
export async function saveGoodsCells(tx: Tx, kind: "moves" | "count", date: string, cells: Cell[], userId: string, force: boolean): Promise<SaveResult & { below?: string[] }> {
  if (!isDate(date)) throw new UserError("Укажите день");
  if (date > today()) throw new UserError("Этот день ещё не наступил");
  await lockGoods(tx);
  const goods = new Map((await listGoods(tx)).map((g) => [g.id, g]));
  const current = await loadGoodsSheet(kind, date, tx);
  // приход и отправку, внесённые до появления «Перемещений», ещё можно исправить
  const fields = kind === "moves" ? Object.fromEntries(MOVE_KINDS.map((k) => [k, MOVES[k].label])) : fieldsOf(kind);
  const r = compareCells(kind, date, fields, goods, current, cells, force);
  if ("conflicts" in r) return r;
  const { todo, changes } = r;
  if (!todo.length) return { saved: 0 };

  if (kind === "moves") {
    const start = await crmStart(tx);
    if (start && date >= start && todo.some((x) => (CRM_KINDS as string[]).includes(x.field))) throw new UserError(`С ${fmtDate(start)} «${MOVES.shipped.label}» и «${MOVES.returned.label}» программа берёт из заказов СРМ. Очистите эти столбцы: вручную их больше не вносят`);
    const t = schema.whGoodsMoves;
    for (const k of MOVE_KINDS) {
      const gone = todo.filter((x) => x.field === k && x.value === null).map((x) => x.goodsId);
      if (gone.length) await tx.delete(t).where(and(eq(t.date, date), eq(t.kind, k), inArray(t.goodsId, gone)));
    }
    const keep = todo.filter((x) => x.value !== null).map((x) => ({ goodsId: x.goodsId, date, kind: x.field as MoveKind, qty: x.value! }));
    if (keep.length) await tx.insert(t).values(keep).onConflictDoUpdate({ target: [t.goodsId, t.date, t.kind], set: { qty: sql`excluded.qty` } });
  } else {
    const t = schema.whGoodsCounts;
    const rows = new Map<string, { goodsId: string; date: string; qty: number | null; defect: number | null }>();
    for (const x of todo) {
      const read = (f: CountField) => parseGoodsCell("count", current[`${x.goodsId}|${date}|${f}`] ?? "")!.value;
      const r = rows.get(x.goodsId) ?? { goodsId: x.goodsId, date, qty: read("qty"), defect: read("defect") };
      r[x.field as CountField] = x.value;
      rows.set(x.goodsId, r);
    }
    const list = [...rows.values()];
    const gone = list.filter((r) => r.qty === null && r.defect === null).map((r) => r.goodsId);
    const keep = list.filter((r) => r.qty !== null || r.defect !== null);
    if (gone.length) await tx.delete(t).where(and(eq(t.date, date), inArray(t.goodsId, gone)));
    if (keep.length) await tx.insert(t).values(keep).onConflictDoUpdate({ target: [t.goodsId, t.date], set: { qty: sql`excluded.qty`, defect: sql`excluded.defect` } });
  }
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: `goods-${kind}`, summary: `Склад: ${kind === "count" ? "пересчёт товара" : "движение товара"} за ${shortDate(date)}.${date.slice(0, 4)}, изменено ячеек: ${todo.length}`, changes });
  return { saved: todo.length, below: await belowZero(tx, todo.map((x) => x.goodsId), goods) };
}

/** Новые товары одним списком; уже существующие (по названию) пропускаются */
export async function addGoods(tx: Tx, list: { name: string; category?: string | null; channel?: string | null; line?: string | null; mark?: string | null }[], userId: string) {
  await lockGoods(tx);
  const have = new Set((await listGoods(tx)).map((g) => g.key));
  const fresh = list.map((g) => ({ ...g, key: normKey(g.name), createdById: userId })).filter((g) => g.key && !have.has(g.key) && have.add(g.key));
  return fresh.length ? tx.insert(schema.whGoods).values(fresh).returning() : [];
}

/** По товару уже что-то внесено: движение, пересчёт, перемещение (в том числе отменённое) или связь с заказами СРМ */
const USED = sql.raw(`(EXISTS (SELECT 1 FROM wh_goods_moves x WHERE x.goods_id = g.id) OR EXISTS (SELECT 1 FROM wh_goods_counts x WHERE x.goods_id = g.id) OR EXISTS (SELECT 1 FROM wh_transfer_lines x WHERE x.goods_id = g.id) OR EXISTS (SELECT 1 FROM wh_crm_links x WHERE x.goods_id = g.id AND (NOT x.auto OR EXISTS (SELECT 1 FROM settings s WHERE s.key = '${CRM_START}'))))`);

export interface GoodsImport {
  id: string;
  at: string;
  who: string | null;
  free: number;
  used: number;
}
/** Загрузки списка из Excel, которые ещё можно отменить. Товары загрузки и запись журнала созданы одной транзакцией, поэтому время у них совпадает точно */
export async function goodsImports(tx: Tx | typeof db = db, id?: string) {
  return (
    await tx.execute(sql`SELECT l.id, l.created_at AS at, u.name AS who, COUNT(*) FILTER (WHERE NOT ${USED})::int AS free, COUNT(*) FILTER (WHERE ${USED})::int AS used
      FROM activity_logs l JOIN wh_goods g ON g.created_at = l.created_at LEFT JOIN users u ON u.id = l.user_id
      WHERE l.action = 'import' AND l.entity_type = 'warehouse' AND l.entity_id = 'goods' AND ${id ? sql`l.id = ${id}` : sql`TRUE`}
      GROUP BY l.id, u.name HAVING COUNT(*) FILTER (WHERE NOT ${USED}) > 0 ORDER BY l.created_at DESC LIMIT 5`)
  ).rows as unknown as GoodsImport[];
}

/** Убирает товары одной загрузки; те, по которым уже есть числа, остаются */
export async function undoGoodsImport(tx: Tx, id: string, userId: string) {
  await lockGoods(tx);
  const [l] = await goodsImports(tx, id);
  if (!l) throw new UserError("Эту загрузку уже отменили: обновите страницу");
  const gone = (await tx.execute(sql`DELETE FROM wh_goods g USING activity_logs l WHERE l.id = ${id} AND g.created_at = l.created_at AND NOT ${USED} RETURNING g.id`)).rows.length;
  await logActivity(tx, { userId, action: "delete", entityType: "warehouse", entityId: "goods", summary: `Склад: отменена загрузка списка товаров от ${fmtDateTime(l.at)}${l.who ? ` (${l.who})` : ""}, убрано: ${gone}${l.used ? `, осталось с внесёнными числами: ${l.used}` : ""}` });
  return { gone, kept: l.used };
}

export async function goodsHistory(id: string) {
  const [g] = await db.select().from(schema.whGoods).where(eq(schema.whGoods.id, id));
  if (!g) return null;
  const [moves, counts] = await Promise.all([
    db.execute(sql`SELECT date::text AS date, kind, qty FROM ${ALL_MOVES} m WHERE goods_id = ${id}`).then((r) => r.rows as unknown as Move[]),
    db.select().from(schema.whGoodsCounts).where(eq(schema.whGoodsCounts.goodsId, id)),
  ]);
  return { g, moves, counts };
}

/** Что показал пересчёт за день: факт против учёта. Товары, которые считали впервые, — без разницы */
export async function countResult(date: string) {
  const [prev, moves, counts] = await Promise.all([
    balancesAt(addDays(date, -1)),
    db.execute(sql`SELECT goods_id AS "goodsId", kind, qty FROM ${ALL_MOVES} m WHERE date = ${date}::date`).then((r) => r.rows as unknown as { goodsId: string; kind: MoveKind; qty: number }[]),
    db.select({ c: schema.whGoodsCounts, name: schema.whGoods.name }).from(schema.whGoodsCounts).innerJoin(schema.whGoods, eq(schema.whGoods.id, schema.whGoodsCounts.goodsId)).where(eq(schema.whGoodsCounts.date, date)).orderBy(asc(schema.whGoods.name)),
  ]);
  return counts.flatMap(({ c, name }) => {
    const p = prev.get(c.goodsId);
    if (c.qty === null || !p?.countedOn) return [];
    const book = p.good + moves.filter((m) => m.goodsId === c.goodsId).reduce((a, m) => a + MOVES[m.kind].good * m.qty, 0);
    return [{ id: c.goodsId, name, book, fact: c.qty, diff: c.qty - book }];
  });
}

// ---------- перемещения ----------
export type Transfer = typeof schema.whTransfers.$inferSelect;
export type TransferLine = typeof schema.whTransferLines.$inferSelect;
export const transferNo = (n: number) => `П-${n}`;
export const transferTitle = (t: Pick<Transfer, "number" | "direction" | "partner">) => `${transferNo(t.number)}, ${t.direction === "in" ? "к нам с" : "от нас на"} «${t.partner}»`;

export async function listTransfers() {
  const [list, lines] = await Promise.all([
    db.select().from(schema.whTransfers).orderBy(desc(schema.whTransfers.sentOn), desc(schema.whTransfers.number)),
    db.select().from(schema.whTransferLines),
  ]);
  const by = new Map<string, TransferLine[]>();
  for (const l of lines) by.set(l.transferId, [...(by.get(l.transferId) ?? []), l]);
  return list.map((t) => ({ t, lines: by.get(t.id) ?? [] }));
}

export async function getTransfer(id: string, tx: Q = db) {
  const [t] = await tx.select().from(schema.whTransfers).where(eq(schema.whTransfers.id, id));
  return t ? { t, lines: await tx.select().from(schema.whTransferLines).where(eq(schema.whTransferLines.transferId, id)) } : null;
}

export const lineValues = (lines: TransferLine[]) => Object.fromEntries(lines.flatMap((l) => LINE_FIELDS.flatMap((f) => (l[f] === null ? [] : [[`${l.goodsId}|${l.transferId}|${f}`, String(l[f])] as const]))));

/** Замок и проверка: править можно только перемещение, которое ещё не принято и не отменено */
export async function openTransfer(tx: Tx, id: string) {
  await lockGoods(tx);
  const d = await getTransfer(id, tx);
  if (!d) throw new UserError("Перемещение не найдено");
  if (d.t.deletedAt) throw new UserError("Перемещение отменено. Чтобы исправить, сначала верните его");
  if (d.t.receivedOn) throw new UserError("Перемещение уже принято. Чтобы исправить, сначала отмените приёмку");
  return d;
}

/** Строки перемещения: отправлено, пришло, брак. Пока не принято */
export async function saveTransferCells(tx: Tx, id: string, cells: Cell[], userId: string, force: boolean): Promise<SaveResult & { below?: string[] }> {
  const { t, lines } = await openTransfer(tx, id);
  const goods = new Map((await listGoods(tx)).map((g) => [g.id, g]));
  const r = compareCells("transfer", id, lineFields(t.direction), goods, lineValues(lines), cells, force);
  if ("conflicts" in r) return r;
  if (!r.todo.length) return { saved: 0 };
  const rows = new Map(lines.map((l) => [l.goodsId, { ...l }]));
  for (const x of r.todo) {
    const row = rows.get(x.goodsId) ?? { transferId: id, goodsId: x.goodsId, sent: null, received: null, defect: null };
    row[x.field as LineField] = x.value;
    rows.set(x.goodsId, row);
  }
  const touched = [...new Set(r.todo.map((x) => x.goodsId))].map((g) => rows.get(g)!);
  const wrong = touched.find((l) => (l.defect ?? 0) > (l.received ?? 0));
  if (wrong) throw new UserError(`${goods.get(wrong.goodsId)!.name}: брака больше, чем пришло. В «Пришло» пишут всё вместе с браком`);
  const T = schema.whTransferLines;
  const gone = touched.filter((l) => LINE_FIELDS.every((f) => l[f] === null)).map((l) => l.goodsId);
  const keep = touched.filter((l) => !gone.includes(l.goodsId));
  if (gone.length) await tx.delete(T).where(and(eq(T.transferId, id), inArray(T.goodsId, gone)));
  if (keep.length) await tx.insert(T).values(keep).onConflictDoUpdate({ target: [T.transferId, T.goodsId], set: { sent: sql`excluded.sent`, received: sql`excluded.received`, defect: sql`excluded.defect` } });
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: id, summary: `Склад: ${transferTitle(t)}, изменено ячеек: ${r.todo.length}`, changes: r.changes });
  return { saved: r.todo.length, below: t.direction === "out" ? await belowZero(tx, touched.map((l) => l.goodsId), goods) : [] };
}

/** Перемещения, которые изменили остаток в этот день */
export async function transfersOn(date: string) {
  return (await listTransfers()).filter(({ t }) => !t.deletedAt && (t.direction === "out" ? t.sentOn : t.receivedOn) === date);
}

/** Приёмка: у нас — товар пришёл, у другого склада — его приняли. Где не указали, сколько пришло, — спрашивает и ставит «сколько отправлено» */
export async function receiveTransfer(tx: Tx, id: string, on: string, userId: string, fill: boolean): Promise<{ ask: string[] } | { diff: number }> {
  const { t, lines } = await openTransfer(tx, id);
  if (!isDate(on)) throw new UserError("Укажите день приёмки");
  if (on > today()) throw new UserError("День приёмки ещё не наступил");
  if (on < t.sentOn) throw new UserError("День приёмки раньше, чем день отправки");
  if (!lines.some((l) => l.sent || l.received)) throw new UserError("В перемещении нет товара: впишите его и сохраните таблицу");
  const empty = notReceived(lines);
  if (empty.length && !fill) {
    const names = new Map((await listGoods(tx)).map((g) => [g.id, g.name]));
    return { ask: empty.map((l) => `${names.get(l.goodsId)}: ${l.sent}`) };
  }
  const T = schema.whTransferLines;
  if (empty.length) await tx.update(T).set({ received: sql`${T.sent}` }).where(and(eq(T.transferId, id), inArray(T.goodsId, empty.map((l) => l.goodsId))));
  await tx.update(schema.whTransfers).set({ receivedOn: on }).where(eq(schema.whTransfers.id, id));
  const diff = lines.filter((l) => l.received !== null && lineDiff(l)).length;
  await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: id, summary: `Склад: ${transferTitle(t)} — принято${diff ? `, не сошлось товаров: ${diff}` : ""}`, changes: { "Принято": [null, on] } });
  return { diff };
}

/** Отмена приёмки, отмена и возврат перемещения. Возвращает товары, у которых остаток стал меньше нуля */
export async function changeTransfer(tx: Tx, id: string, what: "unreceive" | "cancel" | "restore", userId: string, why = "") {
  await lockGoods(tx);
  const d = await getTransfer(id, tx);
  if (!d) throw new UserError("Перемещение не найдено");
  const { t, lines } = d;
  if (what === "unreceive" ? !t.receivedOn || t.deletedAt : what === "cancel" ? t.deletedAt : !t.deletedAt) throw new UserError("Перемещение уже изменил кто-то другой: обновите страницу");
  await tx.update(schema.whTransfers).set(what === "unreceive" ? { receivedOn: null } : { deletedAt: what === "cancel" ? new Date() : null }).where(eq(schema.whTransfers.id, id));
  const word = { unreceive: "отменена приёмка", cancel: "отменено", restore: "возвращено" }[what];
  await logActivity(tx, { userId, action: what === "cancel" ? "delete" : what === "restore" ? "restore" : "update", entityType: "warehouse", entityId: id, summary: `Склад: ${transferTitle(t)} — ${word}${why}`, changes: what === "unreceive" ? { "Принято": [t.receivedOn, null] } : undefined });
  return belowZero(tx, lines.map((l) => l.goodsId), new Map((await listGoods(tx)).map((g) => [g.id, g])));
}
