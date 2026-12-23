import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { ITEM_STATS, orderScope, ORDER_STATS } from "@/lib/services/orders";
import { opt, selectOptions } from "@/lib/services/refs";
import { addDays, fmtDate, fmtMoney, fmtQty, orderNo, today } from "@/lib/format";
import { Badge, Card, Empty, PageHeader, Progress, Table, Tabs, Td, Th } from "@/components/ui";
import { ExportLink, FDate, FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, type SP } from "@/components/list";

export const metadata = { title: "Поставки" };

export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const tab = qp(sp, "tab") || "expected";
  const opts = await selectOptions();
  const all = can(u, PERMS.ordersViewAll);
  return (
    <>
      <PageHeader help={"deliveries"} title="Поставки" subtitle="Ожидаемые поставки и журнал фактических поступлений" actions={tab === "log" ? <ExportLink entity="deliveries" sp={sp} /> : undefined} />
      <Tabs
        base="/deliveries"
        current={tab}
        tabs={[
          { key: "expected", label: "Ожидаемые" },
          { key: "log", label: "Журнал поставок" },
        ]}
      />
      {tab === "expected" ? <Expected sp={sp} uId={u.id} all={all} opts={opts} u={u} /> : <Log sp={sp} all={all} opts={opts} u={u} />}
    </>
  );
}

type U = Awaited<ReturnType<typeof requireUser>>;
type Opts = Awaited<ReturnType<typeof selectOptions>>;

/** Заказы, по которым ещё ждём товар: одинаково для «Ожидаемых» и для «осталось» в журнале */
const IN_WORK = sql`o.status IN ('SENT','CONFIRMED','AWAITING','PARTIAL')`;

/** Сколько каждого товара ещё не пришло — суммарно по всем заказам в работе, фильтры журнала не влияют */
async function remainingByProduct(u: U, ids: string[]) {
  if (!ids.length) return new Map<string, { left: number; orders: number }>();
  const res = await db.execute(sql`
    WITH ${ITEM_STATS}
    SELECT ist.product_id, SUM(ist.qty - ist.delivered) AS left_qty, COUNT(DISTINCT o.id)::int AS orders
    FROM item_stats ist JOIN purchase_orders o ON o.id = ist.order_id
    WHERE o.deleted_at IS NULL AND ${orderScope(u)} AND ${IN_WORK} AND NOT ist.is_closed AND ist.qty > ist.delivered
      AND ist.product_id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
    GROUP BY ist.product_id`);
  return new Map((res.rows as { product_id: string; left_qty: string; orders: number }[]).map((r) => [r.product_id, { left: Number(r.left_qty), orders: r.orders }]));
}

