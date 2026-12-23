"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, getCurrentUser } from "@/lib/auth";
import { can, PERMS, type Perm } from "@/lib/permissions";
import { diff, logActivity, PAY_LOG } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { fmtMoney, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { DEFAULT_TARIFFS, OUTPUT_LABEL, type Tariffs } from "@/lib/warehouse/pay";
import { affectedClosed, fmtTime, isDate, isMonth, monthLabel } from "@/lib/warehouse/month";
import { assertOpen, loadPay, loadPlan, loadTariffs, lockMonth, saveCells, type Cell, type SheetKind } from "@/lib/services/warehouse";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;

/** Без перехода на страницу входа: иначе всё введённое в таблицу пропало бы */
async function need(p: Perm) {
  const u = await getCurrentUser();
  if (!u) throw new UserError("Вход в программу закончился. Введённое на месте: войдите заново в соседней вкладке, вернитесь сюда и нажмите «Сохранить» ещё раз");
  if (!can(u, p)) throw new AccessError();
  return u;
}
const refresh = () => revalidatePath("/warehouse", "layout");
const monthField = (fd: FormData) => {
  const m = fstr(fd.get("month"));
  if (!isMonth(m)) throw new UserError("Укажите месяц");
  return m;
};

const KINDS: SheetKind[] = ["timesheet", "output", "complaints", "schedule"];

export async function saveSheetAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whStaff);
    const kind = String(fd.get("kind")) as SheetKind;
    if (!KINDS.includes(kind)) throw new UserError("Неизвестная таблица");
    let cells: Cell[];
    try {
      cells = JSON.parse(String(fd.get("cells")));
      if (!Array.isArray(cells) || cells.some((c) => !c || [c.e, c.c, c.was, c.now].some((x) => typeof x !== "string"))) throw 0;
    } catch {
      throw new UserError("Таблица устарела: обновите страницу и повторите");
    }
    const r = await saveCells(kind, monthField(fd), cells, u.id, fd.get("confirm") === "1");
    if ("conflicts" in r) {
      const list = r.conflicts.slice(0, 10).join("\n") + (r.conflicts.length > 10 ? `\n… и ещё ${r.conflicts.length - 10}` : "");
      return { needConfirm: `Пока вы вводили, эти ячейки изменил кто-то другой:\n${list}\n\nПоставить ваши значения?` };
    }
    refresh();
    return { ok: r.saved ? `Сохранено: ${r.saved}` : "Всё уже сохранено" };
  });
}

