"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, getCurrentUser } from "@/lib/auth";
import { diff, logActivity } from "@/lib/audit";
import { fdate, fstr, safe, UserError } from "@/lib/forms";
import { fmtDate } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { can, PERMS } from "@/lib/permissions";
import { addGoods, listGoods, lockGoods, saveGoodsCells } from "@/lib/services/goods";
import type { Cell } from "@/lib/services/warehouse";
import type { GoodsSheet } from "@/lib/warehouse/goods";
import { GoodsFileError, parseGoodsBlank, parseGoodsList } from "@/lib/warehouse/goods-xlsx";
import { isDate } from "@/lib/warehouse/month";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;

/** Без перехода на страницу входа: иначе всё введённое в таблицу пропало бы */
async function need() {
  const u = await getCurrentUser();
  if (!u) throw new UserError("Вход в программу закончился. Введённое на месте: войдите заново в соседней вкладке, вернитесь сюда и нажмите «Сохранить» ещё раз");
  if (!can(u, PERMS.whGoods)) throw new AccessError();
  return u;
}
const refresh = () => revalidatePath("/warehouse/goods", "layout");
const kindOf = (fd: FormData): GoodsSheet => {
  const k = fd.get("kind");
  if (k !== "moves" && k !== "count") throw new UserError("Неизвестная таблица");
  return k;
};
const some = (list: string[], n = 10) => list.slice(0, n).join("\n") + (list.length > n ? `\n… и ещё ${list.length - n}` : "");
const belowText = (below: string[] = []) => (below.length ? `. Проверьте: остаток меньше нуля — ${below.slice(0, 3).join("; ")}${below.length > 3 ? ` и ещё ${below.length - 3}` : ""}` : "");

export async function saveGoodsSheetAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const kind = kindOf(fd);
    let cells: Cell[];
    try {
      cells = JSON.parse(String(fd.get("cells")));
      if (!Array.isArray(cells) || cells.some((c) => !c || [c.e, c.c, c.was, c.now].some((x) => typeof x !== "string"))) throw 0;
    } catch {
      throw new UserError("Таблица устарела: обновите страницу и повторите");
    }
    if (!cells.length) return { ok: "Всё уже сохранено" };
    const r = await db.transaction((tx) => saveGoodsCells(tx, kind, cells[0].c.split("|")[0], cells, u.id, fd.get("confirm") === "1"));
    if ("conflicts" in r) return { needConfirm: `Пока вы вводили, эти ячейки изменил кто-то другой:\n${some(r.conflicts)}\n\nПоставить ваши значения?` };
    refresh();
    return { ok: r.saved ? `Сохранено: ${r.saved}${belowText(r.below)}` : "Всё уже сохранено" };
  });
}

async function upload(fd: FormData): Promise<Buffer> {
  const f = fd.get("file");
  if (!(f instanceof File) || !f.size) throw new UserError("Выберите файл Excel");
  if (f.size > 20 * 1024 * 1024) throw new UserError("Файл больше 20 МБ");
  return Buffer.from(await f.arrayBuffer());
}
async function read<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof GoodsFileError) throw new UserError(e.message);
    throw e;
  }
}
/** Откатывает транзакцию и возвращает вопрос пользователю */
class Ask extends Error {}

