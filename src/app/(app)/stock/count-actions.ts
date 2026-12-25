"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { logActivity, notify, type Changes } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { fmtDate, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { StockApiError } from "@/lib/stock/api";
import { BlankError, checkRegrade, compare, needRecount, parseCountBlank, parseQty, suggestRegrades, writeoffFromCount } from "@/lib/stock/count";
import { isPdf, matchCountPdf, readCountPdf, type PdfDoc } from "@/lib/stock/count-pdf";
import { ACTIVE, bookFromApi, crmTime, getCount, getWriteoff, movesSince, recountIds, costsFromApi, warehousePeople, type CountData } from "@/lib/services/counts";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;
const uuid = (v: FormDataEntryValue | null) => (UUID.test(String(v ?? "")) ? String(v) : null);
const done = (id: string) => {
  revalidatePath("/stock", "layout");
  return id;
};

async function loadFor(fd: FormData, statuses: CountData["status"][]) {
  const id = uuid(fd.get("id"));
  const c = id ? await getCount(id) : null;
  if (!c || c.deletedAt) throw new UserError("Инвентаризация не найдена или удалена");
  if (!statuses.includes(c.status)) throw new UserError("Инвентаризация уже в другом состоянии. Обновите страницу");
  return c;
}

// ---------- назначить ----------
export async function saveCountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    const before = id ? await getCount(id) : null;
    if (id && (!before || before.deletedAt)) throw new UserError("Инвентаризация не найдена");
    if (before && before.status !== "PLANNED") throw new UserError("Изменить можно только ещё не начатую инвентаризацию");
    const warehouseId = uuid(fd.get("warehouseId"));
    const [w] = warehouseId ? await db.select().from(schema.stockWarehouses).where(eq(schema.stockWarehouses.id, warehouseId)) : [];
    if (!w || w.isIgnored) throw new UserError("Выберите склад");
    const plannedDate = fdate(fd.get("plannedDate"));
    if (!plannedDate) throw new UserError("Укажите дату");
    if (!before && plannedDate < today()) throw new UserError("Дата уже прошла");
    // ответственный — только ФИО (склад присылает пересчёт, вносит руководитель); не указан — по складу из «Кому и от кого»
    let responsibleName = fstr(fd.get("responsibleName"))?.replace(/\s+/g, " ").slice(0, 120) ?? null;
    if (!responsibleName) responsibleName = (await warehousePeople()).byWarehouse.get(w.id) ?? null;
    if (!responsibleName) throw new UserError(`Укажите ответственного. Для склада «${w.shortName}» его нет в «Кому и от кого» — добавьте получателя этого склада там, тогда в следующий раз он подставится сам`);
    const note = fstr(fd.get("note"))?.slice(0, 2000) ?? null;
    const [busy] = await db
      .select({ number: schema.stockCounts.number, date: schema.stockCounts.plannedDate })
      .from(schema.stockCounts)
      .where(and(eq(schema.stockCounts.warehouseId, w.id), isNull(schema.stockCounts.deletedAt), inArray(schema.stockCounts.status, ACTIVE), id ? ne(schema.stockCounts.id, id) : undefined));
    if (busy) throw new UserError(`По складу «${w.shortName}» уже есть незавершённая инвентаризация № ${busy.number} на ${fmtDate(busy.date)}`);
    const values = { warehouseId: w.id, plannedDate, responsibleId: null, responsibleName, note };
    const savedId = await db.transaction(async (tx) => {
      const [c] = before
        ? await tx
            .update(schema.stockCounts)
            .set({ ...values, remindedAt: before.plannedDate === plannedDate ? before.remindedAt : null })
            .where(eq(schema.stockCounts.id, before.id))
            .returning()
        : await tx
            .insert(schema.stockCounts)
            .values({ ...values, createdById: u.id })
            .returning();
      const changes: Changes = {};
      if (before) {
        const cmp = (label: string, a: unknown, b: unknown) => {
          if ((a ?? "") !== (b ?? "")) changes[label] = [a ?? null, b ?? null];
        };
        cmp("Склад", before.warehouse, w.shortName);
        cmp("Дата", fmtDate(before.plannedDate), fmtDate(plannedDate));
        cmp("Ответственный", before.responsible, responsibleName);
        cmp("Примечание", before.note, note);
      }
      await logActivity(tx, {
        userId: u.id,
        action: before ? "update" : "create",
        entityType: "stock",
        entityId: c.id,
        summary: `${before ? "Изменена" : "Назначена"} инвентаризация № ${c.number}: ${w.shortName} на ${fmtDate(plannedDate)}, ответственный ${responsibleName}`,
        changes,
      });
      return c.id;
    });
    redirect(`/stock/counts/${done(savedId)}`);
  });
}

