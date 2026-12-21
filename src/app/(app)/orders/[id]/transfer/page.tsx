import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError, requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { assertOrderAccess } from "@/lib/services/orders";
import { legalName, transferContext } from "@/lib/services/transfer";
import { opt, selectOptions } from "@/lib/services/refs";
import { restOf } from "@/lib/transfer";
import { fmtDate, fmtMoney, orderNo, PAYMENT_METHOD_LABEL } from "@/lib/format";
import { Alert, PageHeader } from "@/components/ui";
import { TransferForm } from "./form";

export const metadata = { title: "Перенос заказа" };

/** Перенос заказа на другое наше юрлицо (целиком или часть) */
export default async function TransferPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  try {
    await assertOrderAccess(u, id, true);
  } catch (e) {
    if (e instanceof AccessError) return <Alert tone="red">{e.message}</Alert>;
    throw e;
  }
  const [{ order, items, payments, deliveries }, opts, [pending]] = await Promise.all([
    transferContext(db, id),
    selectOptions(),
    db.select().from(schema.orderTransfers).where(and(eq(schema.orderTransfers.orderId, id), eq(schema.orderTransfers.status, "PENDING"))),
  ]);
  if (pending) redirect(`/orders/${id}`);
  const [from] = order.legalEntityId ? await db.select().from(schema.legalEntities).where(eq(schema.legalEntities.id, order.legalEntityId)) : [];
  return (
    <>
      <PageHeader help="transfer" back={{ href: `/orders/${id}`, label: `Заказ ${orderNo(order.number)}` }} title={`Перенос заказа ${orderNo(order.number)} на другое юрлицо`} subtitle="Перед переносом программа покажет, что именно изменится" />
      {!from ? (
        <Alert tone="amber">У заказа не указано наше юрлицо. Укажите его в карточке заказа через «Редактировать» — перенос не нужен.</Alert>
      ) : order.status === "CANCELLED" ? (
        <Alert tone="amber">Заказ отменён — переносить его нельзя.</Alert>
      ) : (
        <TransferForm
          orderId={id}
          from={legalName(from)}
          legals={opt(opts.legal.filter((l) => l.id !== from.id))}
          items={items.map((i) => ({ id: i.id, name: i.name, unit: i.unit, qty: i.qty, delivered: i.delivered, rest: restOf(i) }))}
          pays={payments.map((p) => ({ id: p.id, label: `${p.date ? `от ${fmtDate(p.date)}` : "без даты"} · ${PAYMENT_METHOD_LABEL[p.method] ?? p.method}${p.doc_number ? ` · ${p.doc_number}` : ""}`, sum: fmtMoney(p.amount) }))}
          deliveries={deliveries.n ? `поставок ${deliveries.n} на ${fmtMoney(deliveries.amount)}` : null}
          direct={can(u, PERMS.ordersTransfer)}
        />
      )}
    </>
  );
}
