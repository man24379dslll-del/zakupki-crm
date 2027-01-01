"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { diff, FIN_LOG, logActivity, notify } from "@/lib/audit";
import { ACTION_LABEL, canEditRequest, DIRECTION_LABEL, hasBankNumber, nextStatus, nextTransfer, requestNo, sumMoney, transferNo, type Direction, type RequestAction } from "@/lib/fin/rules";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { addDays, fmtDate, fmtMoney, today } from "@/lib/format";
import { PERMS, type SessionUser } from "@/lib/permissions";
import { formFiles, saveUploadedFiles } from "@/lib/services/contracts";
import { activeArticle, balanceOf, deskRows, FIN_START, finStart, getDesk, getRequest, listTransfers, lockFin, openOrders, ORDERS_ARTICLE, type Desk } from "@/lib/services/fin";
import { finUser, isId, whoFor } from "@/lib/services/fin-access";
import { kickFin, MAX_BACK } from "@/lib/services/fin-sync";
import { notifyByPerm } from "@/lib/services/warehouse-notices";
import { isDate, isMonth, monthOf } from "@/lib/warehouse/month";
import type { ActionResult } from "@/components/client";

const BASE = "/fin";
const money = (n: number) => `${fmtMoney(n, 2)}`;

function amountOf(fd: FormData, k = "amount", zero = false) {
  const n = fnum(fd.get(k));
  if (n === null || Number.isNaN(n) || n < 0 || (!zero && n === 0) || n > 1_000_000_000) throw new UserError("Введите сумму числом, например 1250,50");
  return Math.round(n * 100) / 100;
}
/** Текст без номеров карт и счетов: их в программе не храним */
function textOf(fd: FormData, k: string, max = 300) {
  const s = fstr(fd.get(k))?.slice(0, max) ?? null;
  if (hasBankNumber(s)) throw new UserError("Похоже, здесь номер карты или счёта. В программе их не храним: уберите номер, можно написать «карта, последние 4 цифры»");
  return s;
}
function dayOf(v: string | null, label: string, desk?: Desk) {
  if (!isDate(v)) throw new UserError(`${label}: укажите дату`);
  if (v > today()) throw new UserError(`${label}: этот день ещё не наступил`);
  if (desk && v < desk.startOn) throw new UserError(`${label}: касса «${desk.name}» ведётся с ${fmtDate(desk.startOn)}, более ранние деньги уже в сумме на начало`);
  return v;
}
/** Касса, в которую сотрудник может вносить */
async function deskFor(u: SessionUser, id: unknown, tx: Tx) {
  const desk = await getDesk(String(id ?? ""), tx);
  if (!desk) throw new UserError("Выберите кассу");
  const who = await whoFor(u, desk.id, tx);
  if (!who.work && !who.manage) throw new UserError(`Касса «${desk.name}» вам не назначена`);
  if (!desk.isActive) throw new UserError(`Касса «${desk.name}» закрыта`);
  return desk;
}
/** Остаток уйдёт в минус — спрашиваем, но не запрещаем: приход могли ещё не внести */
async function shortage(desk: Desk, minus: number, ok: boolean, tx: Tx) {
  const left = sumMoney([await balanceOf(desk.id, tx), -minus]);
  return left < 0 && !ok ? `В кассе «${desk.name}» не хватает ${money(-left)}. Возможно, не внесён приход.\n\nВсё равно провести?` : null;
}

// ---------- заявки ----------
const LABELS = { desk: "Касса", direction: "Вид", article: "Статья", amount: "Сумма", period: "За месяц", dueOn: "Дата", counterparty: "Кому или от кого", comment: "Комментарий" };