export async function cancelCountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ACTIVE);
    await db.update(schema.stockCounts).set({ status: "CANCELLED" }).where(eq(schema.stockCounts.id, c.id));
    await logActivity(db, { userId: u.id, action: "update", entityType: "stock", entityId: c.id, summary: `Отменена инвентаризация № ${c.number} (${c.warehouse})`, changes: { Статус: [c.status, "CANCELLED"] } });
    done(c.id);
    return { ok: "Отменена" };
  });
}

// ---------- начать: снять учётный остаток из СРМ ----------
export async function startCountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["PLANNED"]);
    if (fd.get("confirm") !== "1")
      return {
        needConfirm: `${c.plannedDate !== today() ? `Инвентаризация назначена на ${fmtDate(c.plannedDate)}, а сегодня ${fmtDate(today())}.\n` : ""}Сейчас программа возьмёт из СРМ учётный остаток склада «${c.warehouse}».\nДо сдачи пересчёта отгрузки и приёмку на этом складе нужно остановить. Собранные, но не отданные курьеру заказы и непринятые возвраты отложите отдельно — их не считают.\nНачать?`,
      };
    const book = await bookFromApi(c.warehouseKey).catch((e) => {
      throw e instanceof StockApiError ? new UserError(`Не удалось взять остаток из СРМ: ${e.message}`) : e;
    });
    const goods = await db.select().from(schema.stockProducts).where(eq(schema.stockProducts.isIgnored, false));
    goods.sort((a, b) => a.name.localeCompare(b.name, "ru"));
    const now = new Date();
    await db.transaction(async (tx) => {
      const [ok] = await tx
        .update(schema.stockCounts)
        .set({ status: "COUNTING", startedAt: now, startedById: u.id })
        .where(and(eq(schema.stockCounts.id, c.id), eq(schema.stockCounts.status, "PLANNED")))
        .returning({ id: schema.stockCounts.id });
      if (!ok) throw new UserError("Инвентаризацию уже начали");
      await tx.delete(schema.stockCountLines).where(eq(schema.stockCountLines.countId, c.id));
      const rows = goods.map((g, i) => ({ countId: c.id, productId: g.id, name: g.name, bookQty: String(book.qty.get(g.key) ?? 0), cost: book.cost(g.key)?.toString() ?? null, sortOrder: i }));
      for (let i = 0; i < rows.length; i += 1000) await tx.insert(schema.stockCountLines).values(rows.slice(i, i + 1000));
      await logActivity(tx, {
        userId: u.id,
        action: "update",
        entityType: "stock",
        entityId: c.id,
        summary: `Начата инвентаризация № ${c.number} (${c.warehouse}): учётный остаток снят из СРМ, товаров ${rows.length}`,
        changes: { Статус: ["PLANNED", "COUNTING"] },
      });
    });
    done(c.id);
    return { ok: "Начата. Учётный остаток снят из СРМ — теперь пересчитайте товар" };
  });
}

// ---------- пересчёт: сохранить, загрузить бланк, сдать ----------
type Extra = { name: string; counted: number; defect: number | null };

