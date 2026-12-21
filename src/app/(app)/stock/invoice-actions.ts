"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { logActivity, type Changes } from "@/lib/audit";
import { fdate, fnum, fstr, safe, UserError } from "@/lib/forms";
import { fmtDate } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { DELIVERY_LABEL, parseInvoiceTemplate, TemplateError, type Delivery } from "@/lib/stock/invoice";
import { getInvoice, importTemplate } from "@/lib/services/invoices";
import type { ActionResult } from "@/components/client";

const UUID = /^[0-9a-f-]{36}$/;
const uuid = (v: FormDataEntryValue | null) => (UUID.test(String(v ?? "")) ? String(v) : null);

interface Row {
  name: string;
  boxQty: number | null;
  qty: number;
  shelfLife: string | null;
  note: string | null;
}

function readRows(fd: FormData): Row[] {
  const col = (k: string) => fd.getAll(k);
  const [names, boxes, qtys, shelves, notes] = ["it_name", "it_box", "it_qty", "it_shelf", "it_note"].map(col);
  const out: Row[] = [];
  const seen = new Set<string>();
  names.forEach((_, i) => {
    const name = fstr(names[i])?.replace(/\s+/g, " ") ?? null;
    const qty = fnum(qtys[i]);
    if (!name && qty === null) return;
    if (!name) throw new UserError(`Строка ${i + 1}: укажите товар`);
    if (qty === null || !Number.isInteger(qty) || qty < 1 || qty > 10_000_000) throw new UserError(`${name}: количество — целое число от 1`);
    const box = fnum(boxes[i]);
    if (box !== null && (!Number.isInteger(box) || box < 1 || box > 100000)) throw new UserError(`${name}: в коробке — целое число от 1`);
    if (seen.has(normKey(name))) throw new UserError(`${name}: товар указан дважды — оставьте одну строку`);
    seen.add(normKey(name));
    out.push({ name: name.slice(0, 300), boxQty: box, qty, shelfLife: fstr(shelves[i])?.slice(0, 40) ?? null, note: fstr(notes[i])?.slice(0, 200) ?? null });
  });
  if (!out.length) throw new UserError("Добавьте хотя бы один товар");
  return out;
}

const itemsText = (rows: { name: string; qty: number }[]) => rows.map((r) => `${r.name} — ${r.qty} шт.`).join("; ");

export async function saveInvoiceAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    const before = id ? await getInvoice(id) : null;
    if (id && (!before || before.deletedAt)) throw new UserError("Накладная не найдена или удалена");
    const date = fdate(fd.get("date"));
    if (!date) throw new UserError("Укажите дату");
    const contacts = await db.select().from(schema.stockContacts);
    const pick = (k: string, what: string) => {
      const c = contacts.find((x) => x.id === fd.get(k));
      if (!c) throw new UserError(`Выберите: ${what}`);
      return c;
    };
    const sender = pick("senderId", "отправитель");
    const recipient = pick("recipientId", "получатель");
    if (sender.id === recipient.id) throw new UserError("Отправитель и получатель совпадают");
    const dv = String(fd.get("delivery") ?? "");
    const delivery = dv in DELIVERY_LABEL ? (dv as Delivery) : null;
    const note = fstr(fd.get("note"))?.slice(0, 2000) ?? null;
    const rows = readRows(fd);
    const snapshotId = before ? before.snapshotId : uuid(fd.get("snapshotId"));
    if (!before && snapshotId) {
      const [s] = await db.select({ id: schema.stockSnapshots.id }).from(schema.stockSnapshots).where(eq(schema.stockSnapshots.id, snapshotId));
      if (!s) throw new UserError("Отчёт, по которому сделана заявка, не найден. Откройте заявку заново");
      const [dup] = await db
        .select({ number: schema.stockInvoices.number })
        .from(schema.stockInvoices)
        .where(and(eq(schema.stockInvoices.snapshotId, snapshotId), eq(schema.stockInvoices.recipientId, recipient.id), isNull(schema.stockInvoices.deletedAt)));
      if (dup && fd.get("confirm") !== "1") return { needConfirm: `По этому же отчёту для «${recipient.name}» уже есть накладная № ${dup.number}. Товар может уехать дважды. Всё равно создать ещё одну?` };
    }
    const byKey = new Map((await db.select({ id: schema.stockProducts.id, key: schema.stockProducts.key }).from(schema.stockProducts)).map((p) => [p.key, p.id]));
    const values = { date, senderId: sender.id, recipientId: recipient.id, senderText: sender.details, recipientText: recipient.details, delivery, note };
    const savedId = await db.transaction(async (tx) => {
      let inv: { id: string; number: number };
      if (before) {
        await tx.update(schema.stockInvoices).set(values).where(eq(schema.stockInvoices.id, before.id));
        await tx.delete(schema.stockInvoiceItems).where(eq(schema.stockInvoiceItems.invoiceId, before.id));
        inv = before;
      } else [inv] = await tx.insert(schema.stockInvoices).values({ ...values, snapshotId, createdById: u.id }).returning();
      await tx.insert(schema.stockInvoiceItems).values(rows.map((r, i) => ({ ...r, invoiceId: inv.id, productId: byKey.get(normKey(r.name)) ?? null, sortOrder: i })));
      // в журнал — только названия: паспортов и телефонов там быть не должно
      const changes: Changes = {};
      if (before) {
        const nameOf = (x: string) => contacts.find((c) => c.id === x)?.name ?? "—";
        const cmp = (label: string, a: unknown, b: unknown) => {
          if ((a ?? "") !== (b ?? "")) changes[label] = [a ?? null, b ?? null];
        };
        cmp("Дата", fmtDate(before.date), fmtDate(date));
        cmp("Отправитель", nameOf(before.senderId), sender.name);
        cmp("Получатель", nameOf(before.recipientId), recipient.name);
        cmp("Вид отправки", before.delivery && DELIVERY_LABEL[before.delivery], delivery && DELIVERY_LABEL[delivery]);
        cmp("Примечание", before.note, note);
        cmp("Товары", itemsText(before.items), itemsText(rows));
      }
      await logActivity(tx, { userId: u.id, action: before ? "update" : "create", entityType: "stock", entityId: inv.id, summary: `${before ? "Изменена" : "Создана"} накладная № ${inv.number}: ${sender.name} → ${recipient.name}, товаров ${rows.length}`, changes });
      return inv.id;
    });
    revalidatePath("/stock", "layout");
    redirect(`/stock/invoices/${savedId}`);
  });
}

