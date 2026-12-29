"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, getCurrentUser } from "@/lib/auth";
import { diff, logActivity } from "@/lib/audit";
import { fdate, fstr, safe, UserError } from "@/lib/forms";
import { fmtDate, fmtQty, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { can, PERMS } from "@/lib/permissions";
import { addGoods, changeTransfer, getTransfer, listGoods, listTransfers, lockGoods, openTransfer, receiveTransfer, saveGoodsCells, saveTransferCells, transferNo, transferTitle, undoGoodsImport } from "@/lib/services/goods";
import type { Cell } from "@/lib/services/warehouse";
import { goodsRecent } from "@/lib/services/crm-sync";
import { notifyByPerm } from "@/lib/services/warehouse-notices";
import { CHANNELS, groupOf, lineOf } from "@/lib/warehouse/channels";
import { DIRECTION, PARTNERS, type Direction, type GoodsSheet } from "@/lib/warehouse/goods";
import { GoodsFileError, parseGoodsBlank, parseGoodsList } from "@/lib/warehouse/goods-xlsx";
import { isDate, weekday } from "@/lib/warehouse/month";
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
  if (k !== "moves" && k !== "count" && k !== "transfer") throw new UserError("Неизвестная таблица");
  return k;
};
const idOf = (v: unknown) => {
  if (typeof v !== "string" || !UUID.test(v)) throw new UserError("Перемещение не найдено");
  return v;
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
    const scope = cells[0].c.split("|")[0];
    const force = fd.get("confirm") === "1";
    const r = await db.transaction((tx) => (kind === "transfer" ? saveTransferCells(tx, idOf(scope), cells, u.id, force) : saveGoodsCells(tx, kind, scope, cells, u.id, force)));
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

/** Заполненный бланк: движение за день, пересчёт или перемещение. Пустые ячейки ничего не меняют */
export async function uploadBlankAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const kind = kindOf(fd);
    // куда вносим: день или перемещение
    const scope = kind === "transfer" ? idOf(fd.get("id")) : fdate(fd.get("date"));
    if (!scope || (kind !== "transfer" && !isDate(scope))) throw new UserError("Укажите день");
    const buf = await upload(fd);
    const ok = fd.get("confirm") === "1";
    try {
      const res = await db.transaction(async (tx) => {
        await lockGoods(tx);
        const doc = kind === "transfer" ? (await openTransfer(tx, scope)).t : null;
        const data = await read(async () => parseGoodsBlank(kind, doc ? transferNo(doc.number) : scope, buf, await listGoods(tx)));
        if (doc?.direction === "out" && (data.cells.some((c) => c.field === "defect") || data.unknown.some((x) => "defect" in x.values))) throw new UserError("Брак отмечают только в перемещениях к нам: очистите этот столбец в файле");
        const ask: string[] = [];
        if (data.unknown.length && !ok) ask.push(`Этих товаров нет в списке, они будут добавлены:\n${some(data.unknown.map((x) => x.name))}`);
        const added = ok && data.unknown.length ? await addGoods(tx, data.unknown, u.id) : [];
        const cells: Cell[] = data.cells.map((c) => ({ e: c.goodsId, c: `${scope}|${c.field}`, was: "", now: String(c.qty) }));
        for (const g of added) for (const [f, q] of Object.entries(data.unknown.find((x) => normKey(x.name) === g.key)!.values)) cells.push({ e: g.id, c: `${scope}|${f}`, was: "", now: String(q) });
        const r = kind === "transfer" ? await saveTransferCells(tx, scope, cells, u.id, ok) : await saveGoodsCells(tx, kind, scope, cells, u.id, ok);
        if ("conflicts" in r) ask.push(`${doc ? "Здесь" : "За этот день"} уже внесены другие числа:\n${some(r.conflicts)}`);
        if (ask.length) throw new Ask(`${ask.join("\n\n")}\n\nПродолжить?`);
        return { saved: "saved" in r ? r.saved : 0, below: r.below, added: added.length };
      });
      refresh();
      return { ok: (res.saved ? `Загружено${kind === "transfer" ? "" : ` за ${fmtDate(scope)}`}: ${res.saved}` : "Всё это уже внесено") + (res.added ? `, новых товаров: ${res.added}` : "") + belowText(res.below) };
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

/** Отмена загрузки списка из Excel */
export async function undoGoodsImportAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = String(fd.get("id"));
    if (!UUID.test(id)) throw new UserError("Загрузка не найдена");
    const r = await db.transaction((tx) => undoGoodsImport(tx, id, u.id));
    refresh();
    return { ok: `Убрано товаров: ${r.gone}${r.kept ? `. Остались те, по которым уже внесены числа: ${r.kept}` : ""}` };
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
    const channel = fstr(fd.get("channel"));
    if (channel && !(CHANNELS as readonly string[]).includes(channel)) throw new UserError("Выберите канал из списка");
    const line = lineOf(fstr(fd.get("line")));
    if (!line && fstr(fd.get("line"))) throw new UserError("Выберите линейку из списка");
    const group = groupOf(channel, line);
    if (group.wrong) throw new UserError(`Линейка «${line}» относится к каналу «${group.wrong}», а выбран «${channel}». Исправьте канал или линейку`);
    const value = { name, key, category: fstr(fd.get("category")), channel: group.channel, line: group.line, mark: fstr(fd.get("mark")) };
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
      const changes = diff(before, shown, { name: "Название", category: "Категория", channel: "Канал", line: "Линейка", mark: "Пометка", isActive: "Показывать в таблицах" });
      if (!Object.keys(changes).length) return { ok: "Изменений нет" };
      await tx.update(schema.whGoods).set(next).where(eq(schema.whGoods.id, id));
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: id, summary: `Склад: изменён товар ${name}`, changes });
      return { ok: "Сохранено" };
    });
  });
  refresh();
  return res;
}