async function writeCounts(c: CountData, values: Map<string, { q: number | null; d: number | null }>, extras: Extra[], userId: string, source = "") {
  const phase = c.status as "COUNTING" | "RECOUNT";
  const allowed = phase === "COUNTING" ? new Set(c.lines.map((l) => l.id)) : recountIds(c);
  const known = new Map(c.lines.map((l) => [normKey(l.name), l]));
  for (const x of extras) {
    if (known.has(normKey(x.name))) throw new UserError(`«${x.name}» уже есть в списке — впишите количество в его строку`);
    if (x.defect !== null && x.defect > x.counted) throw new UserError(`«${x.name}»: брака больше, чем всего`);
  }
  const goods = extras.length ? await db.select({ id: schema.stockProducts.id, key: schema.stockProducts.key }).from(schema.stockProducts) : [];
  const pid = new Map(goods.map((g) => [g.key, g.id]));
  await db.transaction(async (tx) => {
    for (const [id, v] of values) {
      if (!allowed.has(id)) continue;
      if (v.d !== null && v.q !== null && v.d > v.q) throw new UserError(`«${c.lines.find((l) => l.id === id)?.name}»: брака больше, чем всего`);
      await tx
        .update(schema.stockCountLines)
        .set(phase === "COUNTING" ? { counted: v.q === null ? null : String(v.q), defect: String(v.d ?? 0) } : { recounted: v.q === null ? null : String(v.q), ...(v.d !== null ? { defect: String(v.d) } : {}) })
        .where(and(eq(schema.stockCountLines.id, id), eq(schema.stockCountLines.countId, c.id)));
    }
    if (extras.length)
      await tx.insert(schema.stockCountLines).values(
        extras.map((x, i) => ({
          countId: c.id,
          productId: pid.get(normKey(x.name)) ?? null,
          name: x.name,
          bookQty: "0",
          counted: String(x.counted),
          defect: String(x.defect ?? 0),
          isExtra: true,
          sortOrder: 100000 + c.lines.length + i,
        })),
      );
    await logActivity(tx, {
      userId,
      action: "update",
      entityType: "stock",
      entityId: c.id,
      summary: `Внесён пересчёт по инвентаризации № ${c.number} (${c.warehouse})${source}: строк ${values.size}${extras.length ? `, найдено не из списка ${extras.length}` : ""}`,
    });
  });
}

function readForm(fd: FormData, c: CountData) {
  const values = new Map<string, { q: number | null; d: number | null }>();
  const bad: string[] = [];
  for (const l of c.lines) {
    if (!fd.has(`q_${l.id}`)) continue;
    const q = parseQty(fd.get(`q_${l.id}`));
    const d = parseQty(fd.get(`d_${l.id}`));
    if (q === "bad" || d === "bad") bad.push(l.name);
    else values.set(l.id, { q, d });
  }
  const extras: Extra[] = [];
  const names = fd.getAll("x_name");
  const qs = fd.getAll("x_qty");
  const ds = fd.getAll("x_def");
  names.forEach((nm, i) => {
    const name = fstr(nm)?.replace(/\s+/g, " ").slice(0, 300);
    const q = parseQty(qs[i]);
    const d = parseQty(ds[i]);
    if (!name && q === null) return;
    if (!name) return void bad.push(`строка «не из списка» ${i + 1}: нет названия`);
    if (q === null || q === "bad" || d === "bad") return void bad.push(name);
    extras.push({ name, counted: q, defect: d });
  });
  if (bad.length) throw new UserError(`Количество — целое число от 0: ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? ` и ещё ${bad.length - 5}` : ""}`);
  return { values, extras };
}

