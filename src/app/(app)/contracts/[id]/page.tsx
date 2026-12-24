import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, asc, inArray, eq, isNull, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireUser } from "@/lib/auth";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { assertContractAccess, loadContracts, type ContractView } from "@/lib/services/contracts";
import { listOrders, orderScope } from "@/lib/services/orders";
import { opt, selectOptions } from "@/lib/services/refs";
import { CONTRACT_TONE, docTitle, isPaid, monthEnd, monthLabel, monthRows, payFor, payLeft, planState, termLabel, termState } from "@/lib/contracts";
import { addDays, fmtDate, fmtMoney, fmtPrice, fmtQty, ORDER_STATUS_LABEL, ORDER_STATUS_TONE, orderNo, today } from "@/lib/format";
import { Alert, Badge, Card, cn, Empty, LinkButton, PageHeader, Progress, Stat, Table, Td, Th } from "@/components/ui";
import { ActionForm, ConfirmButton, ExpandableRow, SubmitButton } from "@/components/client";
import { HistoryBlock } from "@/components/blocks";
import { deleteDocumentAction, uploadDocumentAction } from "@/app/actions/documents";
import { registerPaymentAction } from "../../orders/actions";
import { PaymentFormFields } from "../../payments/fields";
import { linkToContractAction, unlinkPaymentAction } from "../actions";
import { approvalHistory, type ApprovalRound } from "@/lib/services/contract-approval";
import { DOC_STATE } from "@/lib/contract-approval";
import { ApprovalCard } from "./approval";

export const metadata = { title: "Договор" };

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const u = await requireUser();
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let access;
  try {
    access = await assertContractAccess(u, id);
  } catch (e) {
    return <Alert tone="red">{(e as Error).message}</Alert>;
  }
  if (access.parentId) redirect(`/contracts/${access.parentId}`);
  const [c] = await loadContracts(sql`r.id = ${id}::uuid`);
  if (!c) notFound();
  const d = today();
  const canEdit = can(u, PERMS.suppliersEdit);
  const canOrder = can(u, PERMS.ordersEdit);
  const s = planState(c.plan, d);
  const qty = c.plan.lines.reduce((x, l) => x + l.qty, 0);
  const ordered = c.plan.lines.reduce((x, l) => x + l.ordered, 0);
  const delivered = c.plan.lines.reduce((x, l) => x + l.delivered, 0);
  const paid = c.plan.payments.reduce((x, p) => x + p.paid, 0) + c.plan.paidExtra;
  const st = termState(c.until, d);
  const rounds = await approvalHistory(c.docs.map((x) => x.id));
  const waiting = c.docs.filter((x) => x.isDraft);
  return (
    <>
      <PageHeader
        help="contracts"
        back={{ href: "/contracts", label: "Договоры" }}
        title={<span className="flex flex-wrap items-center gap-2">{c.title} {c.draft ? <Badge tone="amber">не подписан</Badge> : <Badge tone={CONTRACT_TONE[st]}>{termLabel(c.until, d)}</Badge>}</span>}
        subtitle={<><Link href={`/suppliers/${c.supplierId}`} className="text-brand-700 hover:underline">{c.supplier}</Link>{c.legal && ` · ${c.legal}`}</>}
        actions={
          canEdit && (
            <>
              {c.docs[0].state !== "pending" && <LinkButton href={`/contracts/${id}/edit`}>Изменить</LinkButton>}
              <LinkButton href={`/contracts/new?parent=${id}`} variant="primary">+ Доп. соглашение</LinkButton>
            </>
          )
        }
      />
      {waiting.length > 0 && <div id="approval" className="mb-4 scroll-mt-4 space-y-4">{waiting.map((x) => <ApprovalCard key={x.id} c={c} doc={x} u={u} rounds={rounds.filter((r) => r.contractId === x.id)} />)}</div>}
      {qty > 0 && (
        <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Заказано по графику" value={`${fmtQty(ordered)} из ${fmtQty(qty)}`} sub={`привезли ${fmtQty(delivered)}`} />
          <Stat label="Оплачено" value={fmtMoney(paid)} sub={c.plan.noPrice ? "часть условий без цены" : `из ${fmtMoney(c.plan.payments.reduce((x, p) => x + p.amount, 0))}`} />
          <Stat label="Ближайший платёж" value={s.next ? fmtMoney(s.nextSum) : "—"} sub={s.next ? `до ${fmtDate(s.next.due)}` : "платежей впереди нет"} />
          <Stat label="Просрочено платежей" value={fmtMoney(s.lateSum)} tone={s.lateSum && !c.draft ? "red" : undefined} sub={c.draft ? "договор не подписан" : s.late.length ? `с ${fmtDate(s.late[0].due)}` : "всё оплачено вовремя"} />
        </div>
      )}
      {s.missed.length > 0 && !c.draft && (
        <div className="mb-4">
          <Alert>
            Не выбран обязательный объём: {s.missed.map((m) => `${monthLabel(m.month)} — ${fmtQty(m.ordered)} из ${fmtQty(m.qty)}${new Set(c.plan.lines.map((l) => l.productId)).size > 1 ? ` (${m.product})` : ""}`).join("; ")}.
          </Alert>
        </div>
      )}
      <LinkBlock c={c} u={u} canOrder={canOrder} />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <ScheduleCard c={c} canOrder={canOrder} today={d} />
          <PaymentsCard c={c} today={d} />
          <OrdersCard c={c} u={u} canOrder={canOrder} />
        </div>
        <div className="space-y-4">
          <DatesCard c={c} today={d} />
          <DocsCard c={c} canEdit={canEdit} rounds={rounds} />
        </div>
      </div>
      <div className="mt-4"><HistoryBlock entityType="contract" entityId={c.docs.map((x) => x.id)} /></div>
    </>
  );
}

