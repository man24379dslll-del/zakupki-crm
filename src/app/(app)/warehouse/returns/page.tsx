import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtMoney } from "@/lib/format";
import { filterReturns, listReturns, returnNo, SHOW, used } from "@/lib/services/returns";
import { QUALITY, RETURN_DAYS, SCENARIO } from "@/lib/warehouse/returns";
import { btnClass, Card, cn, Empty, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { FDate, FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, withQuery, type SP } from "@/components/list";
import { TestBadge } from "../parts";
import { ReturnForm, ReturnStatus } from "./parts";

export const metadata = { title: "Возвраты" };
const BASE = "/warehouse/returns";

export default async function ReturnsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whReturns);
  const sp = await searchParams;
  const all = await listReturns();
  const none = { q: "", owner: "", show: "", from: "", to: "" };
  const now = filterReturns(all, none);
  const rows = filterReturns(all, { q: qp(sp, "q"), owner: qp(sp, "owner"), show: qp(sp, "show"), from: qp(sp, "from"), to: qp(sp, "to") });
  const overdue = now.filter((x) => x.s.state === "overdue").length;
  const refund = (list: typeof rows) => list.reduce((a, x) => a + Number(x.r.refund ?? 0), 0);
  const cost = (list: typeof rows) => list.reduce((a, x) => a + x.cost, 0);
  const owners = [...new Set(rows.map((x) => x.r.owner))].sort((a, b) => a.localeCompare(b, "ru")).map((o) => ({ o, list: rows.filter((x) => x.r.owner === o) }));
  const { page, limit, offset } = pageParams(sp);
  return (
    <>
      <PageHeader help="wh-returns" title={<>Возвраты<TestBadge /></>} subtitle={`Посылки от клиентов по ИП. Срок обработки — ${RETURN_DAYS} дня со дня получения`} actions={<a href={withQuery("/api/warehouse/returns", sp, {})} className={btnClass()}>Excel</a>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Не обработано" value={now.filter((x) => !x.r.processedOn).length} sub="всего сейчас" href={`${BASE}?show=open`} />
        <Stat label="Просрочено" value={overdue} tone={overdue ? "red" : undefined} sub="всего сейчас" href={`${BASE}?show=overdue`} />
        <Stat label="Вернули клиентам, ₽" value={fmtMoney(refund(rows))} sub="в таблице ниже" />
        <Stat label="Расходы, ₽" value={fmtMoney(cost(rows))} sub="отправка, комиссия, обратная отправка" />
      </div>
      <Card title="Новый возврат" className="mb-4"><ReturnForm all={all} /></Card>
      <FilterBar base={BASE} sp={sp}>
        <SearchInput sp={sp} placeholder="Трек, номер заказа…" />
        <FSelect name="show" sp={sp} options={Object.entries(SHOW).map(([value, label]) => ({ value, label }))} placeholder="Все" />
        <FSelect name="owner" sp={sp} options={used(all, "owner").map((o) => ({ value: o, label: o }))} placeholder="Все ИП" />
        <FDate name="from" sp={sp} label="Получены с" />
        <FDate name="to" sp={sp} label="по" />
      </FilterBar>
      <Card pad={false} className="mb-4">
        {rows.length ? (
          <Table>
            <thead><tr><Th>№</Th><Th>Получен</Th><Th>Состояние</Th><Th>ИП</Th><Th>Трек</Th><Th>Причина</Th><Th>Качество</Th><Th>Что сделали</Th><Th right>Вернули, ₽</Th><Th right>Расходы, ₽</Th></tr></thead>
            <tbody>
              {rows.slice(offset, offset + limit).map(({ r, s, cost: c }) => (
                <tr key={r.id} className={cn(s.state === "overdue" && !r.deletedAt ? "bg-rose-50 hover:bg-rose-100/70" : "hover:bg-slate-50")}>
                  <Td className="whitespace-nowrap"><Link href={`${BASE}/${r.id}`} className="font-medium text-brand-700 hover:underline">{returnNo(r.number)}</Link></Td>
                  <Td>{fmtDate(r.receivedOn)}</Td>
                  <Td><ReturnStatus r={r} />{r.processedOn && <div className="mt-0.5 text-xs text-slate-500">{fmtDate(r.processedOn)}</div>}</Td>
                  <Td>{r.owner}</Td>
                  <Td className="min-w-36 break-words">{r.track ?? "—"}{r.delivery && <div className="text-xs text-slate-500">{r.delivery}</div>}</Td>
                  <Td className="max-w-56">{r.reason ?? "—"}</Td>
                  <Td>{r.quality ? QUALITY[r.quality] : "—"}</Td>
                  <Td>{r.scenario ? SCENARIO[r.scenario] : "—"}{r.newOrder && <div className="text-xs text-slate-500">заказ {r.newOrder}</div>}</Td>
                  <Td right>{r.refund === null ? "—" : fmtMoney(r.refund, 2)}</Td>
                  <Td right>{c ? fmtMoney(c, 2) : "—"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{all.length ? "Ничего не найдено" : "Возвратов пока нет. Добавьте первый в форме выше"}</Empty>}
        <Pagination base={BASE} sp={sp} total={rows.length} page={page} size={limit} />
      </Card>
      {owners.length > 1 && (
        <Card pad={false} title="По ИП">
          <Table>
            <thead><tr><Th>ИП</Th><Th right>Возвратов</Th><Th right>Не обработано</Th><Th right>Просрочено</Th><Th right>Вернули, ₽</Th><Th right>Расходы, ₽</Th></tr></thead>
            <tbody>
              {owners.map(({ o, list }) => (
                <tr key={o}>
                  <Td>{o}</Td>
                  <Td right>{list.length}</Td>
                  <Td right>{list.filter((x) => !x.r.processedOn).length}</Td>
                  <Td right>{list.filter((x) => x.s.state === "overdue").length}</Td>
                  <Td right>{fmtMoney(refund(list), 2)}</Td>
                  <Td right>{fmtMoney(cost(list), 2)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
    </>
  );
}