async function submit(c: CountData, userId: string, confirmed: boolean): Promise<ActionResult> {
  const fresh = (await getCount(c.id))!;
  const phase = fresh.status as "COUNTING" | "RECOUNT";
  const ids = recountIds(fresh);
  const empty = fresh.lines.filter((l) => (phase === "COUNTING" ? l.counted === null : ids.has(l.id) && l.recounted === null));
  if (empty.length && !confirmed)
    return {
      needConfirm: `Не заполнено строк: ${empty.length} (${empty
        .slice(0, 5)
        .map((l) => l.name)
        .join(", ")}${empty.length > 5 ? "…" : ""}). Они будут засчитаны как 0 — товара нет. Сдать?`,
      confirmValue: "submit",
    };
  const now = new Date();
  await db.transaction(async (tx) => {
    if (empty.length)
      await tx
        .update(schema.stockCountLines)
        .set(phase === "COUNTING" ? { counted: "0" } : { recounted: "0" })
        .where(
          inArray(
            schema.stockCountLines.id,
            empty.map((l) => l.id),
          ),
        );
  });
  const after = (await getCount(c.id))!;
  const toRecount = phase === "COUNTING" ? needRecount(after.lines) : [];
  if (toRecount.length) {
    await db.update(schema.stockCounts).set({ status: "RECOUNT" }).where(eq(schema.stockCounts.id, c.id));
    await logActivity(db, {
      userId,
      action: "update",
      entityType: "stock",
      entityId: c.id,
      summary: `Инвентаризация № ${c.number}: первый пересчёт сдан, на повторный — ${toRecount.length} товар(ов)`,
      changes: { Статус: ["COUNTING", "RECOUNT"] },
    });
    return { ok: `Пересчёт принят. Пересчитайте ещё раз ${toRecount.length} товар(ов) — список ниже` };
  }
  const moves = await movesSince(c.warehouseKey, c.startedAt ?? now).catch(() => null);
  await db.transaction(async (tx) => {
    await tx.update(schema.stockCounts).set({ status: "REVIEW", submittedAt: now, movesDuring: moves }).where(eq(schema.stockCounts.id, c.id));
    await logActivity(tx, { userId, action: "update", entityType: "stock", entityId: c.id, summary: `Инвентаризация № ${c.number} (${c.warehouse}): пересчёт сдан на проверку`, changes: { Статус: [phase, "REVIEW"] } });
    if (c.createdById && c.createdById !== userId)
      await notify(tx, { userId: c.createdById, type: "stock_count", title: "Пересчёт сдан — проверьте", body: `${c.warehouse}: инвентаризация № ${c.number}`, link: `/stock/counts/${c.id}` });
  });
  return { ok: "Пересчёт сдан на проверку" };
}

export async function saveCountsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["COUNTING", "RECOUNT"]);
    const { values, extras } = readForm(fd, c);
    if (c.status === "RECOUNT" && extras.length) throw new UserError("На повторном пересчёте новые товары не добавляются");
    await writeCounts(c, values, extras, u.id);
    // «Сдать» нажали сразу или подтвердили «пустые строки — это 0» (кнопка подтверждения передаёт confirm=submit)
    if (fd.get("submit") === "1" || fd.get("confirm") === "submit") {
      const r = await submit(c, u.id, fd.get("confirm") === "submit");
      done(c.id);
      return r;
    }
    done(c.id);
    return { ok: "Сохранено" };
  });
}

const some = (list: string[]) => `${list.slice(0, 5).join("; ")}${list.length > 5 ? ` и ещё ${list.length - 5}` : ""}`;
const docTime = (d: string) => `${fmtDate(d.slice(0, 10))} ${d.slice(11, 16)}`;

/** Что в документе не так с этой инвентаризацией: чужой склад, не завершён, сделан до снятия учёта */
function pdfDoubts(doc: PdfDoc, c: CountData) {
  const out: string[] = [];
  if (!doc.warehouse || normKey(doc.warehouse) !== c.warehouseKey) out.push(`Документ по складу «${doc.warehouse ?? "не указан"}», а инвентаризация — «${c.warehouseName}».`);
  if (doc.status && !/^заверш/i.test(doc.status)) out.push(`Документ в СРМ не завершён: статус «${doc.status}».`);
  const started = c.startedAt ? crmTime(c.startedAt) : null;
  if (doc.date && started && doc.date < started)
    out.push(`Документ сделан ${docTime(doc.date)}, а учётный остаток снят позже — ${docTime(started)}. Если документ уже изменил остатки в СРМ, расхождений программа не увидит.`);
  return out;
}

