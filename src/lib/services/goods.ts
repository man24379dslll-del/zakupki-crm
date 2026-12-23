import "server-only";
import { and, asc, between, eq, inArray, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity, type Changes } from "@/lib/audit";
import { addDays, today } from "@/lib/format";
import { UserError } from "@/lib/forms";
import { normKey } from "@/lib/normalize";
import { COUNT_FIELDS, fieldsOf, MOVE_KINDS, MOVES, parseGoodsCell, type CountField, type GoodsSheet, type MoveKind } from "@/lib/warehouse/goods";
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

/** Остаток на конец дня: последний пересчёт плюс движение после него. То же правило — в ledger() */
export async function balancesAt(date: string, tx: Q = db): Promise<Map<string, Balance>> {
  const last = (f: CountField) => sql`SELECT DISTINCT ON (goods_id) goods_id, date, ${sql.raw(f)} AS n FROM wh_goods_counts WHERE ${sql.raw(f)} IS NOT NULL AND date <= ${date}::date ORDER BY goods_id, date DESC`;
  const res = await tx.execute(sql`
    WITH q AS (${last("qty")}), d AS (${last("defect")})
    SELECT g.id, q.date::text AS counted,
      COALESCE(q.n, 0) + COALESCE(SUM(${sign("good")} * m.qty) FILTER (WHERE m.date > COALESCE(q.date, '-infinity'::date)), 0) AS good,
      COALESCE(d.n, 0) + COALESCE(SUM(${sign("defect")} * m.qty) FILTER (WHERE m.date > COALESCE(d.date, '-infinity'::date)), 0) AS defect
    FROM wh_goods g LEFT JOIN q ON q.goods_id = g.id LEFT JOIN d ON d.goods_id = g.id LEFT JOIN wh_goods_moves m ON m.goods_id = g.id AND m.date <= ${date}::date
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
}

/** Остатки и движение за период по каждому товару */
export async function turnover(from: string, to: string): Promise<TurnoverRow[]> {
  const [goods, start, end, sums] = await Promise.all([
    listGoods(),
    balancesAt(addDays(from, -1)),
    balancesAt(to),
    db.execute(sql`SELECT goods_id, kind, SUM(qty) AS n FROM wh_goods_moves WHERE date BETWEEN ${from}::date AND ${to}::date GROUP BY 1, 2`),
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
    return { g, start: s, moves: m, end: e, adjust: e.good - s.good - MOVE_KINDS.reduce((a, k) => a + MOVES[k].good * m[k], 0) };
  });
}

/** Ячейки «товар|дата|поле» за день — как на экране */
export async function loadGoodsSheet(kind: GoodsSheet, date: string, tx: Q = db): Promise<Record<string, string>> {
  if (kind === "moves") {
    const rows = await tx.select().from(schema.whGoodsMoves).where(eq(schema.whGoodsMoves.date, date));
    return Object.fromEntries(rows.map((r) => [`${r.goodsId}|${date}|${r.kind}`, String(r.qty)]));
  }
  const rows = await tx.select().from(schema.whGoodsCounts).where(eq(schema.whGoodsCounts.date, date));
  return Object.fromEntries(rows.flatMap((r) => COUNT_FIELDS.flatMap((f) => (r[f] === null ? [] : [[`${r.goodsId}|${date}|${f}`, String(r[f])] as const]))));
}

/** Сохраняет изменённые ячейки одного дня: всё или ничего. Конфликты — как в saveCells */
export async function saveGoodsCells(tx: Tx, kind: GoodsSheet, date: string, cells: Cell[], userId: string, force: boolean): Promise<SaveResult & { below?: string[] }> {
  if (!isDate(date)) throw new UserError("Укажите день");
  if (date > today()) throw new UserError("Этот день ещё не наступил");
  if (cells.length > 10_000) throw new UserError("Слишком много изменений за один раз: сохраните частями");
  await lockGoods(tx);
  const goods = new Map((await listGoods(tx)).map((g) => [g.id, g]));
  const current = await loadGoodsSheet(kind, date, tx);
  const fields = fieldsOf(kind);
  const changes: Changes = {};
  const conflicts: string[] = [];
  const todo: { goodsId: string; field: string; value: number | null }[] = [];
  const seen = new Set<string>();
  for (const c of cells) {
    const g = goods.get(c.e);
    const [d, field] = c.c.split("|");
    const key = `${c.e}|${c.c}`;
    if (!g || d !== date || !Object.hasOwn(fields, field ?? "") || seen.has(key)) throw new UserError("Таблица устарела: обновите страницу и повторите");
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
  if (conflicts.length) return { conflicts };
  if (!todo.length) return { saved: 0 };

  if (kind === "moves") {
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
  const now = await balancesAt(today(), tx);
  const below = [...new Set(todo.map((x) => x.goodsId))].filter((id) => now.get(id)!.good < 0 || now.get(id)!.defect < 0).map((id) => goods.get(id)!.name);
  return { saved: todo.length, below };
}

/** Новые товары одним списком; уже существующие (по названию) пропускаются */
export async function addGoods(tx: Tx, list: { name: string; category?: string | null; channel?: string | null; mark?: string | null }[], userId: string) {
  await lockGoods(tx);
  const have = new Set((await listGoods(tx)).map((g) => g.key));
  const fresh = list.map((g) => ({ ...g, key: normKey(g.name), createdById: userId })).filter((g) => g.key && !have.has(g.key) && have.add(g.key));
  return fresh.length ? tx.insert(schema.whGoods).values(fresh).returning() : [];
}

export async function goodsHistory(id: string) {
  const [g] = await db.select().from(schema.whGoods).where(eq(schema.whGoods.id, id));
  if (!g) return null;
  const [moves, counts] = await Promise.all([
    db.select().from(schema.whGoodsMoves).where(eq(schema.whGoodsMoves.goodsId, id)),
    db.select().from(schema.whGoodsCounts).where(eq(schema.whGoodsCounts.goodsId, id)),
  ]);
  return { g, moves, counts };
}

/** Что показал пересчёт за день: факт против учёта. Товары, которые считали впервые, — без разницы */
export async function countResult(date: string) {
  const [prev, moves, counts] = await Promise.all([
    balancesAt(addDays(date, -1)),
    db.select().from(schema.whGoodsMoves).where(between(schema.whGoodsMoves.date, date, date)),
    db.select({ c: schema.whGoodsCounts, name: schema.whGoods.name }).from(schema.whGoodsCounts).innerJoin(schema.whGoods, eq(schema.whGoods.id, schema.whGoodsCounts.goodsId)).where(eq(schema.whGoodsCounts.date, date)).orderBy(asc(schema.whGoods.name)),
  ]);
  return counts.flatMap(({ c, name }) => {
    const p = prev.get(c.goodsId);
    if (c.qty === null || !p?.countedOn) return [];
    const book = p.good + moves.filter((m) => m.goodsId === c.goodsId).reduce((a, m) => a + MOVES[m.kind].good * m.qty, 0);
    return [{ id: c.goodsId, name, book, fact: c.qty, diff: c.qty - book }];
  });
}