export async function saveEmployeeAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const res = await safe(async () => {
    const u = await need(PERMS.whStaff);
    const id = fstr(fd.get("id"));
    if (id && !UUID.test(id)) throw new UserError("Сотрудник не найден");
    const name = fstr(fd.get("name"))?.replace(/\s+/g, " ");
    if (!name) throw new UserError("Укажите ФИО");
    const hiredOn = fdate(fd.get("hiredOn"));
    if (!isDate(hiredOn)) throw new UserError("Укажите дату приёма");
    const firedOn = fdate(fd.get("firedOn"));
    if (firedOn && !isDate(firedOn)) throw new UserError("Проверьте последний рабочий день");
    if (firedOn && firedOn < hiredOn) throw new UserError("Последний рабочий день раньше даты приёма");
    const value = { name, position: fstr(fd.get("position")), site: fstr(fd.get("site")), hiredOn, firedOn };
    const LABELS = { name: "ФИО", position: "Должность", site: "Точка", hiredOn: "Дата приёма", firedOn: "Последний рабочий день" };
    return db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:staff'))`);
      if (fd.get("confirm") !== "1") {
        const same = (await tx.select().from(schema.whEmployees).where(id ? ne(schema.whEmployees.id, id) : undefined)).find((e) => normKey(e.name) === normKey(name));
        if (same) return { needConfirm: `Сотрудник «${same.name}» уже есть${same.firedOn ? " (уволен)" : ""}. Это другой человек?` };
      }
      if (!id) {
        const [e] = await tx.insert(schema.whEmployees).values({ ...value, createdById: u.id }).returning();
        await logActivity(tx, { userId: u.id, action: "create", entityType: "warehouse", entityId: e.id, summary: `Склад: добавлен сотрудник ${name}` });
        return { ok: `Добавлен: ${name}` };
      }
      const [before] = await tx.select().from(schema.whEmployees).where(eq(schema.whEmployees.id, id));
      if (!before) throw new UserError("Сотрудник не найден");
      // часы и выработка вне дат работы остались бы в расчёте, но пропали бы из таблиц
      const out = (
        await tx.execute(sql`SELECT to_char(min(d), 'DD.MM.YYYY') AS a, to_char(max(d), 'DD.MM.YYYY') AS b FROM (
          SELECT date AS d FROM wh_timesheet WHERE employee_id = ${id} UNION ALL SELECT date FROM wh_output WHERE employee_id = ${id} UNION ALL SELECT date FROM wh_complaints WHERE employee_id = ${id}) x
          WHERE d < ${hiredOn}::date OR d > COALESCE(${firedOn}::date, 'infinity'::date)`)
      ).rows[0] as { a: string | null; b: string | null };
      if (out.a) throw new UserError(`У сотрудника есть часы, выработка или жалобы вне этих дат (${out.a === out.b ? out.a : `${out.a} – ${out.b}`}). Сначала исправьте их или выберите другую дату`);
      const changes = diff(before, value, LABELS);
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };
      await tx.update(schema.whEmployees).set(value).where(eq(schema.whEmployees.id, id));
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: id, summary: !before.firedOn && firedOn ? `Склад: уволен ${name}` : `Склад: изменён сотрудник ${name}`, changes });
      return { ok: "Сохранено" };
    });
  });
  refresh();
  return res;
}

const TARIFF_LABEL: Record<keyof Tariffs, string> = {
  hour: "Час в пределах нормы, ₽",
  overtime: "Час сверх нормы, ₽",
  normHours: "Норма часов в месяц",
  retail: `${OUTPUT_LABEL.retail}, ₽ за штуку`,
  wholesale: `${OUTPUT_LABEL.wholesale}, ₽ за штуку`,
  ft: `${OUTPUT_LABEL.ft}, ₽ за штуку`,
  catalog: `${OUTPUT_LABEL.catalog}, ₽ за штуку`,
  bonus: "Премия за качество, ₽",
  piecesPerComplaint: "Одна жалоба на столько розницы, шт.",
  minShifts: "Премия: смен не меньше",
};
const OPTIONAL: (keyof Tariffs)[] = ["retail", "wholesale", "ft", "catalog"];
const WHOLE: (keyof Tariffs)[] = ["piecesPerComplaint", "minShifts"];

/** Тарифы и закрытие месяца — под одним замком: иначе месяц можно закрыть по старым ставкам */
const lockTariffs = (tx: Parameters<typeof lockMonth>[0]) => tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:tariffs'))`);