/** Документ «Инвентаризация» из СРМ в PDF: товары — по названию, брака в нём нет (введённый раньше остаётся) */
async function uploadPdf(c: CountData, buf: Buffer, ids: Set<string>, userId: string, confirmed: boolean): Promise<ActionResult> {
  const doc = await readCountPdf(buf).catch((e) => {
    throw e instanceof BlankError ? new UserError(e.message) : e;
  });
  const doubts = pdfDoubts(doc, c);
  if (doubts.length && !confirmed) return { needConfirm: `${doubts.join("\n")}\nВсё равно загрузить?` };
  const hidden = await db.select({ key: schema.stockProducts.key }).from(schema.stockProducts).where(eq(schema.stockProducts.isIgnored, true));
  const m = matchCountPdf(doc.rows, c.lines, ids, new Set(hidden.map((g) => g.key)));
  if (!m.values.size) throw new UserError("Ни один товар из документа не нашёлся в списке этой инвентаризации. Проверьте, тот ли файл");
  const recount = c.status === "RECOUNT";
  const extras = recount ? [] : m.extra.map((x) => ({ ...x, defect: null }));
  const defect = new Map(c.lines.map((l) => [l.id, l.defect]));
  const title = `документ СРМ${doc.number ? ` № ${doc.number}` : ""}${doc.date ? ` от ${docTime(doc.date)}` : ""}`;
  await writeCounts(c, new Map([...m.values].map(([id, q]) => [id, { q, d: recount ? null : (defect.get(id) ?? 0) }])), extras, userId, `, ${title}`);
  done(c.id);
  return {
    ok: [
      `Загружен ${title}. Заполнено строк: ${m.values.size} из ${ids.size}${extras.length ? `, добавлено не из списка: ${some(extras.map((x) => x.name))}` : ""}.`,
      m.manual.length ? `Впишите сами, сколько есть на складе: ${some(m.manual)}.` : "",
      m.missing.length ? `Нет в документе: ${some(m.missing)}.` : "",
      `Проверьте и нажмите «Сдать ${recount ? "повторный " : ""}пересчёт».`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export async function uploadBlankAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["COUNTING", "RECOUNT"]);
    const f = fd.get("file");
    if (!(f instanceof File) || !f.size) throw new UserError("Выберите файл: заполненный бланк или PDF из СРМ");
    if (f.size > 10 * 1024 * 1024) throw new UserError("Файл больше 10 МБ");
    const ids = c.status === "COUNTING" ? new Set(c.lines.map((l) => l.id)) : recountIds(c);
    const buf = Buffer.from(await f.arrayBuffer());
    if (isPdf(buf)) return uploadPdf(c, buf, ids, u.id, fd.get("confirm") === "1");
    const r = await parseCountBlank(buf, ids).catch((e) => {
      throw e instanceof BlankError ? new UserError(e.message) : e;
    });
    if (c.status === "RECOUNT" && r.extra.length) throw new UserError("В бланке повторного пересчёта есть новые товары — на этом шаге они не добавляются. Уберите их из файла");
    const values = new Map(r.known.map((k) => [k.id, { q: k.counted, d: k.defect }]));
    await writeCounts(c, values, r.extra, u.id);
    done(c.id);
    const filled = r.known.filter((k) => k.counted !== null).length;
    return { ok: `Из бланка заполнено строк: ${filled} из ${ids.size}${r.extra.length ? `, найдено не из списка: ${r.extra.length}` : ""}. Проверьте и нажмите «Сдать пересчёт»` };
  });
}

// ---------- проверка руководителем ----------
export async function saveReasonsAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["REVIEW"]);
    let n = 0;
    await db.transaction(async (tx) => {
      for (const l of c.lines) {
        if (!fd.has(`r_${l.id}`)) continue;
        const reason = fstr(fd.get(`r_${l.id}`))?.slice(0, 500) ?? null;
        if ((reason ?? "") === (l.reason ?? "")) continue;
        await tx.update(schema.stockCountLines).set({ reason }).where(eq(schema.stockCountLines.id, l.id));
        n++;
      }
      if (n) await logActivity(tx, { userId: u.id, action: "update", entityType: "stock", entityId: c.id, summary: `Инвентаризация № ${c.number}: указаны причины расхождений (${n})` });
    });
    done(c.id);
    return { ok: n ? "Причины сохранены" : "Изменений нет" };
  });
}