/** Последние дни товара — под его строкой в «Остатках»; null — не нашли или нет доступа */
export async function goodsDaysAction(id: string): Promise<{ counted: string | null; lines: { day: string; text: string; good: string | null }[] } | null> {
  const u = await getCurrentUser();
  if (!u || !can(u, PERMS.whGoods) || typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null;
  const d = await goodsRecent(id);
  return d && { counted: d.counted && fmtDate(d.counted), lines: d.lines.map((l) => ({ day: `${fmtDate(l.date).slice(0, 5)}, ${weekday(l.date)}`, text: l.text, good: l.good === null ? null : fmtQty(l.good) })) };
}

// ---------- перемещения ----------
/** Реквизиты перемещения. Склад пишем одинаково: «озон» и «ОЗОН» — это один склад */
async function header(fd: FormData) {
  const direction = fd.get("direction");
  if (typeof direction !== "string" || !Object.hasOwn(DIRECTION, direction)) throw new UserError("Выберите, куда едет товар");
  const typed = fstr(fd.get("partner"))?.replace(/\s+/g, " ").slice(0, 100);
  if (!typed) throw new UserError("Укажите другой склад");
  const known = [...PARTNERS, ...(await listTransfers()).map((x) => x.t.partner)];
  const partner = known.find((p) => normKey(p) === normKey(typed)) ?? typed;
  const sentOn = fdate(fd.get("sentOn"));
  if (!isDate(sentOn ?? "")) throw new UserError("Укажите день отправки");
  if (sentOn! > today()) throw new UserError("День отправки ещё не наступил");
  return { direction: direction as Direction, partner, sentOn: sentOn!, note: fstr(fd.get("note"))?.slice(0, 500) ?? null };
}

export async function createTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const value = await header(fd);
    const id = await db.transaction(async (tx) => {
      const [t] = await tx.insert(schema.whTransfers).values({ ...value, createdById: u.id }).returning();
      await logActivity(tx, { userId: u.id, action: "create", entityType: "warehouse", entityId: t.id, summary: `Склад: создано перемещение ${transferTitle(t)}` });
      await notifyByPerm(tx, PERMS.whGoods, { type: "wh_transfer", title: `Перемещение ${transferTitle(t)}`, body: `Отправлено ${fmtDate(t.sentOn)}. ${t.direction === "in" ? "Когда товар приедет, отметьте приёмку." : "Когда другой склад примет товар, отметьте приёмку."}`, link: `/warehouse/goods/transfers/${t.id}` }, u.id);
      return t.id;
    });
    refresh();
    redirect(`/warehouse/goods/transfers/${id}`);
  });
}

export async function editTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = idOf(fd.get("id"));
    const value = await header(fd);
    const res = await db.transaction(async (tx) => {
      const { t, lines } = await openTransfer(tx, id);
      if (value.direction === "out" && lines.some((l) => l.defect)) throw new UserError("В перемещении отмечен брак. Уберите его из таблицы, потом меняйте направление");
      const names = (x: typeof value) => ({ ...x, direction: DIRECTION[x.direction] });
      const changes = diff(names(t), names(value), { direction: "Куда", partner: "Другой склад", sentOn: "Отправлено", note: "Примечание" });
      if (!Object.keys(changes).length) return "Изменений нет";
      await tx.update(schema.whTransfers).set(value).where(eq(schema.whTransfers.id, id));
      await logActivity(tx, { userId: u.id, action: "update", entityType: "warehouse", entityId: id, summary: `Склад: ${transferTitle({ ...t, ...value })}, изменены реквизиты`, changes });
      return "Сохранено";
    });
    refresh();
    return { ok: res };
  });
}

export async function receiveTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = idOf(fd.get("id"));
    const r = await db.transaction(async (tx) => {
      const done = await receiveTransfer(tx, id, fdate(fd.get("receivedOn")) ?? "", u.id, fd.get("confirm") === "1");
      const d = "diff" in done && done.diff ? await getTransfer(id, tx) : null;
      if (d && "diff" in done) await notifyByPerm(tx, PERMS.whGoods, { type: "wh_transfer_diff", title: `Не сошлось перемещение ${transferTitle(d.t)}`, body: `Пришло не столько, сколько отправили. Товаров с расхождением: ${done.diff}`, link: `/warehouse/goods/transfers/${id}` }, u.id);
      return done;
    });
    if ("ask" in r) return { needConfirm: `Не указано, сколько пришло (товаров: ${r.ask.length}):\n${some(r.ask)}\n\nСчитать, что пришло столько же, сколько отправлено?` };
    refresh();
    return { ok: r.diff ? `Принято. Не сошлось товаров: ${r.diff}` : "Принято, всё сошлось" };
  });
}

export async function changeTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await need();
    const id = idOf(fd.get("id"));
    const what = fd.get("what");
    if (what !== "unreceive" && what !== "cancel" && what !== "restore") throw new UserError("Неизвестное действие");
    const below = await db.transaction((tx) => changeTransfer(tx, id, what, u.id));
    refresh();
    return { ok: { unreceive: "Приёмка отменена", cancel: "Перемещение отменено", restore: "Перемещение возвращено" }[what] + belowText(below) };
  });
}
