import Link from "next/link";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { orderScope, ORDER_STATS } from "@/lib/services/orders";
import { expectedLines, IN_WORK } from "@/lib/services/expected";
import { byProduct, expectedTotals, filterExpected, type ExpectedLine } from "@/lib/expected";
import { opt, selectOptions } from "@/lib/services/refs";
import { addDays, fmtDate, fmtMoney, fmtQty, orderNo, today } from "@/lib/format";
import { Badge, Card, Empty, PageHeader, Progress, Stat, Table, Tabs, Td, Th } from "@/components/ui";
import { ExportLink, FDate, FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { ProductRows } from "./product-rows";

export const metadata = { title: "Поставки" };

export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requireUser();
  const tab = qp(sp, "tab") || "expected";
  const [opts, lines] = await Promise.all([selectOptions(), expectedLines(u)]);
  const d = today();
  const all = can(u, PERMS.ordersViewAll);
  // цифры в шапке — по тем же фильтрам, что и список; в журнале поиск идёт по накладным, к ожиданию он не относится
  const f = { supplier: qp(sp, "supplier"), buyer: qp(sp, "buyer"), product: qp(sp, "product"), q: tab === "log" ? "" : qp(sp, "q").trim() };
  const picked = [
    { key: "supplier", label: "Поставщик", value: f.supplier && (opts.suppliers.find((x) => x.id === f.supplier)?.name ?? "выбран") },
    { key: "product", label: "Товар", value: f.product && (opts.products.find((x) => x.id === f.product)?.name ?? "выбран") },
    { key: "buyer", label: "Закупщик", value: f.buyer && (opts.buyers.find((x) => x.id === f.buyer)?.name ?? "выбран") },
    { key: "q", label: "Поиск", value: f.q && `«${f.q}»` },
  ].filter((x) => x.value);
  const week = addDays(d, 7);
  const total = expectedTotals(lines, d, week);
  const t = picked.length ? expectedTotals(filterExpected(lines, f), d, week) : total;
  const sub = (k: keyof typeof t) => (
    <>
      товаров: {t[k].products} · заказов: {t[k].orders}
      {picked.length > 0 && <div className="mt-0.5 text-slate-400">без фильтра: {fmtQty(total[k].qty)} шт.</div>}
    </>
  );
  const to = (tabKey: string, when: string | null = null) => withQuery("/deliveries", f, { tab: tabKey, when, ...(tabKey === "log" ? { q: null } : {}) });
  return (
    <>
      <PageHeader help={"deliveries"} title="Поставки" actions={tab === "log" ? <ExportLink entity="deliveries" sp={sp} /> : tab === "products" ? <ExportLink entity="expected" sp={sp} /> : undefined} />
      {picked.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-slate-500">Цифры и список только по фильтру:</span>
          {picked.map((x) => (
            <Link key={x.key} href={withQuery("/deliveries", sp, { [x.key]: null, page: null })} title="Убрать этот фильтр" className="inline-flex items-center gap-1.5 rounded-full border border-brand-500 bg-brand-50 px-2.5 py-0.5 text-brand-900 hover:bg-white">
              <span className="text-slate-500">{x.label}:</span> <b className="font-medium">{x.value}</b> <span aria-hidden>✕</span>
            </Link>
          ))}
          {picked.length > 1 && (
            <Link href={`/deliveries?tab=${tab}`} className="text-brand-700 hover:underline">
              Убрать все
            </Link>
          )}
        </div>
      )}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Осталось получить" value={`${fmtQty(t.left.qty)} шт.`} sub={sub("left")} href={to("products")} />
        <Stat label="Просрочено" value={`${fmtQty(t.overdue.qty)} шт.`} sub={sub("overdue")} href={to("expected", "overdue")} tone={t.overdue.qty > 0 ? "red" : undefined} />
        <Stat label="Ждём за 7 дней" value={`${fmtQty(t.week.qty)} шт.`} sub={sub("week")} href={to("expected", "week")} />
      </div>
      <Tabs
        base="/deliveries"
        current={tab}
        tabs={[
          { key: "expected", label: "Ожидаемые", href: to("expected") },
          { key: "products", label: "По товарам", href: to("products") },
          { key: "log", label: "Журнал поставок", href: to("log") },
        ]}
      />
      {tab === "expected" ? <Expected sp={sp} uId={u.id} all={all} opts={opts} u={u} /> : tab === "products" ? <Products sp={sp} all={all} opts={opts} lines={lines} /> : <Log sp={sp} all={all} opts={opts} u={u} />}
    </>
  );
}

type U = Awaited<ReturnType<typeof requireUser>>;
type Opts = Awaited<ReturnType<typeof selectOptions>>;

