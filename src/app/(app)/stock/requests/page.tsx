import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtQty } from "@/lib/format";
import { invoicesBySnapshot } from "@/lib/services/invoices";
import { hubShipmentsInOrder, loadStock, shipmentsInOrder, type StockData } from "@/lib/services/stock";
import { pickNorm } from "@/lib/stock/calc";
import { Alert, btnClass, Card, Empty, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { NewGoodsNote, NoReport, reportInfo, TestBadge, wk, Weeks } from "../parts";

export const metadata = { title: "Заявки по остаткам" };

function boxes(qty: number, box: number | null) {
  if (!box) return "коробка не указана";
  if (box === 1 || !qty) return "";
  return qty % box ? `${qty >= box ? `${Math.floor(qty / box)} кор. + ` : ""}${qty % box} шт.` : `${qty / box} кор.`;
}

export default async function StockRequestsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePagePerm(PERMS.stockView);
  const sp = await searchParams;
  const d = await loadStock();
  const title = (
    <>
      Заявки
      <TestBadge />
    </>
  );
  if (!d)
    return (
      <>
        <PageHeader title={title} />
        <Card>
          <NoReport />
        </Card>
      </>
    );
  const t = qp(sp, "tab");
  const tab = t === "buy" || t === "hub" ? t : "ship";
  const hubs = hubShipmentsInOrder(d);
  const ships = shipmentsInOrder(d);
  const made = can(u, PERMS.stockEdit) ? await invoicesBySnapshot(d.snapshot.id) : null;
  const buys = d.plan.products.filter((p) => p.buy > 0);
  return (
    <>
      <PageHeader
        help={tab === "buy" ? "stock-buy" : "stock-requests"}
        title={title}
        subtitle={reportInfo(d)}
        actions={
          <a href="/api/stock" className={btnClass("secondary", "sm")}>
            ⬇ Все заявки в Excel
          </a>
        }
      />
      <NewGoodsNote d={d} />
      <Tabs base="/stock/requests" current={tab} tabs={[{ key: "ship", label: "С РЦ", count: ships.length }, { key: "hub", label: "С ХАБов на склады", count: hubs.length }, { key: "buy", label: "Закупка", count: buys.length }]} />
      {tab === "ship" ? <Ship d={d} ships={ships} to={qp(sp, "to")} made={made} /> : tab === "hub" ? <FromHubs d={d} list={hubs} to={qp(sp, "to")} made={made} /> : <Buy d={d} buys={buys} />}
    </>
  );
}

type Made = Awaited<ReturnType<typeof invoicesBySnapshot>> | null;

/** Кнопка «Накладная» у заявки; если по этому отчёту накладная уже есть — ссылка на неё */
function InvoiceLinks({ made, from, id, qty }: { made: Made; from: "rc" | "hub"; id: string; qty: number }) {
  if (!made) return null;
  const list = made.get(id) ?? [];
  return (
    <span className="float-right -my-1 flex items-center gap-2">
      {list.map((i) => (
        <Link key={i.id} href={`/stock/invoices/${i.id}`} className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 hover:underline">
          накладная № {i.number}
        </Link>
      ))}
      {qty > 0 && !list.length && (
        <Link href={`/stock/invoices/new?from=${from}&to=${id}`} className={btnClass("secondary", "sm")}>
          Создать накладную
        </Link>
      )}
    </span>
  );
}

const NormsLink = () => (
  <Link href="/stock/norms" className="text-brand-700 hover:underline">
    Изменить нормы
  </Link>
);
const HowLink = ({ id }: { id: string }) => (
  <Link href={`/stock/help#${id}`} className="ml-2 text-brand-700 hover:underline">
    Как это считается
  </Link>
);