/** Заполненный бланк: движение за день или пересчёт. Пустые ячейки ничего не меняют */
export async function uploadBlankAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const kind = kindOf(fd);
    const date = fdate(fd.get("date"));
    if (!isDate(date)) throw new UserError("Укажите день");
    const buf = await upload(fd);
    const ok = fd.get("confirm") === "1";
    try {
      const res = await db.transaction(async (tx) => {
        await lockGoods(tx);
        const data = await read(async () => parseGoodsBlank(kind, date, buf, await listGoods(tx)));
        const ask: string[] = [];
        if (data.unknown.length && !ok) ask.push(`Этих товаров нет в списке, они будут добавлены:\n${some(data.unknown.map((x) => x.name))}`);
        const added = ok && data.unknown.length ? await addGoods(tx, data.unknown, u.id) : [];
        const cells: Cell[] = data.cells.map((c) => ({ e: c.goodsId, c: `${date}|${c.field}`, was: "", now: String(c.qty) }));
        for (const g of added) for (const [f, q] of Object.entries(data.unknown.find((x) => normKey(x.name) === g.key)!.values)) cells.push({ e: g.id, c: `${date}|${f}`, was: "", now: String(q) });
        const r = await saveGoodsCells(tx, kind, date, cells, u.id, ok);
        if ("conflicts" in r) ask.push(`За этот день уже внесены другие числа:\n${some(r.conflicts)}`);
        if (ask.length) throw new Ask(`${ask.join("\n\n")}\n\nПродолжить?`);
        return { saved: "saved" in r ? r.saved : 0, below: r.below, added: added.length };
      });
      refresh();
      return { ok: (res.saved ? `Загружено за ${fmtDate(date)}: ${res.saved}` : "Всё это уже внесено") + (res.added ? `, новых товаров: ${res.added}` : "") + belowText(res.below) };
    } catch (e) {
      if (e instanceof Ask) return { needConfirm: e.message };
      throw e;
    }
  });
}

/** Список товаров из файла: добавляются только новые, количество не берётся */
export async function importGoodsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const buf = await upload(fd);
    const list = await read(() => parseGoodsList(buf));
    const have = new Set((await listGoods()).map((g) => g.key));
    const fresh = list.filter((g) => !have.has(normKey(g.name)));
    if (!fresh.length) return { ok: `В файле товаров: ${list.length}. Все они уже есть в списке` };
    if (fd.get("confirm") !== "1") return { needConfirm: `В файле товаров: ${list.length}. Новых: ${fresh.length}, уже есть: ${list.length - fresh.length}.\n\n${some(fresh.map((g) => g.name), 8)}\n\nДобавить новые? Количество из файла не берётся.` };
    const added = await db.transaction(async (tx) => {
      const rows = await addGoods(tx, fresh, u.id);
      if (rows.length) await logActivity(tx, { userId: u.id, action: "import", entityType: "warehouse", entityId: "goods", summary: `Склад: список товаров из Excel, добавлено: ${rows.length}` });
      return rows.length;
    });
    refresh();
    return { ok: `Добавлено товаров: ${added}` };
  });
}

export async function saveGoodsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  const res = await safe(async () => {
    const u = await need();
    const id = fstr(fd.get("id"));
    if (id && !UUID.test(id)) throw new UserError("Товар не найден");
    const name = fstr(fd.get("name"))?.replace(/\s+/g, " ").slice(0, 300);
    const key = normKey(name);
    if (!name || !key) throw new UserError("Укажите название");
    const value = { name, key, category: fstr(fd.get("category")), channel: fstr(fd.get("channel")), mark: fstr(fd.get("mark")) };
    return db.transaction(async (tx) => {
      await lockGoods(tx);
      const all = await listGoods(tx);
      const twin = all.find((g) => g.key === key && g.id !== id);
      if (twin) throw new UserError(`Такой товар уже есть: «${twin.name}»${twin.isActive ? "" : " (скрыт)"}`);
      if (!id) {
        const [g] = await addGoods(tx, [value], u.id);
        await logActivity(tx, { userId: u.id, action: "create", entityType: "warehouse", entityId: g.id, summary: `Склад: добавлен товар ${name}` });
        return { ok: `Добавлен: ${name}` };
      }
      const before = all.find((g) => g.id === id);
      if (!before) throw new UserError("Товар не найден");
      const next = { ...value, isActive: fd.get("isActive") === "on" };
      const { key: _k, ...shown } = next;
      const changes = diff(before, shown, { name: "Название", category: "Категория", channel: "Канал", mark: "Пометка", isActive: "Показывать в таблицах" });
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };
      await tx.update(schema.whGoods).set(next).where(eq(schema.whGoods.id, id));
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: id, summary: `Склад: изменён товар ${name}`, changes });
      return { ok: "Сохранено" };
    });
  });
  refresh();
  return res;
}