/** График: месяцы, внутри — недели; заказанное закрывает график с самых ранних недель */
function ScheduleCard({ c, canOrder, today: d }: { c: ContractView; canOrder: boolean; today: string }) {
  const rows = monthRows(c.plan.lines);
  const many = new Set(rows.map((r) => r.productId)).size > 1;
  // раскрыт текущий месяц, а если он закончился или уже заказан — следующий с остатком
  const open = rows.find((r) => monthEnd(r.month) >= d && r.ordered < r.qty) ?? rows.find((r) => monthEnd(r.month) >= d);
  const orderHref = (month: string, start?: string) => `/orders/new?contract=${c.id}&month=${month}${start ? `&week=${start}` : ""}`;
  return (
    <Card title="График поставок" pad={false}>
      {rows.length === 0 ? <Empty>График не внесён. Нажмите «Изменить» и заполните товар, цену и количество по неделям.</Empty> : (
        <Table>
          <thead><tr><Th>Месяц</Th><Th right>По договору</Th><Th right>Цена</Th><Th right>Заказано</Th><Th right>Привезли</Th><Th right /></tr></thead>
          <tbody>
            {rows.map((r) => {
              const past = monthEnd(r.month) < d;
              const done = r.ordered >= r.qty;
              const prices = [...new Set(r.lines.map((l) => l.price))];
              return (
                <ExpandableRow
                  key={`${r.month}${r.productId}`}
                  cols={6}
                  defaultOpen={r === open}
                  cells={[
                    <span key="m"><span className="font-medium text-slate-900">{monthLabel(r.month)}</span>{many && <span className="block pl-4 text-xs text-slate-500">{r.product}</span>}</span>,
                    `${fmtQty(r.qty)} ${r.unit}`,
                    prices.map((p) => (p === null ? "нет цены" : fmtPrice(p))).join(" / "),
                    <span key="o" className={cn(done ? "text-emerald-700" : past && "font-medium text-amber-700")}>{fmtQty(r.ordered)}</span>,
                    fmtQty(r.delivered),
                    canOrder && !done ? <Link key="b" href={orderHref(r.month)} className="text-xs font-medium text-brand-700 hover:underline">Создать заказ</Link> : done ? <Badge key="b" tone="green">заказано</Badge> : null,
                  ]}
                  detail={
                    <table className="w-full text-sm">
                      <tbody>
                        {r.lines.map((l) => (
                          <tr key={`${l.docId}${l.start}${l.week}`} className="text-slate-600">
                            <td className="py-1 pl-6">{l.week}-я неделя, {fmtDate(l.start)} – {fmtDate(addDays(l.start, 6))}</td>
                            <td className="py-1 text-right tabular-nums">{fmtQty(l.qty)} {l.unit}</td>
                            <td className="py-1 text-right text-xs">{l.delivered >= l.qty ? <span className="text-emerald-700">привезли</span> : l.ordered >= l.qty ? "заказано" : l.ordered > 0 ? `заказано ${fmtQty(l.ordered)}` : <span className="text-slate-400">не заказано</span>}</td>
                            <td className="w-28 py-1 text-right">{canOrder && l.ordered < l.qty && <Link href={orderHref(l.month, l.start)} className="text-xs text-brand-700 hover:underline">Заказ на неделю</Link>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  }
                />
              );
            })}
          </tbody>
        </Table>
      )}
      {c.plan.extra.length > 0 && <p className="px-4 py-3 text-xs text-slate-500">Сверх графика заказано: {c.plan.extra.map((e) => `${e.product} — ${fmtQty(e.ordered)} ${e.unit}`).join("; ")}.</p>}
    </Card>
  );
}

function PaymentsCard({ c, today: d }: { c: ContractView; today: string }) {
  const ps = c.plan.payments;
  if (!ps.length) return null;
  const closed = ps.filter(isPaid);
  const open = ps.filter((p) => !isPaid(p));
  const near = open.slice(0, 6);
  const row = (p: (typeof ps)[number], i: number) => {
    const late = !isPaid(p) && p.due < d;
    return (
      <tr key={i}>
        <Td className="whitespace-nowrap">{fmtDate(p.due)} {late && <Badge tone="red">просрочен</Badge>}</Td>
        <Td><span className="first-letter:uppercase">{payFor(p)}</span>{new Set(c.plan.lines.map((l) => l.productId)).size > 1 && <div className="text-xs text-slate-500">{p.product}</div>}</Td>
        <Td right>{fmtMoney(p.amount)}</Td>
        <Td right className={isPaid(p) ? "text-emerald-700" : undefined}>{isPaid(p) ? "оплачен" : p.paid > 0 ? `осталось ${fmtMoney(payLeft(p))}` : "—"}</Td>
      </tr>
    );
  };
  const table = (list: typeof ps) => (
    <Table><thead><tr><Th>Оплатить до</Th><Th>За что</Th><Th right>Сумма</Th><Th right>Оплата</Th></tr></thead><tbody>{list.map(row)}</tbody></Table>
  );
  const more = (title: string, list: typeof ps) =>
    list.length > 0 && (
      <details className="border-t border-slate-100">
        <summary className="cursor-pointer px-4 py-2 text-sm text-brand-700">{title} ({list.length})</summary>
        {table(list)}
      </details>
    );
  return (
    <Card title="Платежи по договору" pad={false}>
      {near.length ? table(near) : <Empty>Все платежи по графику закрыты</Empty>}
      {more("Следующие платежи", open.slice(6))}
      {more("Оплаченные", closed)}
      <p className="px-4 py-3 text-xs text-slate-500">Оплаты заказов этого договора и авансы по нему закрывают платежи по порядку, начиная с самого раннего.{ps.some((p) => !isPaid(p) && p.due < d) && " Показана просрочка, а деньги уже заплачены? Привяжите к договору прежние заказы и авансы или внесите аванс ниже."}</p>
    </Card>
  );
}

function DatesCard({ c, today: d }: { c: ContractView; today: string }) {
  if (!c.dates.length) return null;
  return (
    <Card title="Важные даты">
      <ul className="space-y-2 text-sm">
        {c.dates.map((x, i) => (
          <li key={i} className={cn("flex gap-3", x.date < d && "text-slate-400")}>
            <span className="shrink-0 tabular-nums">{fmtDate(x.date)}</span>
            <span>{x.text}{x.date >= d && x.date <= addDays(d, 7) && <> <Badge tone="amber">скоро</Badge></>}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Договор и допсоглашения с файлами и условиями каждого документа */
async function DocsCard({ c, canEdit: may, rounds }: { c: ContractView; canEdit: boolean; rounds: ApprovalRound[] }) {
  const files = await db
    .select()
    .from(schema.documents)
    .where(and(eq(schema.documents.entityType, "contract"), inArray(schema.documents.entityId, c.docs.map((x) => x.id)), isNull(schema.documents.deletedAt)))
    .orderBy(asc(schema.documents.createdAt));
  return (
    <Card title={`Документы (${c.docs.length})`}>
      <ul className="space-y-3">
        {c.docs.map((x) => {
          // у согласующего документ не меняется
          const canEdit = may && x.state !== "pending";
          const agreed = rounds.find((r) => r.contractId === x.id && r.status === "APPROVED");
          return (
          <li key={x.id} className="rounded-lg border border-slate-200 p-3 text-sm">
            <div className="flex items-start justify-between gap-2">
              <span className="font-medium text-slate-800">{docTitle(x)}{x.isDraft && <> <Badge tone={DOC_STATE[x.state].tone}>{DOC_STATE[x.state].label}</Badge></>}</span>
              {canEdit && <Link href={`/contracts/${x.id}/edit`} className="shrink-0 text-xs text-brand-700 hover:underline">Изменить</Link>}
            </div>
            <ul className="mt-1 space-y-0.5 text-xs text-slate-600">
              <li>{x.parentId && x.keepsTerm ? "Срок не меняет" : x.validUntil ? `Действует до ${fmtDate(x.validUntil)}` : "Бессрочный"}</li>
              {x.stages.map((s, i) => (
                <li key={i}>
                  {s.product}: {fmtQty(s.weeks.reduce((a, w) => a + w.qty, 0))} {s.unit}
                  {s.price === null ? ", без цены" : ` по ${fmtPrice(s.price)}`}
                  {s.advancePercent > 0 && `, аванс ${fmtQty(s.advancePercent)}%${s.advanceDue ? ` до ${fmtDate(s.advanceDue)}` : ""}`}
                </li>
              ))}
              {x.signedOn && <li>Подписан {fmtDate(x.signedOn)}</li>}
              {!x.isDraft && agreed && <li>Согласовал(а) {agreed.steps.map((q) => q.by).join(", ")} {fmtDate(agreed.finishedAt)}</li>}
              {!x.isDraft && agreed && agreed.termsHash !== x.termsHash && <li className="text-amber-700">Условия в программе изменены после согласования — что именно, видно в истории внизу.</li>}
              {x.isDraft && x.parentId && <li className="text-amber-700">Пока не подписано, действуют прежние условия.</li>}
              {x.note && <li className="whitespace-pre-wrap">{x.note}</li>}
            </ul>
            <ul className="mt-2 space-y-1">
              {files.filter((f) => f.entityId === x.id).map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-2">
                  <a href={`/api/documents/${f.id}`} target="_blank" className="truncate text-brand-700 hover:underline">📄 {f.fileName}</a>
                  {canEdit && <ConfirmButton action={deleteDocumentAction} question="Удалить файл?" hidden={{ id: f.id }}>✕</ConfirmButton>}
                </li>
              ))}
            </ul>
            {canEdit && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs font-medium text-brand-700">Добавить файл</summary>
                <ActionForm action={uploadDocumentAction} resetOnOk className="mt-2 flex flex-wrap items-center gap-2">
                  <input type="hidden" name="entityType" value="contract" />
                  <input type="hidden" name="entityId" value={x.id} />
                  <input type="file" name="file" multiple className="w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5" />
                  <SubmitButton size="sm" variant="secondary">Загрузить</SubmitButton>
                </ActionForm>
              </details>
            )}
          </li>
          );
        })}
      </ul>
    </Card>
  );
}

async function OrdersCard({ c, u, canOrder }: { c: ContractView; u: SessionUser; canOrder: boolean }) {
  const [orders, all, advances, refs] = await Promise.all([
    listOrders(u, { where: [sql`o.contract_id = ${c.id}`], limit: 200 }),
    db.execute(sql`SELECT COUNT(*)::int AS n FROM purchase_orders o WHERE o.contract_id = ${c.id} AND o.deleted_at IS NULL`),
    db.execute(sql`SELECT p.id, p.date::text AS date, p.amount, p.comment FROM payments p WHERE p.contract_id = ${c.id} AND p.order_id IS NULL AND p.deleted_at IS NULL ORDER BY p.date NULLS FIRST`),
    canOrder ? selectOptions() : null,
  ]);
  const hidden = (all.rows[0] as { n: number }).n - orders.length;
  const adv = advances.rows as { id: string; date: string | null; amount: string; comment: string | null }[];
  return (
    <Card title={`Заказы и авансы по договору (${orders.length + adv.length})`} pad={false}>
      {orders.length + adv.length === 0 ? <Empty>Пока ничего не привязано. Создайте заказ из графика — он привяжется сам.</Empty> : (
        <Table>
          <thead><tr><Th>Документ</Th><Th right>Сумма</Th><Th right>Оплачено</Th><Th>Поставлено</Th></tr></thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <Td><Link href={`/orders/${o.id}`} className="font-medium text-brand-700 hover:underline">{orderNo(o.number)}</Link> <span className="text-xs text-slate-500">от {fmtDate(o.order_date)}</span> <Badge tone={ORDER_STATUS_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge></Td>
                <Td right>{fmtMoney(o.amount)}</Td>
                <Td right>{fmtMoney(o.paid)}</Td>
                <Td><Progress value={Number(o.qty) ? (Number(o.delivered) / Number(o.qty)) * 100 : 0} tone="green" /></Td>
              </tr>
            ))}
            {adv.map((p) => (
              <tr key={p.id}>
                <Td>Аванс {p.date ? `от ${fmtDate(p.date)}` : "без даты"}{p.comment && <div className="text-xs text-slate-500">{p.comment}</div>}</Td>
                <Td right>—</Td>
                <Td right>{fmtMoney(p.amount)}</Td>
                <Td>{canOrder && <ConfirmButton action={unlinkPaymentAction} question="Убрать аванс из этого договора? Сам платёж останется." variant="ghost" hidden={{ id: p.id }}>Отвязать</ConfirmButton>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {hidden > 0 && <p className="px-4 py-2 text-xs text-slate-500">Ещё заказов других закупщиков: {hidden}. В графике они учтены.</p>}
      {refs && (
        <details className="border-t border-slate-100 px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium text-brand-700">+ Внести аванс по договору</summary>
          <p className="my-2 text-xs text-slate-500">Если платёж относится к счёту, вносите его на странице заказа.</p>
          <ActionForm action={registerPaymentAction} resetOnOk>
            <input type="hidden" name="supplierId" value={c.supplierId} />
            <input type="hidden" name="contractId" value={c.id} />
            <PaymentFormFields legal={opt(refs.legal)} defaultType="ADVANCE" defaultLegal={c.legalId} />
          </ActionForm>
        </details>
      )}
    </Card>
  );
}

/** Заказы и авансы этого поставщика, которые похожи на договорные, но ещё не привязаны: без них план не сравнить с фактом */
async function LinkBlock({ c, u, canOrder }: { c: ContractView; u: SessionUser; canOrder: boolean }) {
  if (!canOrder || !c.plan.lines.length) return null;
  const goods = sql.join([...new Set(c.plan.lines.map((l) => l.productId))].map((x) => sql`${x}::uuid`), sql`, `);
  const legal = (col: string) => (c.legalId ? sql`(${sql.raw(col)} IS NULL OR ${sql.raw(col)} = ${c.legalId})` : sql`TRUE`);
  const [o, p] = await Promise.all([
    db.execute(sql`SELECT o.id, o.number, o.order_date::text AS date, string_agg(pr.name || ' — ' || trim_scale(i.qty) || ' ' || pr.unit, ', ') AS items
      FROM purchase_orders o JOIN purchase_order_items i ON i.order_id = o.id JOIN products pr ON pr.id = i.product_id
      WHERE o.supplier_id = ${c.supplierId} AND o.contract_id IS NULL AND o.deleted_at IS NULL AND o.status <> 'CANCELLED' AND ${legal("o.legal_entity_id")} AND i.product_id IN (${goods}) AND ${orderScope(u)}
      GROUP BY o.id ORDER BY o.order_date DESC LIMIT 100`),
    db.execute(sql`SELECT p.id, p.date::text AS date, p.amount FROM payments p
      WHERE p.supplier_id = ${c.supplierId} AND p.order_id IS NULL AND p.contract_id IS NULL AND p.deleted_at IS NULL AND ${legal("p.legal_entity_id")} ORDER BY p.date DESC NULLS LAST LIMIT 100`),
  ]);
  const orders = o.rows as { id: string; number: number; date: string; items: string }[];
  const pays = p.rows as { id: string; date: string | null; amount: string }[];
  if (!orders.length && !pays.length) return null;
  const from = c.docs[0].date ?? "";
  // отмечено то, что оформлено не раньше договора
  const box = (name: string, id: string, date: string | null, text: string) => (
    <label key={id} className="flex items-start gap-2 text-sm">
      <input type="checkbox" name={name} value={id} defaultChecked={!!from && !!date && date >= from} className="mt-0.5" />
      <span>{text}</span>
    </label>
  );
  return (
    <details className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900">
      <summary className="cursor-pointer">
        У поставщика есть непривязанное: {[orders.length && `заказов с этим товаром — ${orders.length}`, pays.length && `авансов — ${pays.length}`].filter(Boolean).join(", ")}. <b>Отметить, что относится к договору</b>
      </summary>
      <ActionForm action={linkToContractAction} className="mt-3">
        <input type="hidden" name="contractId" value={c.id} />
        <div className="max-h-72 space-y-1.5 overflow-y-auto rounded-lg bg-white p-3 text-slate-700">
          {orders.map((x) => box("order", x.id, x.date, `Заказ ${orderNo(x.number)} от ${fmtDate(x.date)}: ${x.items}`))}
          {pays.map((x) => box("payment", x.id, x.date, `Аванс ${x.date ? `от ${fmtDate(x.date)}` : "без даты"}: ${fmtMoney(x.amount)}`))}
        </div>
        <div className="mt-2"><SubmitButton size="sm">Привязать отмеченные</SubmitButton></div>
      </ActionForm>
    </details>
  );
}