async function Expected({ sp, all, opts, u }: { sp: SP; uId: string; all: boolean; opts: Opts; u: U }) {
  const d = today();
  const w = [sql`o.deleted_at IS NULL`, orderScope(u), IN_WORK, sql`COALESCE(os.remaining,0) > 0`];
  const sup = qp(sp, "supplier");
  if (sup) w.push(sql`o.supplier_id = ${sup}`);
  const buyer = qp(sp, "buyer");
  if (buyer) w.push(sql`o.buyer_id = ${buyer}`);
  const product = qp(sp, "product");
  if (product) w.push(sql`ist.product_id = ${product}`);
  const when = qp(sp, "when");
  // сроки — по каждой позиции: свой или общий срок заказа
  if (when === "overdue") w.push(sql`ist.due_date < ${d}::date`);
  if (when === "week") w.push(sql`ist.due_date BETWEEN ${d}::date AND ${addDays(d, 7)}::date`);
  const q = qp(sp, "q").trim();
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
        <FSelect auto name="when" sp={sp} placeholder="Все сроки" options={[{ value: "overdue", label: "Просроченные" }, { value: "week", label: "На ближайшие 7 дней" }]} />
        <FSelect searchable auto name="product" sp={sp} placeholder="Все товары" options={opt(opts.products)} />
        <FSelect searchable auto name="supplier" sp={sp} placeholder="Все поставщики" options={opt(opts.suppliers)} />
        {all && <FSelect searchable auto name="buyer" sp={sp} placeholder="Все закупщики" options={opt(opts.buyers)} />}
      </FilterBar>
      <Card pad={false}>
        {rows.length === 0 ? (
          <Empty>{sup || buyer || product || when || q ? "По этому фильтру ожидаемых поставок нет" : "Ожидаемых поставок нет"}</Empty>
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

/** Сколько каждого товара ещё ждём суммарно по всем заказам в работе */
function Products({ sp, all, opts, lines }: { sp: SP; all: boolean; opts: Opts; lines: ExpectedLine[] }) {
  const product = qp(sp, "product");
  const rows = byProduct(filterExpected(lines, { q: qp(sp, "q"), supplier: qp(sp, "supplier"), buyer: qp(sp, "buyer"), product }), today());
  const only = product && opts.products.find((p) => p.id === product)?.name;
  return (
    <>
      <FilterBar base="/deliveries?tab=products" sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Товар, поставщик, счёт" />
        <FSelect searchable auto name="product" sp={sp} placeholder="Все товары" options={opt(opts.products)} />
        <FSelect searchable auto name="supplier" sp={sp} placeholder="Все поставщики" options={opt(opts.suppliers)} />
        {all && <FSelect searchable auto name="buyer" sp={sp} placeholder="Все закупщики" options={opt(opts.buyers)} />}
      </FilterBar>
      <Card pad={false}>
        {rows.length === 0 ? (
          <Empty>{qp(sp, "supplier") || qp(sp, "buyer") || qp(sp, "q") ? "По этому фильтру ничего не ждём" : only ? `«${only}»: заказов в работе нет, ждать нечего` : "Ничего не ждём: заказов в работе нет"}</Empty>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Товар</Th>
                <Th right>Заказано</Th>
                <Th right>Пришло</Th>
                <Th right>Осталось</Th>
                <Th right>Просрочено</Th>
                <Th>Ближайшая дата</Th>
              </tr>
            </thead>
            <ProductRows key={JSON.stringify(sp)} rows={rows} openAll={!!product} />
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
      (SELECT json_agg(json_build_object('id', t.id, 'name', t.name, 'qty', t.qty) ORDER BY t.name)
        FROM (SELECT pr.id, pr.name, SUM(di.qty) AS qty FROM delivery_items di JOIN products pr ON pr.id = di.product_id WHERE di.delivery_id = d.id GROUP BY pr.id) t) AS items,
      (SELECT SUM(di.qty) FROM delivery_items di WHERE di.delivery_id = d.id) AS qty,
      (SELECT SUM(di.qty * COALESCE(di.price,0)) FROM delivery_items di WHERE di.delivery_id = d.id) AS amount,
      COUNT(*) OVER()::int AS total
    FROM deliveries d JOIN purchase_orders o ON o.id = d.order_id JOIN suppliers s ON s.id = d.supplier_id
    LEFT JOIN users u ON u.id = d.created_by_id
    WHERE ${sql.join(w, sql` AND `)}
    ORDER BY d.date DESC, o.number DESC LIMIT ${limit} OFFSET ${offset}`);
  const rows = res.rows as { id: string; date: string; date_assumed: boolean; waybill_number: string | null; order_id: string; number: number; invoice_number: string | null; invoice_date: string | null; supplier: string; who: string | null; items: { id: string; name: string; qty: number }[] | null; qty: string; amount: string; total: number }[];
  return (
    <>
      <FilterBar base="/deliveries?tab=log" sp={sp} keep={["tab"]}>
        <SearchInput sp={sp} placeholder="Поставщик, накладная, счёт" />
        <FSelect searchable auto name="supplier" sp={sp} placeholder="Все поставщики" options={opt(opts.suppliers)} />
        <FSelect searchable auto name="product" sp={sp} placeholder="Все товары" options={opt(opts.products)} />
        {all && <FSelect searchable auto name="buyer" sp={sp} placeholder="Все закупщики" options={opt(opts.buyers)} />}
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
                    {(r.items ?? []).map((it) => (
                      <div key={it.id}>
                        <Link href={`/deliveries?tab=products&product=${it.id}`} className="hover:text-brand-700 hover:underline" title="Сколько этого товара ещё ждём">
                          {it.name}
                        </Link>
                        {r.items!.length > 1 && <span className="text-slate-400"> · {fmtQty(it.qty)}</span>}
                      </div>
                    ))}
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