/** Новая заявка и правка: одна форма. Кнопка «Отправить» — сразу на согласование */
export async function saveRequestAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const id = fstr(fd.get("id"));
    const send = fd.get("send") === "1";
    const files = id ? [] : formFiles(fd);
    const saved = await db.transaction(async (tx) => {
      await lockFin(tx);
      const before = id ? await getRequest(id, tx) : null;
      if (id && !before) throw new UserError("Заявка не найдена");
      if (before) {
        if (!canEditRequest(before.status, await whoFor(u, before.desk_id, tx))) throw new UserError("Эту заявку уже нельзя изменить: обновите страницу");
        if (String(before.version) !== fd.get("version")) throw new UserError("Пока вы вводили, эту заявку изменил кто-то другой. Обновите страницу и внесите ещё раз");
      }
      const desk = await deskFor(u, fd.get("deskId"), tx);
      const direction = fd.get("direction") as Direction;
      if (direction !== "IN" && direction !== "OUT") throw new UserError("Выберите: приход или расход");
      const article = await activeArticle(String(fd.get("articleId") ?? ""), direction, tx);
      if (!article || (!article.isActive && article.id !== before?.article_id)) throw new UserError(`Выберите статью: ${DIRECTION_LABEL[direction].toLowerCase()}`);
      const dueOn = fdate(fd.get("dueOn"));
      if (!isDate(dueOn)) throw new UserError("Укажите дату");
      // расход можно запланировать, а полученные деньги — только прошедшим днём
      if (direction === "IN") dayOf(dueOn, "Когда получили", desk);
      const period = fstr(fd.get("period")) ?? monthOf(dueOn);
      if (!isMonth(period)) throw new UserError("Укажите, за какой месяц");
      const row = { deskId: desk.id, direction, articleId: article.id, amount: amountOf(fd).toFixed(2), period, dueOn, counterparty: textOf(fd, "counterparty", 200), comment: textOf(fd, "comment", 1000) };
      const status = send ? ("REVIEW" as const) : (before?.status ?? ("DRAFT" as const));
      const R = schema.finRequests;
      let res: { id: string; number: number };
      if (before) {
        const shown = { desk: desk.name, direction: DIRECTION_LABEL[direction], article: article.name, amount: row.amount, period, dueOn, counterparty: row.counterparty, comment: row.comment };
        const changes = diff({ desk: before.desk, direction: DIRECTION_LABEL[before.direction], article: before.article, amount: before.amount, period: before.period, dueOn: before.due_on, counterparty: before.counterparty, comment: before.comment }, shown, LABELS);
        await tx.update(R).set({ ...row, status, version: before.version + 1 }).where(eq(R.id, before.id));
        res = before;
        if (Object.keys(changes).length) await logActivity(tx, { userId: u.id, action: "update", entityType: FIN_LOG.request, entityId: before.id, summary: `Фин СРМ: заявка ${requestNo(before.number)} изменена`, changes });
      } else {
        [res] = await tx.insert(R).values({ ...row, status, createdById: u.id }).returning({ id: R.id, number: R.number });
        await logActivity(tx, { userId: u.id, action: "create", entityType: FIN_LOG.request, entityId: res.id, summary: `Фин СРМ: заявка ${requestNo(res.number)}, ${DIRECTION_LABEL[direction].toLowerCase()} ${money(Number(row.amount))}, ${article.name}, касса «${desk.name}»` });
        if (files.length) await saveUploadedFiles(tx, "fin_request", res.id, files, u.id);
      }
      if (send) await sent(tx, u, res, desk.name);
      return res;
    });
    revalidatePath(BASE, "layout");
    if (!id) redirect(`${BASE}/requests/${saved.id}`);
    return { ok: send ? "Отправлено на согласование" : "Сохранено" };
  });
}
/** Сумму в уведомление не пишем: оно уходит и письмом */
async function sent(tx: Tx, u: SessionUser, r: { id: string; number: number }, desk: string) {
  await logActivity(tx, { userId: u.id, action: "status", entityType: FIN_LOG.request, entityId: r.id, summary: `Фин СРМ: заявка ${requestNo(r.number)} отправлена на согласование` });
  await notifyByPerm(tx, PERMS.finManage, { type: "fin_approval", title: `Согласуйте заявку ${requestNo(r.number)}`, body: `Касса «${desk}», отправил(а) ${u.name}`, link: `${BASE}/requests/${r.id}` }, u.id);
}