async function Expected({ sp, all, opts, u }: { sp: SP; uId: string; all: boolean; opts: Opts; u: U }) {
  const d = today();
  const w = [sql`o.deleted_at IS NULL`, orderScope(u), IN_WORK, sql`COALESCE(os.remaining,0) > 0`];
  const sup = qp(sp, "supplier");
  if (sup) w.push(sql`o.supplier_id = ${sup}`);
  const buyer = qp(sp, "buyer");
  if (buyer) w.push(sql`o.buyer_id = ${buyer}`);
  const when = qp(sp, "when");
  // сроки — по каждой позиции: свой или общий срок заказа
  if (when === "overdue") w.push(sql`ist.due_date < ${d}::date`);
  if (when === "week") w.push(sql`ist.due_date BETWEEN ${d}::date AND ${addDays(d, 7)}::date`);
  const q = qp(sp, "q");
  if (q) w.push(sql`(s.name ILIKE ${"%" + q + "%"} OR o.invoice_number ILIKE ${"%" + q + "%"} OR pr.name ILIKE ${"%" + q + "%"})`);
  const res = await db.execute(sql`
    WITH ${ORDER_STATS}
    SELECT o.id, o.number, o.order_date, ist.due_date AS planned_delivery_date, o.invoice_number, s.name AS supplier, u.name AS buyer,
      pr.name AS product, ist.qty, ist.delivered, ist.last_delivery, COALESCE(ist.due_date < ${d}::date, false) AS overdue
    FROM purchase_orders o
    JOIN suppliers s ON s.id = o.supplier_id
    LEFT JOIN users u ON u.id = o.buyer_id
    LEFT JOIN order_stats os ON os.order_id = o.id
    JOIN item_stats ist ON ist.order_id = o.id AND NOT ist.is_closed AND ist.qty > ist.delivered
    JOIN products pr ON pr.id = ist.product_id
    WHERE ${sql.join(w, sql` AND `)}
    ORDER BY overdue DESC, ist.due_date NULLS LAST, o.number
    LIMIT 500`);
  const rows = res.rows as { id: string; number: number; order_date: string; planned_delivery_date: string | null; invoice_number: string | null; supplier: string; buyer: string | null; product: string; qty: string; delivered: string; last_delivery: string | null; overdue: boolean }[];
  return (
    <>
      <FilterBar base="/deliveries" sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Поставщик, счёт, товар" />
        <FSelect name="when" sp={sp} placeholder="Все сроки" options={[{ value: "overdue", label: "Просроченные" }, { value: "week", label: "На ближайшие 7 дней" }]} />
        <FSelect searchable name="supplier" sp={sp} placeholder="Все поставщики" options={opt(opts.suppliers)} />
        {all && <FSelect searchable name="buyer" sp={sp} placeholder="Все закупщики" options={opt(opts.buyers)} />}
      </FilterBar>
      <Card pad={false}>
        {rows.length === 0 ? (
          <Empty>Ожидаемых поставок нет</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Заказ</Th>
                <Th>Поставщик</Th>
                <Th>Товар</Th>
                <Th right>Ожидается</Th>
                <Th>Выполнение</Th>
                <Th>План. дата</Th>
                {all && <Th>Закупщик</Th>}
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const pct = (Number(r.delivered) / Number(r.qty)) * 100;
                return (
                  <tr key={i}>
                    <Td>
                      <Link href={`/orders/${r.id}`} className="font-medium text-brand-700 hover:underline">
                        {orderNo(r.number)}
                      </Link>
                      <div className="text-xs text-slate-500">от {fmtDate(r.order_date)}{r.invoice_number && `, сч. ${r.invoice_number}`}</div>
                    </Td>
                    <Td className="max-w-48 truncate">{r.supplier}</Td>
                    <Td>{r.product}</Td>
                    <Td right>{fmtQty(Number(r.qty) - Number(r.delivered))}</Td>
                    <Td className="min-w-32">
                      <div className="mb-1 text-xs text-slate-500">
                        {fmtQty(r.delivered)} / {fmtQty(r.qty)}
                      </div>
                      <Progress value={pct} tone={r.overdue ? "red" : "brand"} />
                    </Td>
                    <Td className="whitespace-nowrap">
                      {fmtDate(r.planned_delivery_date)}
                      {r.overdue && (
                        <div>
                          <Badge tone="red">просрочено</Badge>
                        </div>
                      )}
                    </Td>
                    {all && <Td className="text-xs">{r.buyer ?? "—"}</Td>}
                    <Td>
                      <Link href={`/orders/${r.id}#deliver`} className="text-xs font-medium text-brand-700 hover:underline">
                        Принять →
                      </Link>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}

async function Log({ sp, all, opts, u }: { sp: SP; all: boolean; opts: Opts; u: U }) {
  const { page, limit, offset } = pageParams(sp);
  const w = [sql`d.deleted_at IS NULL`, sql`o.deleted_at IS NULL`, orderScope(u)];
  const sup = qp(sp, "supplier");
  if (sup) w.push(sql`d.supplier_id = ${sup}`);
  const buyer = qp(sp, "buyer");
  if (buyer) w.push(sql`o.buyer_id = ${buyer}`);
  const prod = qp(sp, "product");
  if (prod) w.push(sql`EXISTS (SELECT 1 FROM delivery_items x WHERE x.delivery_id = d.id AND x.product_id = ${prod})`);
  const from = qp(sp, "from");
  if (from) w.push(sql`d.date >= ${from}::date`);
  const to = qp(sp, "to");
  if (to) w.push(sql`d.date <= ${to}::date`);
  const q = qp(sp, "q");
  if (q) w.push(sql`(s.name ILIKE ${"%" + q + "%"} OR d.waybill_number ILIKE ${"%" + q + "%"} OR o.invoice_number ILIKE ${"%" + q + "%"})`);
  const res = await db.execute(sql`
    SELECT d.id, d.date, d.date_assumed, d.waybill_number, o.id AS order_id, o.number, o.invoice_number, o.invoice_date, s.name AS supplier, u.name AS who,
      -- товары поставки: одинаковые позиции сложены
      (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'unit', t.unit, 'qty', t.qty) ORDER BY t.name)
        FROM (SELECT pr.id, pr.name, pr.unit, SUM(di.qty) AS qty FROM delivery_items di JOIN products pr ON pr.id = di.product_id WHERE di.delivery_id = d.id GROUP BY pr.id) t) AS items,
      (SELECT SUM(di.qty) FROM delivery_items di WHERE di.delivery_id = d.id) AS qty,
      (SELECT SUM(di.qty * COALESCE(di.price,0)) FROM delivery_items di WHERE di.delivery_id = d.id) AS amount,
      COUNT(*) OVER()::int AS total
    FROM deliveries d JOIN purchase_orders o ON o.id = d.order_id JOIN suppliers s ON s.id = d.supplier_id
    LEFT JOIN users u ON u.id = d.created_by_id
    WHERE ${sql.join(w, sql` AND `)}
    ORDER BY d.date DESC, o.number DESC LIMIT ${limit} OFFSET ${offset}`);
  const rows = res.rows as { id: string; date: string; date_assumed: boolean; waybill_number: string | null; order_id: string; number: number; invoice_number: string | null; invoice_date: string | null; supplier: string; who: string | null; items: { id: string; name: string; unit: string | null; qty: number }[] | null; qty: string; amount: string; total: number }[];
  const left = await remainingByProduct(u, [...new Set(rows.flatMap((r) => (r.items ?? []).map((i) => i.id)))]);
  return (
    <>
      <FilterBar base="/deliveries" sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Поставщик, накладная, счёт" />
        <FSelect searchable name="supplier" sp={sp} placeholder="Все поставщики" options={opt(opts.suppliers)} />
        <FSelect searchable name="product" sp={sp} placeholder="Все товары" options={opt(opts.products)} />
        {all && <FSelect searchable name="buyer" sp={sp} placeholder="Все закупщики" options={opt(opts.buyers)} />}
        <FDate name="from" sp={sp} label="с" />
        <FDate name="to" sp={sp} label="по" />
      </FilterBar>
      <Card pad={false}>
        {rows.length === 0 ? (
          <Empty>Поставок не найдено</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Дата</Th>
                <Th>Заказ</Th>
                <Th>Счёт</Th>
                <Th>Поставщик</Th>
                <Th>Товары</Th>
                <Th right>Кол-во</Th>
                <Th right>Сумма</Th>
                <Th>Накладная</Th>
                <Th>Кто</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap">
                    {fmtDate(r.date)}
                    {r.date_assumed && <div><Badge tone="amber">дата условная</Badge></div>}
                  </Td>
                  <Td>
                    <Link href={`/orders/${r.order_id}`} className="text-brand-700 hover:underline">
                      {orderNo(r.number)}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">
                    {r.invoice_number ?? <span className="text-slate-400">—</span>}
                    {r.invoice_date && <div className="text-xs text-slate-500">от {fmtDate(r.invoice_date)}</div>}
                  </Td>
                  <Td className="max-w-48 truncate">{r.supplier}</Td>
                  <Td className="text-xs text-slate-600">
                    {(r.items ?? []).map((it) => {
                      const l = left.get(it.id);
                      return (
                        <div key={it.id} className="flex flex-wrap items-baseline gap-x-2">
                          <span>
                            {it.name}
                            {r.items!.length > 1 && <span className="text-slate-400"> · {fmtQty(it.qty)}</span>}
                          </span>
                          {l ? (
                            <span className="whitespace-nowrap font-medium text-amber-700" title={`Ещё не пришло суммарно по всем заказам в работе (заказов: ${l.orders})`}>
                              осталось {fmtQty(l.left)} {it.unit && it.unit !== "шт" ? it.unit : "шт."}
                            </span>
                          ) : (
                            <span className="whitespace-nowrap text-emerald-700" title="По всем заказам в работе этот товар пришёл полностью">
                              всё пришло
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </Td>
                  <Td right>{fmtQty(r.qty)}</Td>
                  <Td right>{fmtMoney(r.amount)}</Td>
                  <Td>{r.waybill_number ?? "—"}</Td>
                  <Td className="text-xs text-slate-500">{r.who ?? "импорт"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <Pagination base="/deliveries" sp={sp} total={rows[0]?.total ?? 0} page={page} size={limit} />
      </Card>
    </>
  );
}