export async function addRegradeAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["REVIEW"]);
    const list = fd.get("all") === "1" ? suggestRegrades(c.lines, c.regrades) : [{ shortLineId: String(fd.get("short") ?? ""), surplusLineId: String(fd.get("surplus") ?? ""), qty: fnum(fd.get("qty")) ?? 0 }];
    if (!list.length) throw new UserError("Подходящих пар нет");
    const applied = [...c.regrades];
    for (const g of list) {
      const err = checkRegrade(c.lines, applied, g);
      if (err) throw new UserError(err);
      applied.push(g);
    }
    const nameOf = (id: string) => c.lines.find((l) => l.id === id)?.name;
    await db.transaction(async (tx) => {
      await tx.insert(schema.stockCountRegrades).values(list.map((g) => ({ countId: c.id, shortLineId: g.shortLineId, surplusLineId: g.surplusLineId, qty: String(g.qty) })));
      await logActivity(tx, {
        userId: u.id,
        action: "update",
        entityType: "stock",
        entityId: c.id,
        summary: `Инвентаризация № ${c.number}: зачтена пересортица — ${list.map((g) => `${nameOf(g.shortLineId)} ← ${nameOf(g.surplusLineId)} ${g.qty} шт.`).join("; ")}`,
      });
    });
    done(c.id);
    return { ok: "Пересортица зачтена" };
  });
}

export async function removeRegradeAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["REVIEW"]);
    const rid = uuid(fd.get("regradeId"));
    const g = c.regrades.find((x) => x.id === rid);
    if (!g) throw new UserError("Уже убрано");
    await db.delete(schema.stockCountRegrades).where(eq(schema.stockCountRegrades.id, g.id!));
    await logActivity(db, { userId: u.id, action: "update", entityType: "stock", entityId: c.id, summary: `Инвентаризация № ${c.number}: убран зачёт пересортицы ${g.qty} шт.` });
    done(c.id);
    return { ok: "Убрано" };
  });
}

export async function returnToRecountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["REVIEW"]);
    const ids = [...recountIds(c)];
    if (!ids.length) throw new UserError("Расхождений нет — пересчитывать нечего");
    await db.transaction(async (tx) => {
      await tx.update(schema.stockCountLines).set({ recounted: null }).where(inArray(schema.stockCountLines.id, ids));
      await tx.delete(schema.stockCountRegrades).where(eq(schema.stockCountRegrades.countId, c.id));
      await tx.update(schema.stockCounts).set({ status: "RECOUNT", submittedAt: null }).where(eq(schema.stockCounts.id, c.id));
      await logActivity(tx, {
        userId: u.id,
        action: "update",
        entityType: "stock",
        entityId: c.id,
        summary: `Инвентаризация № ${c.number}: возвращена на повторный пересчёт (${ids.length} товар(ов))`,
        changes: { Статус: ["REVIEW", "RECOUNT"] },
      });
    });
    done(c.id);
    return { ok: "Возвращена на повторный пересчёт" };
  });
}

export async function approveCountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const c = await loadFor(fd, ["REVIEW"]);
    const cmp = compare(c.lines, c.regrades);
    const wo = fd.get("writeoff") === "1" ? writeoffFromCount(cmp.rows) : [];
    const legalEntityId = uuid(fd.get("legalEntityId"));
    const woId = await db.transaction(async (tx) => {
      const [ok] = await tx
        .update(schema.stockCounts)
        .set({ status: "APPROVED", approvedAt: new Date(), approvedById: u.id })
        .where(and(eq(schema.stockCounts.id, c.id), eq(schema.stockCounts.status, "REVIEW")))
        .returning({ id: schema.stockCounts.id });
      if (!ok) throw new UserError("Уже утверждена");
      const t = cmp.totals;
      await logActivity(tx, {
        userId: u.id,
        action: "update",
        entityType: "stock",
        entityId: c.id,
        summary: `Утверждена инвентаризация № ${c.number} (${c.warehouse}): излишек ${t.surplus} шт., недостача ${t.shortage} шт. на ${t.shortageSum} ₽, брак ${t.defect} шт.`,
        changes: { Статус: ["REVIEW", "APPROVED"] },
      });
      if (!wo.length) return null;
      const [w] = await tx
        .insert(schema.stockWriteoffs)
        .values({ date: today(), warehouseId: c.warehouseId, legalEntityId, countId: c.id, basis: `Инвентаризация № ${c.number} от ${fmtDate(c.plannedDate)}`, createdById: u.id })
        .returning();
      const pid = new Map(c.lines.map((l) => [l.id, l.productId]));
      await tx
        .insert(schema.stockWriteoffItems)
        .values(wo.map((x, i) => ({ writeoffId: w.id, productId: pid.get(x.lineId) ?? null, name: x.name, qty: String(x.qty), cost: x.cost === null ? null : String(x.cost), reason: x.reason, sortOrder: i })));
      await logActivity(tx, { userId: u.id, action: "create", entityType: "stock", entityId: w.id, summary: `Создан акт списания № ${w.number} по инвентаризации № ${c.number}: позиций ${wo.length}` });
      return w.id;
    });
    done(c.id);
    return { ok: woId ? "Утверждена. Акт списания создан — проверьте его и утвердите" : "Утверждена" };
  });
}