const DONE_TEXT: Record<RequestAction, string> = { send: "отправлена на согласование", approve: "согласована", return: "возвращена на доработку", reject: "отклонена", pay: "оплачена", cancel: "отменена" };
export async function requestStepAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const action = String(fd.get("action")) as RequestAction;
    if (!Object.hasOwn(ACTION_LABEL, action)) throw new UserError("Форма устарела: обновите страницу");
    const ok = fd.get("confirm") === "1";
    const res = await db.transaction(async (tx): Promise<ActionResult> => {
      await lockFin(tx);
      const r = await getRequest(String(fd.get("id")), tx);
      if (!r) throw new UserError("Заявка не найдена");
      const next = nextStatus(r, action, await whoFor(u, r.desk_id, tx));
      if (!next || String(r.version) !== fd.get("version")) throw new UserError("Заявку уже изменил кто-то другой, или у вас нет права на это действие. Обновите страницу");
      const desk = (await getDesk(r.desk_id, tx))!;
      const note = textOf(fd, "note");
      const why = action === "return" || action === "reject" || (action === "cancel" && r.status !== "DRAFT");
      if (why && !note) throw new UserError("Напишите причину: её увидит автор заявки");
      const set: Partial<typeof schema.finRequests.$inferInsert> = { status: next, version: r.version + 1, note: why ? note : null };
      if (action === "approve" || action === "return" || action === "reject") Object.assign(set, { decidedById: u.id, decidedAt: new Date() });
      if (next === "DONE") {
        const paidOn = action === "pay" ? dayOf(fdate(fd.get("paidOn")), "Когда оплатили", desk) : dayOf(r.due_on, "Когда получили", desk);
        if (r.direction === "OUT") {
          const ask = await shortage(desk, Number(r.amount), ok, tx);
          if (ask) return { needConfirm: ask };
        }
        Object.assign(set, { paidOn, paidById: u.id });
      }
      if (r.status === "DONE" && r.direction === "IN") {
        const ask = await shortage(desk, Number(r.amount), ok, tx);
        if (ask) return { needConfirm: ask };
      }
      await tx.update(schema.finRequests).set(set).where(eq(schema.finRequests.id, r.id));
      // деньги по заказам снова ждут внесения
      if (next === "CANCELLED" && r.source === "orders") await tx.update(schema.finOrders).set({ requestId: null }).where(eq(schema.finOrders.requestId, r.id));
      if (action === "send") await sent(tx, u, r, r.desk);
      else {
        await logActivity(tx, { userId: u.id, action: "status", entityType: FIN_LOG.request, entityId: r.id, summary: `Фин СРМ: заявка ${requestNo(r.number)} ${DONE_TEXT[action]}${why && note ? `: ${note}` : ""}` });
        if (r.created_by_id && r.created_by_id !== u.id) await notify(tx, { userId: r.created_by_id, type: "fin_request", title: `Заявка ${requestNo(r.number)} ${DONE_TEXT[action]}`, body: why && note ? note : undefined, link: `${BASE}/requests/${r.id}` });
      }
      return { ok: `Заявка ${DONE_TEXT[action]}` };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

// ---------- переводы ----------
export async function createTransferAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const res = await db.transaction(async (tx): Promise<ActionResult> => {
      await lockFin(tx);
      const from = await deskFor(u, fd.get("fromId"), tx);
      const to = await getDesk(String(fd.get("toId") ?? ""), tx);
      if (!to || !to.isActive) throw new UserError("Выберите, в какую кассу перевести");
      if (to.id === from.id) throw new UserError("Кассы должны быть разными");
      const amount = amountOf(fd);
      const sentOn = dayOf(fdate(fd.get("sentOn")), "Когда отправили", from);
      const comment = textOf(fd, "comment");
      const ask = await shortage(from, amount, fd.get("confirm") === "1", tx);
      if (ask) return { needConfirm: ask };
      const [t] = await tx.insert(schema.finTransfers).values({ fromId: from.id, toId: to.id, amount: amount.toFixed(2), sentOn, comment, createdById: u.id }).returning();
      await logActivity(tx, { userId: u.id, action: "create", entityType: FIN_LOG.transfer, entityId: t.id, summary: `Фин СРМ: перевод ${transferNo(t.number)}, ${money(amount)}: «${from.name}» → «${to.name}»` });
      const people = await tx.select({ id: schema.finDeskUsers.userId }).from(schema.finDeskUsers).where(eq(schema.finDeskUsers.deskId, to.id));
      const note = { type: "fin_transfer", title: `Подтвердите перевод ${transferNo(t.number)}`, body: `Из кассы «${from.name}» в «${to.name}». Когда деньги придут, нажмите «Получено»`, link: `${BASE}/transfers?status=PATH` };
      for (const p of people) if (p.id !== u.id) await notify(tx, { userId: p.id, ...note });
      // у кассы нет ответственного — подтвердит руководитель
      if (!people.length) await notifyByPerm(tx, PERMS.finManage, note, u.id);
      return { ok: `Перевод ${transferNo(t.number)} создан. Деньги в пути, пока получатель не нажмёт «Получено»` };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

export async function transferStepAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const action = fd.get("action") === "receive" ? "receive" : "cancel";
    const res = await db.transaction(async (tx): Promise<ActionResult> => {
      await lockFin(tx);
      const id = String(fd.get("id"));
      const t = isId(id) ? (await listTransfers(u, { desk: "", status: "", id }, 1, 0, tx)).rows[0] : null;
      if (!t) throw new UserError("Перевод не найден");
      const manage = (await whoFor(u, t.to_id, tx)).manage;
      const next = nextTransfer(t.status, action, { from: t.from_mine, to: t.to_mine, manage });
      if (!next) throw new UserError("Перевод уже изменил кто-то другой, или у вас нет права на это действие. Обновите страницу");
      const to = (await getDesk(t.to_id, tx))!;
      if (action === "receive") {
        const day = dayOf(fdate(fd.get("receivedOn")), "Когда получили", to);
        if (day < t.sent_on) throw new UserError("Деньги не могли прийти раньше, чем их отправили");
        await tx.update(schema.finTransfers).set({ status: next, receivedOn: day, receivedById: u.id }).where(eq(schema.finTransfers.id, t.id));
      } else {
        if (t.status === "DONE") {
          const ask = await shortage(to, Number(t.amount), fd.get("confirm") === "1", tx);
          if (ask) return { needConfirm: ask };
        }
        await tx.update(schema.finTransfers).set({ status: next }).where(eq(schema.finTransfers.id, t.id));
      }
      const what = action === "receive" ? "получен" : "отменён";
      await logActivity(tx, { userId: u.id, action: "status", entityType: FIN_LOG.transfer, entityId: t.id, summary: `Фин СРМ: перевод ${transferNo(t.number)} ${what}` });
      return { ok: `Перевод ${what}` };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

// ---------- деньги по заказам ----------
export async function handoverAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const ids = new Set(fd.getAll("order").map(Number).filter((n) => Number.isInteger(n) && n > 0));
    if (!ids.size) throw new UserError("Отметьте заказы, деньги по которым вы получили");
    const res = await db.transaction(async (tx) => {
      await lockFin(tx);
      const desk = await deskFor(u, fd.get("deskId"), tx);
      const day = dayOf(fdate(fd.get("day")), "Когда внесли", desk);
      const list = (await openOrders(desk, null, null, tx)).filter((o) => ids.has(o.id));
      const stale = "Список заказов изменился: часть уже внесли или СРМ обновила суммы. Обновите страницу и отметьте заново";
      if (list.length !== ids.size || list.some((o) => o.amount === null)) throw new UserError(stale);
      const sum = sumMoney(list.map((o) => o.amount));
      if (sum !== sumMoney([fnum(fd.get("sum"))])) throw new UserError(stale);
      if (!sum) throw new UserError("Сумма выбранных заказов — ноль: вносить нечего");
      const courier = textOf(fd, "courier", 200);
      const comment = textOf(fd, "comment");
      const [found] = await tx.select().from(schema.finArticles).where(and(eq(schema.finArticles.direction, "IN"), eq(schema.finArticles.name, ORDERS_ARTICLE)));
      const article = found ?? (await tx.insert(schema.finArticles).values({ direction: "IN", name: ORDERS_ARTICLE }).returning())[0];
      const [r] = await tx.insert(schema.finRequests).values({ deskId: desk.id, direction: "IN", articleId: article.id, amount: sum.toFixed(2), period: monthOf(day), dueOn: day, paidOn: day, paidById: u.id, counterparty: courier, comment, status: "DONE", source: "orders", createdById: u.id }).returning();
      const marked = await tx.update(schema.finOrders).set({ requestId: r.id }).where(and(inArray(schema.finOrders.id, [...ids]), isNull(schema.finOrders.requestId))).returning({ id: schema.finOrders.id });
      if (marked.length !== ids.size) throw new UserError(stale);
      await logActivity(tx, { userId: u.id, action: "create", entityType: FIN_LOG.request, entityId: r.id, summary: `Фин СРМ: в кассу «${desk.name}» внесено ${money(sum)} по заказам (${ids.size}), заявка ${requestNo(r.number)}` });
      return { ok: `Внесено ${money(sum)}, заявка ${requestNo(r.number)}` };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

// ---------- пересчёт ----------
export async function checkAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser();
    const res = await db.transaction(async (tx) => {
      await lockFin(tx);
      const desk = await deskFor(u, fd.get("deskId"), tx);
      const counted = amountOf(fd, "counted", true);
      const expected = sumMoney([await balanceOf(desk.id, tx)]);
      const gap = sumMoney([counted, -expected]);
      const comment = textOf(fd, "comment");
      if (gap && !comment && fd.get("confirm") !== "1") return { needConfirm: `В программе ${money(expected)}, у вас ${money(counted)}: ${gap > 0 ? "лишние" : "не хватает"} ${money(Math.abs(gap))}.\nПроверьте, всё ли внесено. Записать пересчёт с расхождением?` };
      const [c] = await tx.insert(schema.finChecks).values({ deskId: desk.id, counted: counted.toFixed(2), expected: expected.toFixed(2), comment, createdById: u.id }).returning();
      await logActivity(tx, { userId: u.id, action: "create", entityType: FIN_LOG.desk, entityId: c.id, summary: `Фин СРМ: пересчёт кассы «${desk.name}»: ${money(counted)}, ${gap ? `расхождение ${money(gap)}` : "сошлось"}` });
      return { ok: gap ? `Записано. Расхождение ${money(gap)}` : "Записано: касса сошлась" };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

// ---------- настройка ----------
const keyOf = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9]+/g, " ").trim();

export async function saveDeskAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const id = fstr(fd.get("id"));
    const name = textOf(fd, "name", 80)?.replace(/\s+/g, " ");
    if (!name || !keyOf(name)) throw new UserError("Введите название кассы");
    const startOn = dayOf(fdate(fd.get("startOn")), "С какого дня ведём");
    const row = { name, key: keyOf(name), kind: fd.get("kind") === "ACCOUNT" ? ("ACCOUNT" as const) : ("CASH" as const), startOn, startSum: amountOf(fd, "startSum", true).toFixed(2), isActive: id ? fd.get("isActive") === "1" : true };
    const people = [...new Set(fd.getAll("user").map(String).filter(isId))];
    const res = await db.transaction(async (tx) => {
      await lockFin(tx);
      const D = schema.finDesks;
      const [twin] = await tx.select().from(D).where(eq(D.key, row.key));
      if (twin && twin.id !== id) throw new UserError(`Касса «${twin.name}» уже есть`);
      const before = id ? await getDesk(id, tx) : null;
      if (id && !before) throw new UserError("Касса не найдена");
      if (before?.isActive && !row.isActive) {
        const d = (await deskRows(u, tx)).find((x) => x.id === id)!;
        if (sumMoney([d.balance])) throw new UserError(`В кассе ещё ${money(d.balance)}. Переведите деньги в другую кассу, потом закройте`);
        if (d.toPay || d.review || d.incoming) throw new UserError("У кассы есть незакрытые заявки или деньги в пути. Завершите их, потом закройте кассу");
      }
      const [desk] = before ? await tx.update(D).set(row).where(eq(D.id, before.id)).returning() : await tx.insert(D).values(row).returning();
      const DU = schema.finDeskUsers;
      const was = (await tx.select().from(DU).where(eq(DU.deskId, desk.id))).map((x) => x.userId);
      await tx.delete(DU).where(eq(DU.deskId, desk.id));
      if (people.length) await tx.insert(DU).values(people.map((userId) => ({ deskId: desk.id, userId })));
      const names = new Map((await tx.select({ id: schema.users.id, name: schema.users.name }).from(schema.users)).map((x) => [x.id, x.name]));
      const list = (ids: string[]) => ids.map((x) => names.get(x)).sort().join(", ");
      const view = (d: Desk | null, ids: string[]) => ({ "Название": d?.name, "Вид": d && (d.kind === "CASH" ? "наличные" : "счёт"), "Начало": d?.startOn, "Сумма на начало": d?.startSum, "Действует": d && (d.isActive ? "да" : "нет"), "Кто ведёт": list(ids) });
      const changes = diff(view(before, was), view(desk, people));
      if (!before || Object.keys(changes).length) await logActivity(tx, { userId: u.id, action: before ? "update" : "create", entityType: FIN_LOG.desk, entityId: desk.id, summary: `Фин СРМ: касса «${desk.name}» ${before ? "изменена" : "создана"}`, changes: before ? changes : null });
      return { ok: before ? "Сохранено" : `Касса «${desk.name}» создана` };
    });
    revalidatePath(BASE, "layout");
    return res;
  });
}

/** Кассы сразу для отмеченных складов Lucky Stock: название — город склада, на начало — ноль */
export async function desksFromStockAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const ids = fd.getAll("warehouse").map(String).filter(isId);
    if (!ids.length) throw new UserError("Отметьте склады");
    const startOn = dayOf(fdate(fd.get("startOn")), "С какого дня ведём");
    const n = await db.transaction(async (tx) => {
      await lockFin(tx);
      const list = await tx.select().from(schema.stockWarehouses).where(inArray(schema.stockWarehouses.id, ids));
      const made = await tx.insert(schema.finDesks).values(list.map((w) => ({ name: w.shortName, key: keyOf(w.shortName), warehouseId: w.id, startOn }))).onConflictDoNothing().returning();
      if (made.length) await logActivity(tx, { userId: u.id, action: "create", entityType: FIN_LOG.setup, entityId: "desks", summary: `Фин СРМ: созданы кассы: ${made.map((d) => d.name).join(", ")}` });
      return made.length;
    });
    revalidatePath(BASE, "layout");
    return { ok: n ? `Создано касс: ${n}. Теперь назначьте, кто их ведёт, и впишите сумму на начало` : "Такие кассы уже есть" };
  });
}

/** Области: поле d:<область> — касса или пусто */
export async function saveAreasAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const n = await db.transaction(async (tx) => {
      await lockFin(tx);
      const A = schema.finAreas;
      const desks = new Map((await tx.select().from(schema.finDesks)).map((d) => [d.id, d.name]));
      const was = new Map((await tx.select().from(A).where(eq(A.city, ""))).map((a) => [a.region, a.deskId]));
      const changes: Record<string, [unknown, unknown]> = {};
      for (const [k, v] of fd.entries()) {
        if (!k.startsWith("d:")) continue;
        const region = k.slice(2, 122);
        const deskId = String(v);
        if ((was.get(region) ?? "") === deskId) continue;
        if (deskId && !desks.has(deskId)) throw new UserError("Форма устарела: обновите страницу");
        if (deskId) await tx.insert(A).values({ region, city: "", deskId }).onConflictDoUpdate({ target: [A.region, A.city], set: { deskId } });
        else await tx.delete(A).where(and(eq(A.region, region), eq(A.city, "")));
        changes[region || "Область не указана"] = [desks.get(was.get(region) ?? "") ?? null, desks.get(deskId) ?? null];
      }
      const count = Object.keys(changes).length;
      if (count) await logActivity(tx, { userId: u.id, action: "update", entityType: FIN_LOG.setup, entityId: "areas", summary: "Фин СРМ: изменены области касс", changes });
      return count;
    });
    revalidatePath(BASE, "layout");
    return { ok: n ? `Сохранено, областей изменено: ${n}` : "Изменений нет" };
  });
}

