import "server-only";
import { and, asc, between, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity, PAY_LOG, type Changes } from "@/lib/audit";
import { fmtMoney, today } from "@/lib/format";
import { UserError } from "@/lib/forms";
import { calcPay, DEFAULT_PLAN, DEFAULT_TARIFFS, OUTPUT_FIELDS, OUTPUT_LABEL, type OutputField, type PayResult, type Tariffs } from "@/lib/warehouse/pay";
import { daysOf, effective, fmtCount, fmtTime, isDate, monthLabel, monthOf, parseCount, parseTime, SCHEDULE, shortDate, worksIn, type ScheduleCode } from "@/lib/warehouse/month";

export type Employee = typeof schema.whEmployees.$inferSelect;
/** Изменённая ячейка: c — дата, у выработки «дата|поле»; was — что было на экране, now — что ввели */
export interface Cell {
  e: string;
  c: string;
  was: string;
  now: string;
}
export type SheetKind = "timesheet" | "complaints" | "schedule" | "output";

export const listEmployees = () => db.select().from(schema.whEmployees).orderBy(asc(schema.whEmployees.name));

const range = (month: string) => {
  const d = daysOf(month);
  return [d[0], d[d.length - 1]] as const;
};

export async function closedMonth(month: string) {
  const [r] = await db
    .select({ at: schema.whClosedMonths.closedAt, by: schema.users.name })
    .from(schema.whClosedMonths)
    .leftJoin(schema.users, eq(schema.users.id, schema.whClosedMonths.closedById))
    .where(eq(schema.whClosedMonths.month, month));
  return r ?? null;
}