export async function deleteCountAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    if (!id) throw new UserError("Не найдена");
    const [c] = await db
      .update(schema.stockCounts)
      .set({ deletedAt: new Date() })
      .where(and(eq(schema.stockCounts.id, id), isNull(schema.stockCounts.deletedAt), inArray(schema.stockCounts.status, ["PLANNED", "CANCELLED"])))
      .returning({ number: schema.stockCounts.number });
    if (!c) throw new UserError("Удалить можно только не начатую или отменённую инвентаризацию");
    await logActivity(db, { userId: u.id, action: "delete", entityType: "stock", entityId: id, summary: `Удалена инвентаризация № ${c.number}` });
    revalidatePath("/stock", "layout");
    redirect("/stock/counts");
  });
}

// ---------- акты списания ----------
interface WRow {
  name: string;
  qty: number;
  cost: number | null;
  reason: string;
}
function readWriteoffRows(fd: FormData): WRow[] {
  const [names, qtys, costs, reasons] = ["w_name", "w_qty", "w_cost", "w_reason"].map((k) => fd.getAll(k));
  const out: WRow[] = [];
  names.forEach((_, i) => {
    const name = fstr(names[i])?.replace(/\s+/g, " ").slice(0, 300) ?? null;
    const q = parseQty(qtys[i]);
    if (!name && q === null) return;
    if (!name) throw new UserError(`Строка ${i + 1}: укажите товар`);
    if (q === null || q === "bad" || q < 1) throw new UserError(`${name}: количество — целое число от 1`);
    const costRaw = fstr(costs[i]);
    const cost = costRaw === null ? null : fnum(costRaw);
    if (costRaw !== null && (cost === null || cost < 0)) throw new UserError(`${name}: цена — число от 0`);
    const reason = fstr(reasons[i])?.slice(0, 200);
    if (!reason) throw new UserError(`${name}: укажите причину списания`);
    out.push({ name, qty: q, cost, reason });
  });
  if (!out.length) throw new UserError("Добавьте хотя бы один товар");
  return out;
}