/** Город-исключение: сдаёт не в ту кассу, что вся область */
export async function saveCityAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const region = fstr(fd.get("region")) ?? "";
    const city = fstr(fd.get("city"))?.replace(/\s+/g, " ").slice(0, 120);
    if (!region || !city) throw new UserError("Выберите область и впишите город");
    const remove = fd.get("what") === "remove";
    await db.transaction(async (tx) => {
      await lockFin(tx);
      const A = schema.finAreas;
      const desk = remove ? null : await getDesk(String(fd.get("deskId") ?? ""), tx);
      if (!remove && !desk) throw new UserError("Выберите кассу");
      if (desk) await tx.insert(A).values({ region, city, deskId: desk.id }).onConflictDoUpdate({ target: [A.region, A.city], set: { deskId: desk.id } });
      else await tx.delete(A).where(and(eq(A.region, region), eq(A.city, city)));
      await logActivity(tx, { userId: u.id, action: "update", entityType: FIN_LOG.setup, entityId: "areas", summary: desk ? `Фин СРМ: ${city} (${region}) сдаёт в кассу «${desk.name}»` : `Фин СРМ: ${city} (${region}) снова сдаёт вместе с областью` });
    });
    revalidatePath(BASE, "layout");
    return { ok: remove ? "Убрано" : "Сохранено" };
  });
}