async function setDeleted(fd: FormData, del: boolean): Promise<ActionResult> {
  const u = await requirePerm(PERMS.stockEdit);
  const id = uuid(fd.get("id"));
  if (!id) throw new UserError("Накладная не найдена");
  const [i] = await db
    .update(schema.stockInvoices)
    .set({ deletedAt: del ? new Date() : null })
    .where(and(eq(schema.stockInvoices.id, id), del ? isNull(schema.stockInvoices.deletedAt) : isNotNull(schema.stockInvoices.deletedAt)))
    .returning({ number: schema.stockInvoices.number });
  if (!i) throw new UserError(del ? "Накладная уже удалена" : "Накладная уже восстановлена");
  await logActivity(db, { userId: u.id, action: del ? "delete" : "restore", entityType: "stock", entityId: id, summary: `${del ? "Удалена" : "Восстановлена"} накладная № ${i.number}` });
  revalidatePath("/stock", "layout");
  return { ok: del ? "Удалена" : "Восстановлена" };
}
export async function deleteInvoiceAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(() => setDeleted(fd, true));
}
export async function restoreInvoiceAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(() => setDeleted(fd, false));
}

export async function saveContactAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const id = uuid(fd.get("id"));
    const name = fstr(fd.get("name"))?.replace(/\s+/g, " ").slice(0, 120);
    const details = fstr(fd.get("details"))?.replace(/\s+/g, " ").slice(0, 1000);
    if (!name) throw new UserError("Укажите название");
    if (!details) throw new UserError("Заполните строку для накладной: адрес, ФИО, телефон");
    const warehouseId = uuid(fd.get("warehouseId"));
    const [dup] = await db.select().from(schema.stockContacts).where(and(eq(schema.stockContacts.key, normKey(name)), id ? ne(schema.stockContacts.id, id) : undefined));
    if (dup) throw new UserError(`«${dup.name}» уже есть${dup.isActive ? "" : " среди скрытых"}`);
    const values = { name, key: normKey(name), details, warehouseId, isActive: id ? fd.get("active") === "1" : true };
    const [c] = id ? await db.update(schema.stockContacts).set(values).where(eq(schema.stockContacts.id, id)).returning() : await db.insert(schema.stockContacts).values(values).returning();
    if (!c) throw new UserError("Запись не найдена");
    await logActivity(db, { userId: u.id, action: id ? "update" : "create", entityType: "stock", entityId: c.id, summary: `${id ? "Изменены" : "Добавлены"} данные отправителя/получателя «${name}»` });
    revalidatePath("/stock", "layout");
    return { ok: "Сохранено" };
  });
}

export async function importTemplateAction(_: ActionResult, fd: FormData): Promise<ActionResult> {
  return safe(async () => {
    const u = await requirePerm(PERMS.stockEdit);
    const f = fd.get("file");
    if (!(f instanceof File) || !f.size) throw new UserError("Выберите файл шаблона");
    if (f.size > 20 * 1024 * 1024) throw new UserError("Файл больше 20 МБ");
    const t = await parseInvoiceTemplate(Buffer.from(await f.arrayBuffer())).catch((e) => {
      throw e instanceof TemplateError ? new UserError(e.message) : e;
    });
    const r = await importTemplate(t);
    await logActivity(db, { userId: u.id, action: "import", entityType: "stock", entityId: "template", summary: `Загружен шаблон накладной: получателей добавлено ${r.added}, обновлено ${r.updated}; коробок заполнено ${r.filled}` });
    revalidatePath("/stock", "layout");
    return {
      ok: `Отправителей и получателей: добавлено ${r.added}, обновлено ${r.updated}. Коробок заполнено: ${r.filled}, новых товаров: ${r.newGoods}.${r.differs.length ? ` Количество в коробке отличается, оставлено как в программе: ${r.differs.join("; ")}. Поправить можно в «Товары и коробки».` : ""}`,
    };
  });
}