/** Один месяц одновременно меняет кто-то один: иначе можно дописать часы в уже закрытый месяц */
export const lockMonth = (tx: Tx, month: string) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"wh:" + month}))`);

export async function assertOpen(tx: Tx, month: string) {
  const [r] = await tx.select().from(schema.whClosedMonths).where(eq(schema.whClosedMonths.month, month));
  if (r) throw new UserError(`${monthLabel(month)}: месяц закрыт. Чтобы исправить, сначала откройте его на странице «Зарплата»`);
}

const TABLE = { timesheet: schema.whTimesheet, complaints: schema.whComplaints, schedule: schema.whSchedule } as const;

/** Значения ячеек «сотрудник|дата» за месяц — так, как они показаны на экране */
export async function loadSheet(kind: Exclude<SheetKind, "output">, month: string, tx: Tx | typeof db = db): Promise<Record<string, string>> {
  const t = TABLE[kind];
  const rows = await tx.select().from(t).where(between(t.date, ...range(month)));
  return Object.fromEntries(
    rows.map((r) => [`${r.employeeId}|${r.date}`, "minutes" in r ? fmtTime(r.minutes) : "count" in r ? fmtCount(r.count) : r.code]),
  );
}

export const loadOutput = (from: string, to: string, tx: Tx | typeof db = db) => tx.select().from(schema.whOutput).where(between(schema.whOutput.date, from, to)).orderBy(asc(schema.whOutput.date));

/** Разбор одной ячейки: число для базы и как оно выглядит на экране */
function parseCell(kind: SheetKind, v: string): { text: string; value: number | string } | null {
  if (kind === "schedule") return v === "" || (SCHEDULE as readonly string[]).includes(v) ? { text: v, value: v } : null;
  const n = kind === "timesheet" ? parseTime(v) : parseCount(v);
  return n === null ? null : { text: kind === "timesheet" ? fmtTime(n) : fmtCount(n), value: n };
}

const SHEET_TITLE: Record<SheetKind, string> = { timesheet: "Табель", complaints: "Жалобы", schedule: "График", output: "Выработка" };

export type SaveResult = { saved: number } | { conflicts: string[] };

/**
 * Сохраняет изменённые ячейки одной транзакцией: либо все, либо ни одной.
 * Если ячейку за это время изменил другой человек, ничего не пишет и возвращает список — перезаписать можно с force.
 * Повторная отправка того же ввода безопасна.
 */
export async function saveCells(kind: SheetKind, month: string, cells: Cell[], userId: string, force: boolean): Promise<SaveResult> {
  if (!cells.length) return { saved: 0 };
  if (cells.length > 5000) throw new UserError("Слишком много изменений за один раз: сохраните частями");
  const now = today();
  return db.transaction(async (tx) => {
    await lockMonth(tx, month);
    if (kind !== "schedule") await assertOpen(tx, month);
    const emps = new Map((await tx.select().from(schema.whEmployees)).map((e) => [e.id, e]));
    const outRows = kind === "output" ? await loadOutput(...range(month), tx) : [];
    const current: Record<string, string> =
      kind === "output" ? Object.fromEntries(outRows.flatMap((r) => OUTPUT_FIELDS.map((f) => [`${r.employeeId}|${r.date}|${f}`, fmtCount(r[f])]))) : await loadSheet(kind, month, tx);

    const changes: Changes = {};
    const conflicts: string[] = [];
    const todo: { e: string; date: string; field?: OutputField; value: number | string }[] = [];
    const seen = new Set<string>();
    for (const c of cells) {
      const emp = emps.get(c.e);
      const [date, field] = String(c.c).split("|") as [string, OutputField | undefined];
      if (!emp || !isDate(date) || monthOf(date) !== month || (kind === "output") !== !!field || (field && !OUTPUT_FIELDS.includes(field))) throw new UserError("Таблица устарела: обновите страницу и повторите");
      const key = `${c.e}|${c.c}`;
      if (seen.has(key)) throw new UserError("Таблица устарела: обновите страницу и повторите");
      seen.add(key);
      const label = `${emp.name}, ${shortDate(date)}${field ? `, ${OUTPUT_LABEL[field].toLowerCase()}` : ""}`;
      const next = parseCell(kind, String(c.now));
      if (!next) throw new UserError(`${label}: не понимаю «${c.now}». ${kind === "timesheet" ? "Введите часы как 8:30 или 8,5, не больше 24" : "Введите целое число"}`);
      const have = current[key] ?? "";
      if (have === next.text) continue;
      if (next.text) {
        if (!worksIn(emp, date, date)) throw new UserError(`${label}: сотрудник в этот день ещё или уже не работал — проверьте даты в «Сотрудниках»`);
        if (kind !== "schedule" && date > now) throw new UserError(`${label}: этот день ещё не наступил`);
      }
      const was = parseCell(kind, String(c.was))?.text ?? "";
      if (have !== was && !force) conflicts.push(`${label}: сейчас «${have || "пусто"}», вы ставите «${next.text || "пусто"}»`);
      changes[label] = [have || null, next.text || null];
      todo.push({ e: c.e, date, field, value: next.value });
    }
    if (conflicts.length) return { conflicts };
    if (!todo.length) return { saved: 0 };

    if (kind === "output") {
      const rows = new Map(outRows.map((r) => [`${r.employeeId}|${r.date}`, { ...r }]));
      const touched = new Set<string>();
      for (const t of todo) {
        const k = `${t.e}|${t.date}`;
        const row = rows.get(k) ?? { employeeId: t.e, date: t.date, retail: 0, wholesale: 0, ft: 0, catalog: 0 };
        row[t.field!] = t.value as number;
        rows.set(k, row);
        touched.add(k);
      }
      const list = [...touched].map((k) => rows.get(k)!);
      const keep = list.filter((r) => OUTPUT_FIELDS.some((f) => r[f] > 0));
      for (const r of list) if (!keep.includes(r)) await tx.delete(schema.whOutput).where(and(eq(schema.whOutput.employeeId, r.employeeId), eq(schema.whOutput.date, r.date)));
      if (keep.length)
        await tx
          .insert(schema.whOutput)
          .values(keep)
          .onConflictDoUpdate({
            target: [schema.whOutput.employeeId, schema.whOutput.date],
            set: { retail: sql`excluded.retail`, wholesale: sql`excluded.wholesale`, ft: sql`excluded.ft`, catalog: sql`excluded.catalog` },
          });
    } else {
      const t = TABLE[kind];
      const byDate = new Map<string, string[]>();
      for (const x of todo) if (!x.value) byDate.set(x.date, [...(byDate.get(x.date) ?? []), x.e]);
      for (const [date, ids] of byDate) await tx.delete(t).where(and(eq(t.date, date), inArray(t.employeeId, ids)));
      const keep = todo.filter((x) => x.value);
      if (keep.length) {
        if (kind === "timesheet")
          await tx.insert(schema.whTimesheet).values(keep.map((x) => ({ employeeId: x.e, date: x.date, minutes: x.value as number }))).onConflictDoUpdate({ target: [schema.whTimesheet.employeeId, schema.whTimesheet.date], set: { minutes: sql`excluded.minutes` } });
        else if (kind === "complaints")
          await tx.insert(schema.whComplaints).values(keep.map((x) => ({ employeeId: x.e, date: x.date, count: x.value as number }))).onConflictDoUpdate({ target: [schema.whComplaints.employeeId, schema.whComplaints.date], set: { count: sql`excluded.count` } });
        else
          await tx.insert(schema.whSchedule).values(keep.map((x) => ({ employeeId: x.e, date: x.date, code: x.value as ScheduleCode }))).onConflictDoUpdate({ target: [schema.whSchedule.employeeId, schema.whSchedule.date], set: { code: sql`excluded.code` } });
      }
    }
    await logActivity(tx, { userId, action: "update", entityType: "warehouse", entityId: `${kind}:${month}`, summary: `${SHEET_TITLE[kind]}, ${monthLabel(month)}: изменено ячеек ${todo.length}`, changes });
    return { saved: todo.length };
  });
}

/** Тарифы месяца; saved = false — на этот месяц ничего не сохранено, взяты значения из ТЗ */
export async function loadTariffs(month: string, tx: Tx | typeof db = db): Promise<{ value: Tariffs; from: string | null }> {
  const row = effective(await tx.select().from(schema.whTariffs), month);
  return { value: { ...DEFAULT_TARIFFS, ...(row?.value as Partial<Tariffs> | undefined) }, from: row?.month ?? null };
}
export const listTariffs = () =>
  db
    .select({ month: schema.whTariffs.month, value: schema.whTariffs.value, updatedAt: schema.whTariffs.updatedAt, by: schema.users.name })
    .from(schema.whTariffs)
    .leftJoin(schema.users, eq(schema.users.id, schema.whTariffs.updatedById))
    .orderBy(desc(schema.whTariffs.month));

export async function loadPlan(month: string) {
  const row = effective(await db.select().from(schema.whPlans), month);
  return { retail: row?.retail ?? DEFAULT_PLAN.retail, wholesale: row?.wholesale ?? DEFAULT_PLAN.wholesale, note: row?.month === month ? row.note : null, from: row?.month ?? null };
}

export interface Totals {
  minutes: number;
  /** дней с часами в табеле */
  shifts: number;
  output: Record<OutputField, number>;
  /** дней, за которые внесена выработка */
  outputDays: number;
  complaints: number;
  advance: number;
}

/** Итоги месяца по сотрудникам: кто работал в этом месяце или по кому есть данные */
export async function monthTotals(month: string, tx: Tx | typeof db = db): Promise<{ emp: Employee; t: Totals }[]> {
  const [from, to] = range(month);
  // по очереди: внутри транзакции одно соединение
  const emps = await tx.select().from(schema.whEmployees).orderBy(asc(schema.whEmployees.name));
  const time = await tx.select().from(schema.whTimesheet).where(between(schema.whTimesheet.date, from, to));
  const out = await loadOutput(from, to, tx);
  const compl = await tx.select().from(schema.whComplaints).where(between(schema.whComplaints.date, from, to));
  const adv = await tx.select().from(schema.whAdvances).where(and(eq(schema.whAdvances.month, month), isNull(schema.whAdvances.deletedAt)));
  const map = new Map<string, Totals>();
  const has = new Set<string>();
  const at = (id: string) => {
    has.add(id);
    return map.get(id)!;
  };
  for (const e of emps) map.set(e.id, { minutes: 0, shifts: 0, output: { retail: 0, wholesale: 0, ft: 0, catalog: 0 }, outputDays: 0, complaints: 0, advance: 0 });
  for (const r of time) {
    const t = at(r.employeeId);
    t.minutes += r.minutes;
    t.shifts++;
  }
  for (const r of out) {
    const t = at(r.employeeId);
    for (const f of OUTPUT_FIELDS) t.output[f] += r[f];
    t.outputDays++;
  }
  for (const r of compl) at(r.employeeId).complaints += r.count;
  for (const r of adv) {
    const t = at(r.employeeId);
    t.advance = Math.round((t.advance + Number(r.amount)) * 100) / 100;
  }
  return emps.filter((e) => has.has(e.id) || worksIn(e, from, to)).map((emp) => ({ emp, t: map.get(emp.id)! }));
}

export interface PayRow {
  emp: Employee;
  t: Totals;
  r: PayResult;
}
export async function loadPay(month: string, tx: Tx | typeof db = db): Promise<{ rows: PayRow[]; tariffs: Tariffs; from: string | null }> {
  const { value: tariffs, from } = await loadTariffs(month, tx);
  const totals = await monthTotals(month, tx);
  return { rows: totals.map(({ emp, t }) => ({ emp, t, r: calcPay({ ...t }, tariffs) })), tariffs, from };
}

/** Убрать аванс или вернуть убранный. В закрытом месяце нельзя */
export async function setAdvanceDeleted(tx: Tx, id: string, deleted: boolean, userId: string, why = "") {
  const get = async () => (await tx.select({ a: schema.whAdvances, name: schema.whEmployees.name }).from(schema.whAdvances).innerJoin(schema.whEmployees, eq(schema.whEmployees.id, schema.whAdvances.employeeId)).where(eq(schema.whAdvances.id, id)))[0];
  const month = (await get())?.a.month;
  if (!month) throw new UserError("Аванс не найден");
  await lockMonth(tx, month);
  await assertOpen(tx, month);
  const r = await get();
  if (!!r.a.deletedAt === deleted) throw new UserError("Аванс уже изменил кто-то другой: обновите страницу");
  await tx.update(schema.whAdvances).set({ deletedAt: deleted ? new Date() : null }).where(eq(schema.whAdvances.id, id));
  await logActivity(tx, { userId, action: deleted ? "delete" : "restore", entityType: PAY_LOG, entityId: id, summary: `Склад: аванс ${deleted ? "убран" : "возвращён"} — ${r.name}, ${fmtMoney(r.a.amount, 2)} за ${monthLabel(month)}${why}` });
}

export const listAdvances = (month: string) =>
  db
    .select({ a: schema.whAdvances, name: schema.whEmployees.name, by: schema.users.name })
    .from(schema.whAdvances)
    .innerJoin(schema.whEmployees, eq(schema.whEmployees.id, schema.whAdvances.employeeId))
    .leftJoin(schema.users, eq(schema.users.id, schema.whAdvances.createdById))
    .where(eq(schema.whAdvances.month, month))
    .orderBy(desc(schema.whAdvances.date), asc(schema.whEmployees.name));