export async function saveArticleAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const A = schema.finArticles;
    const id = fstr(fd.get("id"));
    if (id) {
      const [a] = isId(id) ? await db.select().from(A).where(eq(A.id, id)) : [];
      if (!a) throw new UserError("Статья не найдена");
      if (a.name === ORDERS_ARTICLE) throw new UserError("Эту статью скрыть нельзя: на неё вносятся деньги по заказам");
      await db.update(A).set({ isActive: !a.isActive }).where(eq(A.id, a.id));
      await logActivity(db, { userId: u.id, action: "update", entityType: FIN_LOG.setup, entityId: a.id, summary: `Фин СРМ: статья «${a.name}» ${a.isActive ? "скрыта" : "снова видна"}` });
      revalidatePath(BASE, "layout");
      return { ok: a.isActive ? "Скрыта" : "Возвращена" };
    }
    const direction = fd.get("direction") === "IN" ? ("IN" as const) : ("OUT" as const);
    const name = textOf(fd, "name", 80)?.replace(/\s+/g, " ");
    if (!name) throw new UserError("Введите название статьи");
    const all = await db.select().from(A).where(eq(A.direction, direction));
    if (all.some((a) => keyOf(a.name) === keyOf(name))) throw new UserError("Такая статья уже есть, возможно, среди скрытых");
    const [a] = await db.insert(A).values({ direction, name }).returning();
    await logActivity(db, { userId: u.id, action: "create", entityType: FIN_LOG.setup, entityId: a.id, summary: `Фин СРМ: добавлена статья «${name}» (${DIRECTION_LABEL[direction].toLowerCase()})` });
    revalidatePath(BASE, "layout");
    return { ok: "Добавлено" };
  });
}

