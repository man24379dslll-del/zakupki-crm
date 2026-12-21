import { notFound } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { assertOrderAccess, itemProgress } from "@/lib/services/orders";
import { fmtDate, fmtQty, orderNo, today } from "@/lib/format";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { updateDeliveryAction } from "../../../delivery-actions";

export const metadata = { title: "Исправить поставку" };

/** Правка принятой поставки — только с правом «Исправлять принятые поставки» (по умолчанию у руководителя) */
export default async function EditDeliveryPage({ params }: { params: Promise<{ id: string; deliveryId: string }> }) {
  const { id, deliveryId } = await params;
  const u = await requireUser();
  if (![id, deliveryId].every((x) => /^[0-9a-f-]{36}$/.test(x))) notFound();
  if (!can(u, PERMS.deliveriesEdit)) return <Alert tone="red">Исправлять принятые поставки может только руководитель.</Alert>;
  let o;
  try {
    o = await assertOrderAccess(u, id, true);
  } catch (e) {
    if (e instanceof AccessError) return <Alert tone="red">{e.message}</Alert>;
    throw e;
  }
  const [d] = await db.select().from(schema.deliveries).where(and(eq(schema.deliveries.id, deliveryId), eq(schema.deliveries.orderId, id), isNull(schema.deliveries.deletedAt)));
  if (!d) notFound();
  const [lines, progress, items] = await Promise.all([
    db.select().from(schema.deliveryItems).where(eq(schema.deliveryItems.deliveryId, d.id)),
    itemProgress(db, [id]),
    db.select({ id: schema.purchaseOrderItems.id, name: schema.products.name, unit: schema.products.unit }).from(schema.purchaseOrderItems).innerJoin(schema.products, eq(schema.products.id, schema.purchaseOrderItems.productId)).where(eq(schema.purchaseOrderItems.orderId, id)).orderBy(schema.purchaseOrderItems.sortOrder, schema.products.name),
  ]);
  // сначала то, что в поставке, затем остальные товары заказа — если какой-то забыли внести
  const all = items.flatMap((i) => {
    const own = lines.filter((l) => l.orderItemId === i.id);
    const p = progress.find((x) => x.id === i.id)!;
    return own.length ? own.map((l) => ({ ...i, line: l as typeof l | null, p })) : [{ ...i, line: null, p }];
  });
  const rows = [...all.filter((r) => r.line), ...all.filter((r) => !r.line)];
  return (
    <>
      <PageHeader help="delivery" back={{ href: `/orders/${id}`, label: `Заказ ${orderNo(o.number)}` }} title={`Исправить поставку от ${fmtDate(d.date)}`} subtitle="Остатки, долги, средние цены и акты сверки пересчитаются сами" />
      <ActionForm action={updateDeliveryAction} className="space-y-4">
        <input type="hidden" name="id" value={d.id} />
        <Card title="Поставка">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Дата фактической поставки" required>
              <Input type="date" name="date" defaultValue={d.date} max={today()} />
            </Field>
            <Field label="№ накладной">
              <Input name="waybillNumber" defaultValue={d.waybillNumber ?? ""} />
            </Field>
            <Field label="Комментарий" className="sm:col-span-2">
              <Input name="comment" defaultValue={d.comment ?? ""} />
            </Field>
          </div>
        </Card>
        <Card title="Товары" pad={false}>
          <Table>
            <thead>
              <tr>
                <Th>Товар</Th>
                <Th right>Заказано</Th>
                <Th right>Принято всего</Th>
                <Th right>В этой поставке</Th>
                <Th right>Цена, ₽</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const price = r.line ? r.line.price : r.p.price;
                return (
                  <tr key={r.line?.id ?? r.id}>
                    <Td className="min-w-32">{r.line ? r.name : <span className="text-slate-400">{r.name}</span>}</Td>
                    <Td right>{fmtQty(r.p.qty)} {r.unit || "шт"}.</Td>
                    <Td right>{fmtQty(r.p.delivered)}</Td>
                    <Td right>
                      <input type="hidden" name="ed_line" value={r.line?.id ?? ""} />
                      <input type="hidden" name="ed_item" value={r.id} />
                      <input name="ed_qty" inputMode="decimal" aria-label={`Количество: ${r.name}`} defaultValue={r.line ? String(Number(r.line.qty)) : ""} placeholder="не было" className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-right text-sm" />
                    </Td>
                    <Td right>
                      <input name="ed_price" inputMode="decimal" aria-label={`Цена: ${r.name}`} defaultValue={price === null ? "" : String(Number(price))} placeholder="не указана" className="w-28 rounded-lg border border-slate-300 px-3 py-1.5 text-right text-sm" />
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <p className="px-4 py-3 text-xs text-slate-500">Чтобы убрать товар из поставки, очистите количество. Серым — товары заказа, которых в этой поставке не было: если их забыли внести, впишите количество.</p>
        </Card>
        <SubmitButton>Сохранить</SubmitButton>
      </ActionForm>
    </>
  );
}
