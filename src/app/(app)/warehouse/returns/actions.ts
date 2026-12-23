"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, getCurrentUser } from "@/lib/auth";
import { diff, logActivity } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { can, PERMS } from "@/lib/permissions";
import { getReturn, listReturns, returnNo, used } from "@/lib/services/returns";
import { isDate } from "@/lib/warehouse/month";
import { missing, QUALITY, sameName, SCENARIO, type Quality, type Scenario } from "@/lib/warehouse/returns";
import type { ActionResult } from "@/components/client";

/** Без перехода на страницу входа: иначе всё введённое пропало бы */
async function need() {
  const u = await getCurrentUser();
  if (!u) throw new UserError("Вход в программу закончился. Введённое на месте: войдите заново в соседней вкладке, вернитесь сюда и сохраните ещё раз");
  if (!can(u, PERMS.whReturns)) throw new AccessError();
  return u;
}
const line = (fd: FormData, k: string, max = 200) => fstr(fd.get(k))?.replace(/\s+/g, " ").slice(0, max) ?? null;
const pick = <T extends string>(fd: FormData, k: string, list: Record<T, string>): T | null => {
  const v = fstr(fd.get(k));
  if (v && !Object.hasOwn(list, v)) throw new UserError("Форма устарела: обновите страницу");
  return v as T | null;
};
/** Пусто — не указано (null), это не ноль */
function sum(fd: FormData, k: string, label: string) {
  const n = fnum(fd.get(k));
  if (n === null) return null;
  if (Number.isNaN(n) || n < 0 || n > 100_000_000) throw new UserError(`${label}: введите сумму числом, например 1250,50`);
  return Math.round(n * 100) / 100;
}

const LABELS = { receivedOn: "Получен", track: "Трек-номер", owner: "ИП", delivery: "Доставка", reason: "Причина", quality: "Качество", processedOn: "Обработан", scenario: "Что сделали", newOrder: "Новый заказ", refund: "Вернули клиенту", shipping: "Стоимость отправки", commission: "Комиссия перевода", backShipping: "Обратная отправка", note: "Примечание" };

/** Новый возврат и изменение: одна форма. Обработка — когда указан день обработки */
export async function saveReturnAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = fstr(fd.get("id"));
    const ok = fd.get("confirm") === "1";
    const receivedOn = fdate(fd.get("receivedOn")) ?? "";
    if (!isDate(receivedOn)) throw new UserError("Укажите день получения");
    if (receivedOn > today()) throw new UserError("День получения ещё не наступил");
    const typedOwner = line(fd, "owner", 100);
    if (!typedOwner) throw new UserError("Укажите ИП");
    const res = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:returns'))`);
      const all = await listReturns(tx);
      const before = id ? await getReturn(id, tx) : null;
      if (id && (!before || before.deletedAt)) throw new UserError("Возврат не найден или удалён");
      if (before && String(before.version) !== fd.get("version")) throw new UserError("Пока вы вводили, этот возврат изменил кто-то другой. Обновите страницу и внесите ещё раз");
      const known = used(all, "owner");
      const same = (k: "delivery" | "reason") => {
        const v = line(fd, k);
        return v ? (sameName(v, used(all, k)) ?? v) : null;
      };
      const value = {
        receivedOn,
        track: line(fd, "track", 100),
        owner: sameName(typedOwner, known) ?? typedOwner,
        delivery: same("delivery"),
        reason: same("reason"),
        quality: pick<Quality>(fd, "quality", QUALITY),
        note: fstr(fd.get("note"))?.slice(0, 1000) ?? null,
        // при добавлении обработки ещё нет
        processedOn: id ? fdate(fd.get("processedOn")) : null,
        scenario: id ? pick<Scenario>(fd, "scenario", SCENARIO) : null,
        newOrder: id ? line(fd, "newOrder", 100) : null,
        refund: id ? sum(fd, "refund", LABELS.refund) : null,
        shipping: id ? sum(fd, "shipping", LABELS.shipping) : null,
        commission: id ? sum(fd, "commission", LABELS.commission) : null,
        backShipping: id ? sum(fd, "backShipping", LABELS.backShipping) : null,
      };
      if (value.processedOn) {
        if (!isDate(value.processedOn) || value.processedOn > today()) throw new UserError("День обработки ещё не наступил");
        if (value.processedOn < receivedOn) throw new UserError("День обработки раньше, чем день получения");
        const gap = missing(value);
        if (gap) throw new UserError(gap);
      }
      const ask: string[] = [];
      if (known.length && !known.includes(value.owner)) ask.push(`ИП «${value.owner}» ещё не встречалось. Уже есть: ${known.join(", ")}.`);
      // уже подтверждённый повтор не переспрашиваем при каждой правке
      const twin = value.track && normKey(before?.track) !== normKey(value.track) && all.find((r) => r.id !== id && !r.deletedAt && normKey(r.track) === normKey(value.track));
      if (twin) ask.push(`Возврат с трек-номером ${value.track} уже есть: ${returnNo(twin.number)}.`);
      if (ask.length && !ok) return { needConfirm: `${ask.join("\n")}\n\nВсё равно сохранить?` };

      const money = (n: number | null) => (n === null ? null : n.toFixed(2));
      const row = { ...value, refund: money(value.refund), shipping: money(value.shipping), commission: money(value.commission), backShipping: money(value.backShipping) };
      if (!before) {
        const [r] = await tx.insert(schema.whReturns).values({ ...row, createdById: u.id }).returning();
        await logActivity(tx, { userId: u.id, action: "create", entityType: "warehouse", entityId: r.id, summary: `Склад: добавлен возврат ${returnNo(r.number)}, ${r.owner}` });
        return { ok: `Добавлен возврат ${returnNo(r.number)}` };
      }
      const shown = (x: typeof row) => ({ ...x, quality: x.quality && QUALITY[x.quality], scenario: x.scenario && SCENARIO[x.scenario] });
      const changes = diff(shown(before), shown(row), LABELS);
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };
      await tx.update(schema.whReturns).set({ ...row, version: before.version + 1 }).where(eq(schema.whReturns.id, before.id));
      const what = !before.processedOn && row.processedOn ? "обработан" : before.processedOn && !row.processedOn ? "снова в работе" : "изменён";
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: before.id, summary: `Склад: возврат ${returnNo(before.number)} ${what}`, changes });
      return { ok: what === "обработан" ? "Сохранено, возврат обработан" : "Сохранено" };
    });
    revalidatePath("/warehouse/returns", "layout");
    return res;
  });
}

export async function deleteReturnAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const restore = fd.get("what") === "restore";
    await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:returns'))`);
      const r = await getReturn(String(fd.get("id")), tx);
      if (!r || !!r.deletedAt !== restore) throw new UserError("Возврат уже изменил кто-то другой: обновите страницу");
      await tx.update(schema.whReturns).set({ deletedAt: restore ? null : new Date(), version: r.version + 1 }).where(eq(schema.whReturns.id, r.id));
      await logActivity(tx, { userId: u.id, action: restore ? "restore" : "delete", entityType: "warehouse", entityId: r.id, summary: `Склад: возврат ${returnNo(r.number)} ${restore ? "восстановлен" : "удалён"}` });
    });
    revalidatePath("/warehouse/returns", "layout");
    return { ok: restore ? "Возврат восстановлен" : "Возврат удалён" };
  });
}
