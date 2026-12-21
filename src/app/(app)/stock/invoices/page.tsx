import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty } from "@/lib/format";
import { listInvoices } from "@/lib/services/invoices";
import { DELIVERY_LABEL } from "@/lib/stock/invoice";
import { Card, Empty, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, Pagination, pageParams, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../parts";

export const metadata = { title: "Накладные" };

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.stockEdit);
  const sp = await searchParams;
  const all = await listInvoices(qp(sp, "show") === "deleted");
  const q = qp(sp, "q").toLowerCase().trim();
  const to = qp(sp, "to");
  const recipients = [...new Map(all.map((i) => [i.recipient_id, i.recipient]))].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label, "ru"));
  const list = all.filter((i) => (!to || i.recipient_id === to) && (!q || String(i.number) === q.replace(/\D/g, "") || `${i.sender} ${i.recipient}`.toLowerCase().includes(q)));
  const { page, limit, offset } = pageParams(sp);
  return (
    <>
      <PageHeader
        help="stock-invoice"
        title={
          <>
            Накладные
            <TestBadge />
          </>
        }
        subtitle="Накладную можно создать из заявки одной кнопкой или заполнить вручную"
        actions={
          <>
            <LinkButton href="/stock/requests">Из заявки</LinkButton>
            <LinkButton href="/stock/invoices/new" variant="primary">
              + Накладная
            </LinkButton>
          </>
        }
      />
      <FilterBar base="/stock/invoices" sp={sp}>
        <SearchInput sp={sp} placeholder="Номер, отправитель, получатель" />
        <FSelect searchable name="to" sp={sp} placeholder="Все получатели" options={recipients} />
        <FSelect name="show" sp={sp} placeholder="Действующие" options={[{ value: "deleted", label: "Удалённые" }]} />
      </FilterBar>
      <Card pad={false}>
        {list.length ? (
          <>
            <Table>
              <thead>
                <tr>
                  <Th>№</Th>
                  <Th>Дата</Th>
                  <Th>Отправитель</Th>
                  <Th>Получатель</Th>
                  <Th>Отправка</Th>
                  <Th right>Товаров</Th>
                  <Th right>Коробок</Th>
                  <Th right>Штук</Th>
                  <Th>Создал</Th>
                </tr>
              </thead>
              <tbody>
                {list.slice(offset, offset + limit).map((i) => (
                  <tr key={i.id} className="hover:bg-slate-50">
                    <Td>
                      <Link href={`/stock/invoices/${i.id}`} className="font-medium text-brand-700 hover:underline">
                        № {i.number}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDate(i.date)}</Td>
                    <Td>{i.sender}</Td>
                    <Td>{i.recipient}</Td>
                    <Td>{i.delivery ? DELIVERY_LABEL[i.delivery] : "—"}</Td>
                    <Td right>{i.items}</Td>
                    <Td right>{i.boxes.toLocaleString("ru-RU", { maximumFractionDigits: 2 })}</Td>
                    <Td right>{fmtQty(i.qty)}</Td>
                    <Td>{i.author ?? "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <Pagination base="/stock/invoices" sp={sp} total={list.length} page={page} size={limit} />
          </>
        ) : (
          <Empty>{all.length ? "Ничего не найдено" : "Накладных пока нет"}</Empty>
        )}
      </Card>
    </>
  );
}
