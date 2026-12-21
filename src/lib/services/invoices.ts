import "server-only";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { normKey } from "@/lib/normalize";
import { byName, warehouseShort } from "@/lib/stock/refs";
import { boxCount, contactAddress, contactName, type InvoiceTemplate } from "@/lib/stock/invoice";
import type { StockData } from "./stock";

export const loadContacts = () =>
  db
    .select({ id: schema.stockContacts.id, name: schema.stockContacts.name, details: schema.stockContacts.details, warehouseId: schema.stockContacts.warehouseId, isActive: schema.stockContacts.isActive, warehouse: schema.stockWarehouses.shortName })
    .from(schema.stockContacts)
    .leftJoin(schema.stockWarehouses, eq(schema.stockWarehouses.id, schema.stockContacts.warehouseId))
    .orderBy(asc(schema.stockContacts.name));

/** Варианты для списков: паспорт и телефон в подсказку не попадают; скрытые — только если уже выбраны */
export function contactOptions(list: Awaited<ReturnType<typeof loadContacts>>, keep: (string | null | undefined)[] = []) {
  return list.filter((c) => c.isActive || keep.includes(c.id)).map((c) => ({ value: c.id, label: c.name, hint: contactAddress(c.details).slice(0, 60) }));
}

/** Товары для строк накладной: коробка и срок годности подставляются сами */
export const invoiceGoods = () =>
  db.select({ name: schema.stockProducts.name, box: schema.stockProducts.boxQty, shelf: schema.stockProducts.shelfLife }).from(schema.stockProducts).orderBy(asc(schema.stockProducts.name));

export interface DraftItem {
  name: string;
  box: number | null;
  qty: number;
  shelf: string | null;
  note?: string | null;
}