function Ship({ d, ships, to, made }: { d: StockData; ships: ReturnType<typeof shipmentsInOrder>; to: string; made: Made }) {
  const P = new Map(d.products.map((p) => [p.id, p]));
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const one = to ? W.get(to) : undefined;
  const list = one ? ships.filter((s) => s.warehouseId === to) : ships;
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        Товар попадает в заявку, если его хватит меньше чем на {wk(d.norms.store.min)} нед., и довозится до {wk(d.norms.store.target)} нед. ХАБ получает и для себя, и для своих складов. <NormsLink />
        <HowLink id="stock-calc-need" />
      </p>
      {one && (
        <p className="mb-3 text-sm">
          Показан получатель <b>{one.name}</b>.{" "}
          <Link href="/stock/requests" className="text-brand-700 hover:underline">
            Показать всех
          </Link>
        </p>
      )}
      {!one && <Scarce d={d} />}
      {!list.length && (
        <Card>
          <Empty>{one ? `Для «${one.name}» заявка не нужна: товара хватает по норме.` : "Заявок нет: на всех складах товара хватает по норме."}</Empty>
        </Card>
      )}
      <div className="space-y-2">
        {list.map((s) => {
          const short = s.lines.filter((l) => l.ship < l.need).length;
          const isHub = s.warehouse.kind === "HUB";
          return (
            <details key={s.warehouseId} open={!!one} className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <summary className="cursor-pointer px-4 py-3 text-sm">
                <span className="ml-1 inline-block min-w-48 font-semibold text-slate-900">{isHub ? `ХАБ ${s.warehouse.name}` : s.warehouse.name}</span>
                <span className="mr-4 text-slate-600">товаров {s.lines.length}</span>
                <span className="mr-4 text-slate-600">
                  к отправке <b className="text-slate-900">{fmtQty(s.lines.reduce((a, l) => a + l.ship, 0))}</b> шт.
                </span>
                {short > 0 && <span className="text-amber-700">на РЦ не хватает {short} тов.</span>}
                <InvoiceLinks made={made} from="rc" id={s.warehouseId} qty={s.lines.reduce((a, l) => a + l.ship, 0)} />
              </summary>
              <Table>
                <thead>
                  <tr>
                    <Th>Товар</Th>
                    <Th right>Есть сейчас</Th>
                    <Th right>Хватит на</Th>
                    <Th right>Нужно</Th>
                    <Th right>Отправить</Th>
                    {isHub && <Th>Из присланного складам</Th>}
                  </tr>
                </thead>
                <tbody>
                  {s.lines.map((l) => {
                    const p = P.get(l.productId)!;
                    return (
                      <tr key={l.productId} className="hover:bg-slate-50">
                        <Td>
                          <Link href={`/stock/p/${l.productId}`} className="text-brand-700 hover:underline">
                            {p.name}
                          </Link>
                        </Td>
                        <Td right>{fmtQty(l.stock)}</Td>
                        <Td right>
                          <Weeks value={l.weeks} min={pickNorm(d.norms.store, s.warehouse, p).min} />
                        </Td>
                        <Td right>{fmtQty(l.need)}</Td>
                        <Td right>
                          <b className="text-slate-900">{fmtQty(l.ship)}</b>
                          <div className="text-xs text-slate-500">{boxes(l.ship, p.boxQty)}</div>
                          {l.ship < l.need && <div className="text-xs text-amber-700">не хватает {fmtQty(l.need - l.ship)}</div>}
                        </Td>
                        {isHub && <Td className="text-xs text-slate-600">{l.stores.filter((x) => x.later > 0).map((x) => `${W.get(x.warehouseId)?.name} ${fmtQty(x.later)}`).join(", ") || "—"}</Td>}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </details>
          );
        })}
      </div>
    </>
  );
}

/** Товары, которых на РЦ не хватает на всех: как поделили и сколько придержали для остальных */
function Scarce({ d }: { d: StockData }) {
  const P = new Map(d.products.map((p) => [p.id, p]));
  const list = d.plan.products.filter((t) => t.need > 0 && (t.evenWeeks !== null || t.shipped < t.need)).sort((a, b) => P.get(a.productId)!.name.localeCompare(P.get(b.productId)!.name, "ru"));
  if (!list.length) return null;
  return (
    <details className="mb-3 rounded-xl border border-amber-200 bg-amber-50 shadow-sm">
      <summary className="cursor-pointer px-4 py-3 text-sm text-amber-900">
        <b>На РЦ мало товара: {list.length} наим.</b> Поделено между всеми складами, где товар продаётся
      </summary>
      <div className="rounded-b-xl bg-white">
        <Table>
          <thead>
            <tr>
              <Th>Товар</Th>
              <Th right>На РЦ</Th>
              <Th right>Просят</Th>
              <Th right>Отправить</Th>
              <Th right>Оставлено для других складов</Th>
              <Th right>Хватит всем на</Th>
              <Th right>Ожидается на РЦ</Th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.productId}>
                <Td>
                  <Link href={`/stock/p/${t.productId}`} className="text-brand-700 hover:underline">
                    {P.get(t.productId)!.name}
                  </Link>
                </Td>
                <Td right>{fmtQty(t.rcStock)}</Td>
                <Td right>{fmtQty(t.need)}</Td>
                <Td right>
                  <b className="text-slate-900">{fmtQty(t.shipped)}</b>
                </Td>
                <Td right>{t.held ? fmtQty(t.held) : "—"}</Td>
                <Td right>{t.evenWeeks === null ? "—" : `${wk(t.evenWeeks)} нед.`}</Td>
                <Td right>{t.ordered + t.rcIncoming ? fmtQty(t.ordered + t.rcIncoming) : "—"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="px-4 py-3 text-xs text-slate-500">
          Первыми получают склады, где товар закончится раньше. Доли считаются по расходу за 14 дней, поштучно. Ожидаемый товар в делёж не входит.
          <HowLink id="stock-calc-share" />
        </p>
      </div>
    </details>
  );
}

function FromHubs({ d, list: all, to, made }: { d: StockData; list: ReturnType<typeof hubShipmentsInOrder>; to: string; made: Made }) {
  const P = new Map(d.products.map((p) => [p.id, p]));
  const one = to ? d.warehouses.find((w) => w.id === to) : undefined;
  const list = one ? all.filter((s) => s.warehouseId === to) : all;
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        Что ХАБы отправляют своим складам. «Отправить» — то, что уже есть на ХАБе, «Позже» — сколько отдать, когда товар придёт на ХАБ. <NormsLink />
        <HowLink id="stock-calc-need" />
      </p>
      {one && (
        <p className="mb-3 text-sm">
          Показан склад <b>{one.name}</b>.{" "}
          <Link href="/stock/requests?tab=hub" className="text-brand-700 hover:underline">
            Показать все
          </Link>
        </p>
      )}
      {!list.length && (
        <Card>
          <Empty>{one ? `Для «${one.name}» заявка не нужна: товара хватает по норме.` : "Заявок нет: на складах ХАБов товара хватает по норме."}</Empty>
        </Card>
      )}
      <div className="space-y-2">
        {list.map((s) => {
          const short = s.lines.filter((l) => l.ship + l.later < l.need).length;
          return (
            <details key={s.warehouseId} open={!!one} className="rounded-xl border border-slate-200 bg-white shadow-sm">
              <summary className="cursor-pointer px-4 py-3 text-sm">
                <span className="ml-1 inline-block min-w-64 font-semibold text-slate-900">
                  <span className="font-normal text-slate-500">{s.hub.name} →</span> {s.warehouse.name}
                </span>
                <span className="mr-4 text-slate-600">товаров {s.lines.length}</span>
                <span className="mr-4 text-slate-600">
                  отправить <b className="text-slate-900">{fmtQty(s.lines.reduce((a, l) => a + l.ship, 0))}</b> шт.
                </span>
                {short > 0 && <span className="text-amber-700">не хватает {short} тов.</span>}
                <InvoiceLinks made={made} from="hub" id={s.warehouseId} qty={s.lines.reduce((a, l) => a + l.ship, 0)} />
              </summary>
              <Table>
                <thead>
                  <tr>
                    <Th>Товар</Th>
                    <Th right>Есть сейчас</Th>
                    <Th right>Хватит на</Th>
                    <Th right>Нужно</Th>
                    <Th right>Отправить</Th>
                    <Th right>Позже</Th>
                  </tr>
                </thead>
                <tbody>
                  {s.lines.map((l) => {
                    const p = P.get(l.productId)!;
                    return (
                      <tr key={l.productId} className="hover:bg-slate-50">
                        <Td>
                          <Link href={`/stock/p/${l.productId}`} className="text-brand-700 hover:underline">
                            {p.name}
                          </Link>
                        </Td>
                        <Td right>{fmtQty(l.stock)}</Td>
                        <Td right>
                          <Weeks value={l.weeks} min={pickNorm(d.norms.store, s.warehouse, p).min} />
                        </Td>
                        <Td right>{fmtQty(l.need)}</Td>
                        <Td right>
                          <b className="text-slate-900">{fmtQty(l.ship)}</b>
                          {l.ship + l.later < l.need && <div className="text-xs text-amber-700">не хватает {fmtQty(l.need - l.ship - l.later)}</div>}
                        </Td>
                        <Td right>{l.later ? fmtQty(l.later) : "—"}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </details>
          );
        })}
      </div>
    </>
  );
}

function Buy({ d, buys }: { d: StockData; buys: StockData["plan"]["products"] }) {
  const P = new Map(d.products.map((p) => [p.id, p]));
  const list = [...buys].sort((a, b) => (a.weeks ?? 0) - (b.weeks ?? 0) || b.buy - a.buy);
  const unlinked = list.filter((l) => !P.get(l.productId)!.linked).length;
  return (
    <>
      <p className="mb-3 text-sm text-slate-600">
        Товар попадает сюда, если после отправки на склады запаса РЦ хватит меньше чем на {wk(d.norms.buy.min)} нед. продаж всех складов. Закупается до {wk(d.norms.buy.target)} нед. <NormsLink />
        <HowLink id="stock-calc-buy" />
      </p>
      {unlinked > 0 && (
        <div className="mb-3">
          <Alert>Товаров без связи с «Закупками»: {unlinked}. По ним программа не знает, что уже заказано у поставщиков, и может насчитать лишнее. Откройте товар и выберите его в блоке «Тот же товар в «Закупках»».</Alert>
        </div>
      )}
      <Card pad={false}>
        {list.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Товар</Th>
                <Th right>На РЦ</Th>
                <Th right>Уйдёт на склады</Th>
                <Th right>Уже едет</Th>
                <Th right>Расход в неделю</Th>
                <Th right>Хватит на</Th>
                <Th right>Закупить</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((l) => {
                const p = P.get(l.productId)!;
                return (
                  <tr key={l.productId} className="hover:bg-slate-50">
                    <Td>
                      <Link href={`/stock/p/${l.productId}`} className="text-brand-700 hover:underline">
                        {p.name}
                      </Link>
                      {!p.linked && <div className="text-xs text-amber-700">нет связи с «Закупками»</div>}
                    </Td>
                    <Td right>{fmtQty(l.rcStock)}</Td>
                    <Td right>{fmtQty(l.shipped)}</Td>
                    <Td right>{l.ordered + l.rcIncoming ? fmtQty(l.ordered + l.rcIncoming) : "—"}</Td>
                    <Td right>{fmtQty(Math.round(l.avgDaily * 7))}</Td>
                    <Td right>
                      <Weeks value={l.weeks} min={d.norms.buy.min} />
                    </Td>
                    <Td right>
                      <b className="text-slate-900">{fmtQty(l.buy)}</b>
                      <div className="text-xs text-slate-500">{boxes(l.buy, p.boxQty)}</div>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <Empty>Закупать ничего не нужно: запаса хватает по норме.</Empty>
        )}
      </Card>
    </>
  );
}