export async function saveTariffsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPay);
    const month = monthField(fd);
    const value = {} as Record<keyof Tariffs, number | null>;
    for (const k of Object.keys(DEFAULT_TARIFFS) as (keyof Tariffs)[]) {
      const v = fnum(fd.get(k));
      if (v === null && !OPTIONAL.includes(k)) throw new UserError(`${TARIFF_LABEL[k]}: заполните`);
      if (v !== null && (!Number.isFinite(v) || v < 0 || v > 1_000_000 || (WHOLE.includes(k) && !Number.isInteger(v)))) throw new UserError(`${TARIFF_LABEL[k]}: проверьте число`);
      value[k] = v;
    }
    if (!value.piecesPerComplaint) throw new UserError(`${TARIFF_LABEL.piecesPerComplaint}: должно быть больше нуля`);
    if (value.normHours! > 744) throw new UserError(`${TARIFF_LABEL.normHours}: столько часов в месяце не бывает`);
    return db.transaction(async (tx) => {
      await lockTariffs(tx);
      const all = await tx.select({ month: schema.whTariffs.month }).from(schema.whTariffs);
      const closed = await tx.select({ month: schema.whClosedMonths.month }).from(schema.whClosedMonths);
      const hit = affectedClosed(month, all.map((r) => r.month), closed.map((r) => r.month));
      if (hit.length) throw new UserError(`Эти тарифы изменили бы закрытый месяц (${hit.map(monthLabel).join(", ")}). Выберите более поздний месяц или сначала откройте его в «Зарплате»`);
      const before = await loadTariffs(month, tx);
      const changes = before.from ? diff({ ...before.value }, value, TARIFF_LABEL) : Object.fromEntries((Object.keys(value) as (keyof Tariffs)[]).map((k) => [TARIFF_LABEL[k], [null, value[k]] as [unknown, unknown]]));
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };
      const set = { value, updatedById: u.id, updatedAt: new Date() };
      await tx.insert(schema.whTariffs).values({ month, ...set }).onConflictDoUpdate({ target: schema.whTariffs.month, set });
      await logActivity(tx, { userId: u.id, action: "update", entityType: PAY_LOG, entityId: "tariffs", summary: `Склад: тарифы с месяца ${monthLabel(month)}`, changes });
      refresh();
      return { ok: `Сохранено. Действует с месяца: ${monthLabel(month)}` };
    });
  });
}

export async function savePlanAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPlan);
    const month = monthField(fd);
    const read = (k: string, what: string) => {
      const v = fnum(fd.get(k));
      if (v === null || !Number.isInteger(v) || v < 0 || v > 100_000) throw new UserError(`${what}: введите целое число`);
      return v;
    };
    const value = { retail: read("retail", "Розница на смену"), wholesale: read("wholesale", "Опт на смену"), note: fstr(fd.get("note")) };
    const before = await loadPlan(month);
    const changes = diff(before, value, { retail: "Розница на смену", wholesale: "Опт на смену", note: "Комментарий" });
    if (before.from && !Object.keys(changes).length) return { ok: "Изменений нет" };
    await db.transaction(async (tx) => {
      await tx.insert(schema.whPlans).values({ month, ...value }).onConflictDoUpdate({ target: schema.whPlans.month, set: value });
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: "plan", summary: `Склад: план с месяца ${monthLabel(month)} — розница ${value.retail}, опт ${value.wholesale} на смену`, changes });
    });
    refresh();
    return { ok: `Сохранено. Действует с месяца: ${monthLabel(month)}` };
  });
}

export async function addAdvanceAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPay);
    const month = monthField(fd);
    const employeeId = fstr(fd.get("employeeId"));
    if (!employeeId || !UUID.test(employeeId)) throw new UserError("Выберите сотрудника");
    const amount = fnum(fd.get("amount"));
    if (amount === null || !Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) throw new UserError("Укажите сумму аванса");
    const date = fdate(fd.get("date"));
    if (!isDate(date)) throw new UserError("Укажите дату");
    return db.transaction(async (tx) => {
      await lockMonth(tx, month);
      await assertOpen(tx, month);
      const [e] = await tx.select().from(schema.whEmployees).where(eq(schema.whEmployees.id, employeeId));
      if (!e) throw new UserError("Сотрудник не найден");
      const sum = amount.toFixed(2);
      const [twin] = await tx
        .select()
        .from(schema.whAdvances)
        .where(and(eq(schema.whAdvances.employeeId, employeeId), eq(schema.whAdvances.month, month), eq(schema.whAdvances.date, date), eq(schema.whAdvances.amount, sum), isNull(schema.whAdvances.deletedAt)));
      if (twin && fd.get("confirm") !== "1") return { needConfirm: `${e.name}: аванс ${fmtMoney(amount, 2)} на эту дату уже внесён. Добавить ещё один такой же?` };
      const [a] = await tx.insert(schema.whAdvances).values({ employeeId, month, date, amount: sum, note: fstr(fd.get("note")), createdById: u.id }).returning();
      await logActivity(tx, { userId: u.id, action: "create", entityType: PAY_LOG, entityId: a.id, summary: `Склад: аванс ${fmtMoney(amount, 2)} за ${monthLabel(month)} — ${e.name}` });
      refresh();
      return { ok: `Аванс внесён: ${e.name}, ${fmtMoney(amount, 2)}` };
    });
  });
}