/** С какого дня читать доставленные заказы из СРМ */
export async function saveStartAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await finUser(true);
    const day = dayOf(fdate(fd.get("start")), "День начала");
    if (day < addDays(today(), -MAX_BACK)) throw new UserError(`День начала — не раньше ${fmtDate(addDays(today(), -MAX_BACK))}: дальше СРМ читается слишком долго`);
    await db.transaction(async (tx) => {
      await lockFin(tx);
      const was = await finStart(tx);
      if (was === day) return;
      await tx.insert(schema.settings).values({ key: FIN_START, value: day }).onConflictDoUpdate({ target: schema.settings.key, set: { value: day } });
      await logActivity(tx, { userId: u.id, action: "update", entityType: FIN_LOG.setup, entityId: "start", summary: `Фин СРМ: деньги по заказам считаются с ${fmtDate(day)}`, changes: { "День начала": [was, day] } });
    });
    kickFin();
    revalidatePath(BASE, "layout");
    return { ok: "Сохранено. Заказы читаются из СРМ: за месяц это занимает несколько минут" };
  });
}

/** Обновить заказы сейчас */
export async function refreshFinAction(_: ActionResult, __: FormData): Promise<ActionResult> {
  return safe(async () => {
    await finUser();
    kickFin();
    return { ok: "Обновление началось. Обновите страницу через минуту" };
  });
}
