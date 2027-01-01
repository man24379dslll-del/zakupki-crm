import Link from "next/link";
import { FDate, FilterBar, FSelect, pageParams, Pagination, qp, SearchInput, type SP } from "@/components/list";
import { Card, Empty, LinkButton, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { DIRECTION_LABEL, REQUEST_LABEL, requestNo } from "@/lib/fin/rules";
import { fmtDate, fmtMoney } from "@/lib/format";
import { articles, deskRows, listRequests, writableDesks } from "@/lib/services/fin";
import { finPage } from "@/lib/services/fin-access";
import { monthLabel } from "@/lib/warehouse/month";
import { RequestBadge, Signed, TestBadge } from "../parts";

export const metadata = { title: "Заявки" };
const BASE = "/fin/requests";

export default async function RequestsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage();
  const sp = await searchParams;
  const { page, limit, offset } = pageParams(sp);
  const f = { desk: qp(sp, "desk"), direction: qp(sp, "direction"), article: qp(sp, "article"), status: qp(sp, "status"), from: qp(sp, "from"), to: qp(sp, "to"), q: qp(sp, "q") };
  const [res, desks, arts, mine] = await Promise.all([listRequests(u, f, limit, offset), deskRows(u), articles(), writableDesks(u)]);
  return (
    <>
      <PageHeader help="fin-requests" title={<>Заявки<TestBadge /></>} subtitle="Приход и расход касс. Деньги в кассе меняются, когда заявка выполнена" actions={mine.length ? <LinkButton href={`${BASE}/new`} variant="primary">+ Заявка</LinkButton> : undefined} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:max-w-xl">
        <Stat label="Приход" value={fmtMoney(res.income, 2)} sub="по заявкам в списке" />
        <Stat label="Расход" value={fmtMoney(res.outcome, 2)} sub="по заявкам в списке" />
      </div>
      <FilterBar base={BASE} sp={sp}>
        <SearchInput sp={sp} placeholder="Номер, кому, комментарий" />
        {desks.length > 1 && <FSelect name="desk" sp={sp} options={desks.map((d) => ({ value: d.id, label: d.name }))} placeholder="Все кассы" searchable={desks.length > 8} auto />}
        <FSelect name="direction" sp={sp} options={Object.entries(DIRECTION_LABEL).map(([value, label]) => ({ value, label }))} placeholder="Приход и расход" auto />
        <FSelect name="status" sp={sp} options={Object.entries(REQUEST_LABEL).map(([value, label]) => ({ value, label }))} placeholder="Все, кроме отменённых" auto />
        <FSelect name="article" sp={sp} options={arts.map((a) => ({ value: a.id, label: a.name }))} placeholder="Все статьи" auto />
        <FDate name="from" sp={sp} label="С" />
        <FDate name="to" sp={sp} label="по" />
      </FilterBar>
      <Card pad={false}>
        {res.rows.length ? (
          <Table>
            <thead><tr><Th>№</Th><Th>Этап</Th><Th>Дата</Th><Th>Касса</Th><Th>Статья</Th><Th right>Сумма</Th><Th>Кому или от кого</Th><Th>Создал</Th></tr></thead>
            <tbody>
              {res.rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <Td className="whitespace-nowrap"><Link href={`${BASE}/${r.id}`} className="font-medium text-brand-700 hover:underline">{requestNo(r.number)}</Link>{r.files > 0 && <span title="Есть файлы"> 📄</span>}</Td>
                  <Td><RequestBadge s={r.status} /></Td>
                  <Td className="whitespace-nowrap">{fmtDate(r.paid_on ?? r.due_on)}<div className="text-xs text-slate-500">за {monthLabel(r.period)}</div></Td>
                  <Td>{r.desk}</Td>
                  <Td>{r.article}</Td>
                  <Td right><Signed n={Number(r.amount) * (r.direction === "IN" ? 1 : -1)} /></Td>
                  <Td className="max-w-64 break-words">{r.counterparty ?? "—"}{r.comment && <div className="text-xs text-slate-500">{r.comment}</div>}</Td>
                  <Td>{r.created_by}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{Object.values(f).some(Boolean) ? "Ничего не найдено" : "Заявок пока нет"}</Empty>}
        <Pagination base={BASE} sp={sp} total={res.total} page={page} size={limit} />
      </Card>
    </>
  );
}