export async function saveWriteoffAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    const before = id ? await getWriteoff(id) : null;
    if (id && (!before || before.deletedAt)) throw new UserError("Акт не найден или удалён");
    if (before && before.status !== "DRAFT") throw new UserError("Утверждённый акт не меняется");
    const date = fdate(fd.get("date"));
    if (!date) throw new UserError("Укажите дату");
    const warehouseId = uuid(fd.get("warehouseId"));
    const [w] = warehouseId ? await db.select().from(schema.stockWarehouses).where(eq(schema.stockWarehouses.id, warehouseId)) : [];
    if (!w) throw new UserError("Выберите склад");
    const legalEntityId = uuid(fd.get("legalEntityId"));
    const basis = fstr(fd.get("basis"))?.slice(0, 500) ?? null;
    const commission =
      (fstr(fd.get("commission")) ?? "")
        .split(/\r?\n/)
        .map((s) => s.replace(/\s+/g, " ").trim().slice(0, 200))
        .filter(Boolean)
        .slice(0, 10)
        .join("\n") || null;
    const note = fstr(fd.get("note"))?.slice(0, 2000) ?? null;
    const rows = readWriteoffRows(fd);
    // себестоимость не указана — подставим из СРМ, если там она есть
    if (rows.some((r) => r.cost === null)) {
      const costs = await costsFromApi();
      for (const r of rows) if (r.cost === null) r.cost = costs.get(normKey(r.name)) ?? null;
    }
    const pid = new Map((await db.select({ id: schema.stockProducts.id, key: schema.stockProducts.key }).from(schema.stockProducts)).map((p) => [p.key, p.id]));
    const values = { date, warehouseId: w.id, legalEntityId, basis, commission, note };
    const savedId = await db.transaction(async (tx) => {
      const [a] = before
        ? await tx.update(schema.stockWriteoffs).set(values).where(eq(schema.stockWriteoffs.id, before.id)).returning()
        : await tx
            .insert(schema.stockWriteoffs)
            .values({ ...values, createdById: u.id })
            .returning();
      if (before) await tx.delete(schema.stockWriteoffItems).where(eq(schema.stockWriteoffItems.writeoffId, a.id));
      await tx
        .insert(schema.stockWriteoffItems)
        .values(rows.map((r, i) => ({ writeoffId: a.id, productId: pid.get(normKey(r.name)) ?? null, name: r.name, qty: String(r.qty), cost: r.cost === null ? null : String(r.cost), reason: r.reason, sortOrder: i })));
      const text = (xs: { name: string; qty: number; reason: string }[]) => xs.map((x) => `${x.name} — ${x.qty} шт. (${x.reason})`).join("; ");
      const changes: Changes = {};
      if (before) {
        if (before.date !== date) changes["Дата"] = [fmtDate(before.date), fmtDate(date)];
        if (before.warehouseId !== w.id) changes["Склад"] = [before.warehouse, w.shortName];
        const a1 = text(before.items);
        const a2 = text(rows);
        if (a1 !== a2) changes["Товары"] = [a1, a2];
      }
      await logActivity(tx, {
        userId: u.id,
        action: before ? "update" : "create",
        entityType: "stock",
        entityId: a.id,
        summary: `${before ? "Изменён" : "Создан"} акт списания № ${a.number}: ${w.shortName}, позиций ${rows.length}`,
        changes,
      });
      return a.id;
    });
    revalidatePath("/stock", "layout");
    redirect(`/stock/writeoffs/${savedId}`);
  });
}

export async function approveWriteoffAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    if (!id) throw new UserError("Акт не найден");
    const [a] = await db
      .update(schema.stockWriteoffs)
      .set({ status: "APPROVED", approvedAt: new Date(), approvedById: u.id })
      .where(and(eq(schema.stockWriteoffs.id, id), eq(schema.stockWriteoffs.status, "DRAFT"), isNull(schema.stockWriteoffs.deletedAt)))
      .returning({ number: schema.stockWriteoffs.number });
    if (!a) throw new UserError("Акт уже утверждён или удалён");
    await logActivity(db, { userId: u.id, action: "update", entityType: "stock", entityId: id, summary: `Утверждён акт списания № ${a.number}`, changes: { Статус: ["DRAFT", "APPROVED"] } });
    revalidatePath("/stock", "layout");
    return { ok: "Утверждён" };
  });
}

async function setWriteoffDeleted(fd: FormData, del: boolean): Promise<ActionResult> {
  const u = await requirePerm(PERMS.stockEdit);
  const id = uuid(fd.get("id"));
  if (!id) throw new UserError("Акт не найден");
  const [a] = await db
    .update(schema.stockWriteoffs)
    .set({ deletedAt: del ? new Date() : null })
    .where(and(eq(schema.stockWriteoffs.id, id), del ? isNull(schema.stockWriteoffs.deletedAt) : isNotNull(schema.stockWriteoffs.deletedAt)))
    .returning({ number: schema.stockWriteoffs.number });
  if (!a) throw new UserError(del ? "Акт уже удалён" : "Акт уже восстановлен");
  await logActivity(db, { userId: u.id, action: del ? "delete" : "restore", entityType: "stock", entityId: id, summary: `${del ? "Удалён" : "Восстановлен"} акт списания № ${a.number}` });
  revalidatePath("/stock", "layout");
  return { ok: del ? "Удалён" : "Восстановлен" };
}
export async function deleteWriteoffAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(() => setWriteoffDeleted(fd, true));
}
export async function restoreWriteoffAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(() => setWriteoffDeleted(fd, false));
}