/** Строки накладной по заявке: from = rc — с РЦ, hub — с ХАБа на его склад */
export async function draftFromRequest(d: StockData, from: "rc" | "hub", warehouseId: string) {
  const s = from === "hub" ? d.plan.fromHubs.find((x) => x.warehouseId === warehouseId) : d.plan.shipments.find((x) => x.warehouseId === warehouseId);
  const w = d.warehouses.find((x) => x.id === warehouseId);
  if (!s || !w) return null;
  const senders = "hubId" in s ? [s.hubId] : d.warehouses.filter((x) => x.kind === "RC").map((x) => x.id);
  const contacts = (await loadContacts()).filter((c) => c.isActive && c.warehouseId);
  const goods = new Map((await db.select({ id: schema.stockProducts.id, name: schema.stockProducts.name, box: schema.stockProducts.boxQty, shelf: schema.stockProducts.shelfLife }).from(schema.stockProducts)).map((p) => [p.id, p]));
  const items: DraftItem[] = s.lines
    .filter((l) => l.ship > 0)
    .map((l) => ({ name: goods.get(l.productId)!.name, box: goods.get(l.productId)!.box, shelf: goods.get(l.productId)!.shelf, qty: l.ship }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  return {
    warehouse: w.name,
    senderId: contacts.find((c) => senders.includes(c.warehouseId!))?.id ?? "",
    recipientId: contacts.find((c) => c.warehouseId === warehouseId)?.id ?? "",
    items,
  };
}

/** Накладные, уже сделанные по этому отчёту: склад-получатель → накладные. Чтобы не отправить одно и то же дважды */
export async function invoicesBySnapshot(snapshotId: string) {
  const rows = await db
    .select({ id: schema.stockInvoices.id, number: schema.stockInvoices.number, warehouseId: schema.stockContacts.warehouseId })
    .from(schema.stockInvoices)
    .innerJoin(schema.stockContacts, eq(schema.stockContacts.id, schema.stockInvoices.recipientId))
    .where(and(eq(schema.stockInvoices.snapshotId, snapshotId), isNull(schema.stockInvoices.deletedAt)))
    .orderBy(asc(schema.stockInvoices.number));
  const out = new Map<string, { id: string; number: number }[]>();
  for (const r of rows) if (r.warehouseId) out.set(r.warehouseId, [...(out.get(r.warehouseId) ?? []), r]);
  return out;
}

export async function listInvoices(deleted: boolean) {
  const res = await db.execute(sql`
    SELECT i.id, i.number, i.date::text AS date, i.delivery, i.recipient_id, s.name AS sender, r.name AS recipient, u.name AS author,
      COUNT(it.id)::int AS items, COALESCE(SUM(it.qty), 0)::int AS qty, COALESCE(SUM(ROUND(it.qty::numeric / NULLIF(it.box_qty, 0), 2)), 0)::float AS boxes
    FROM stock_invoices i
    JOIN stock_contacts s ON s.id = i.sender_id JOIN stock_contacts r ON r.id = i.recipient_id
    LEFT JOIN users u ON u.id = i.created_by_id
    LEFT JOIN stock_invoice_items it ON it.invoice_id = i.id
    WHERE i.deleted_at IS ${deleted ? sql`NOT NULL` : sql`NULL`}
    GROUP BY i.id, s.name, r.name, u.name ORDER BY i.number DESC`);
  return res.rows as { id: string; number: number; date: string; delivery: "AVIA" | "TK" | null; recipient_id: string; sender: string; recipient: string; author: string | null; items: number; qty: number; boxes: number }[];
}

export async function getInvoice(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [inv] = await db
    .select({ i: schema.stockInvoices, author: schema.users.name })
    .from(schema.stockInvoices)
    .leftJoin(schema.users, eq(schema.users.id, schema.stockInvoices.createdById))
    .where(eq(schema.stockInvoices.id, id));
  if (!inv) return null;
  const items = await db.select().from(schema.stockInvoiceItems).where(eq(schema.stockInvoiceItems.invoiceId, id)).orderBy(asc(schema.stockInvoiceItems.sortOrder));
  return { ...inv.i, author: inv.author, items };
}
export const totals = (items: { qty: number; boxQty: number | null }[]) => ({ qty: items.reduce((a, x) => a + x.qty, 0), boxes: Math.round(items.reduce((a, x) => a + (boxCount(x.qty, x.boxQty) ?? 0), 0) * 100) / 100 });

/**
 * Заполняет справочники из шаблона накладной. Получатели обновляются по названию; у товаров заполняются только
 * пустые коробки и сроки: где число отличается — не трогаем, а возвращаем список, решает человек.
 */
export async function importTemplate(t: InvoiceTemplate) {
  return db.transaction(async (tx) => {
    const warehouses = await tx.select().from(schema.stockWarehouses);
    const rc = warehouses.filter((w) => w.kind === "RC");
    const match = (name: string) => (/^центральный склад/i.test(name) && rc.length === 1 ? rc[0].id : (warehouses.find((w) => normKey(w.shortName) === normKey(warehouseShort(name)))?.id ?? null));
    const known = new Map((await tx.select().from(schema.stockContacts)).map((c) => [c.key, c]));
    let added = 0;
    let updated = 0;
    for (const c of t.contacts) {
      const ex = known.get(normKey(c.name));
      if (!ex) {
        await tx.insert(schema.stockContacts).values({ name: contactName(c.details), key: normKey(c.name), details: c.details, warehouseId: match(c.name) });
        added++;
      } else if (ex.details !== c.details || !ex.warehouseId) {
        if (ex.details !== c.details) updated++;
        await tx.update(schema.stockContacts).set({ details: c.details, warehouseId: ex.warehouseId ?? match(c.name) }).where(eq(schema.stockContacts.id, ex.id));
      }
    }
    const boxes = t.goods.filter((g) => g.box).map((g) => [g.name, g.box!] as const);
    const shelves = t.goods.filter((g) => g.shelf).map((g) => [g.name, g.shelf!] as const);
    const products = await tx.select().from(schema.stockProducts);
    const differs: string[] = [];
    let filled = 0;
    for (const p of products) {
      const box = byName(boxes, p.name);
      const shelf = byName(shelves, p.name);
      if (box && p.boxQty && box !== p.boxQty) differs.push(`${p.name}: в программе ${p.boxQty}, в шаблоне ${box}`);
      const set = { ...(box && !p.boxQty ? { boxQty: box } : {}), ...(shelf && !p.shelfLife ? { shelfLife: shelf } : {}) };
      if (!Object.keys(set).length) continue;
      if ("boxQty" in set) filled++;
      await tx.update(schema.stockProducts).set(set).where(eq(schema.stockProducts.id, p.id));
    }
    // товары, которых ещё не было в отчётах: нужны, чтобы выбирать их в накладной
    const has = (name: string) => products.some((p) => byName([[p.name, 1]], name));
    const fresh = new Map(t.goods.filter((g) => !has(g.name)).map((g) => [normKey(g.name), g]));
    if (fresh.size)
      await tx
        .insert(schema.stockProducts)
        .values([...fresh].map(([key, g]) => ({ key, name: g.name, boxQty: byName(boxes, g.name), shelfLife: byName(shelves, g.name), isIgnored: /^(здр|газета|каталог|купон)(\s|$)/i.test(g.name) })))
        .onConflictDoNothing();
    return { added, updated, filled, newGoods: fresh.size, differs };
  });
}