/** Убрать аванс или вернуть убранный */
export async function toggleAdvanceAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPay);
    const id = fstr(fd.get("id"));
    const restore = fd.get("restore") === "1";
    if (!id || !UUID.test(id)) throw new UserError("Аванс не найден");
    return db.transaction(async (tx) => {
      const [r] = await tx.select({ a: schema.whAdvances, name: schema.whEmployees.name }).from(schema.whAdvances).innerJoin(schema.whEmployees, eq(schema.whEmployees.id, schema.whAdvances.employeeId)).where(eq(schema.whAdvances.id, id));
      if (!r) throw new UserError("Аванс не найден");
      await lockMonth(tx, r.a.month);
      await assertOpen(tx, r.a.month);
      await tx.update(schema.whAdvances).set({ deletedAt: restore ? null : new Date() }).where(eq(schema.whAdvances.id, id));
      await logActivity(tx, { userId: u.id, action: restore ? "restore" : "delete", entityType: PAY_LOG, entityId: id, summary: `Склад: аванс ${restore ? "возвращён" : "убран"} — ${r.name}, ${fmtMoney(r.a.amount, 2)} за ${monthLabel(r.a.month)}` });
      refresh();
      return { ok: restore ? "Возвращён" : "Убран" };
    });
  });
}

export async function closeMonthAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPay);
    const month = monthField(fd);
    if (month > today().slice(0, 7)) throw new UserError("Этот месяц ещё не наступил");
    return db.transaction(async (tx) => {
      await lockTariffs(tx);
      await lockMonth(tx, month);
      const [was] = await tx.select().from(schema.whClosedMonths).where(eq(schema.whClosedMonths.month, month));
      if (was) return { ok: "Месяц уже закрыт" };
      const { rows, from } = await loadPay(month, tx);
      if (!from) throw new UserError("Сначала сохраните тарифы, которые действуют в этом месяце");
      const missing = [...new Set(rows.flatMap((r) => r.r.missing))];
      if (missing.length) throw new UserError(`Не задан тариф: ${missing.map((f) => OUTPUT_LABEL[f]).join(", ")}. Без него зарплата посчитана не полностью`);
      await tx.insert(schema.whClosedMonths).values({ month, closedById: u.id });
      const total = rows.reduce((s, r) => s + r.r.toPay, 0);
      await logActivity(tx, {
        userId: u.id,
        action: "update",
        entityType: PAY_LOG,
        entityId: month,
        summary: `Склад: закрыт ${monthLabel(month)}, к выплате ${fmtMoney(total, 2)}`,
        // сколько получил каждый — на случай, если месяц потом откроют и исправят
        changes: Object.fromEntries(rows.filter((r) => r.r.accrued || r.t.advance).map((r) => [`${r.emp.name}${rows.some((x) => x !== r && x.emp.name === r.emp.name) ? ` (${r.emp.id.slice(0, 4)})` : ""}, часов ${fmtTime(r.t.minutes) || 0}`, [null, r.r.toPay] as [unknown, unknown]])),
      });
      refresh();
      return { ok: "Месяц закрыт" };
    });
  });
}

export async function openMonthAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need(PERMS.whPay);
    const month = monthField(fd);
    await db.transaction(async (tx) => {
      await lockTariffs(tx);
      await lockMonth(tx, month);
      const gone = await tx.delete(schema.whClosedMonths).where(eq(schema.whClosedMonths.month, month)).returning();
      if (gone.length) await logActivity(tx, { userId: u.id, action: "update", entityType: PAY_LOG, entityId: month, summary: `Склад: ${monthLabel(month)} снова открыт для правок` });
    });
    refresh();
    return { ok: "Месяц открыт" };
  });
}
