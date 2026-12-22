import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtMoney, fmtQty } from "@/lib/format";
import { listWriteoffs } from "@/lib/services/counts";
import { Badge, Card, Empty, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, qp, type SP } from "@/components/list";
import { TestBadge } from "../parts";

export const metadata = { title: "Акты списания" };

export default async function WriteoffsPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.stockEdit);
  const sp = await searchParams;
  const deleted = qp(sp, "show") === "deleted";
  const list = (await listWriteoffs()).filter((w) => !!w.deletedAt === deleted);
  return (
    <>
      <PageHeader
        help="stock-writeoffs"
        title={
          <>
            Акты списания
            <TestBadge />
          </>
        }
        subtitle="По форме ТОРГ-16: по итогам инвентаризации или отдельно — бой, брак, просрочка"
        actions={
          <LinkButton href="/stock/writeoffs/new" variant="primary">
            + Акт списания
          </LinkButton>
        }
      />
      <FilterBar base="/stock/writeoffs" sp={sp}>
        <FSelect name="show" sp={sp} placeholder="Действующие" options={[{ value: "deleted", label: "Удалённые" }]} />
      </FilterBar>
      <Card pad={false}>
        {list.length ? (
          <Table>
            <thead>
              <tr>
                <Th>№</Th>
                <Th>Дата</Th>
                <Th>Склад</Th>
                <Th>Основание</Th>
                <Th right>Штук</Th>
                <Th right>Сумма</Th>
                <Th>Состояние</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((w) => (
                <tr key={w.id} className="hover:bg-slate-50">
                  <Td>
                    <Link href={`/stock/writeoffs/${w.id}`} className="font-medium text-brand-700 hover:underline">
                      № {w.number}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{fmtDate(w.date)}</Td>
                  <Td>{w.warehouse}</Td>
                  <Td>{w.countNumber ? `Инвентаризация № ${w.countNumber}` : "Отдельно"}</Td>
                  <Td right>{fmtQty(w.qty)}</Td>
                  <Td right>{fmtMoney(w.sum, 2)}</Td>
                  <Td>{w.status === "APPROVED" ? <Badge tone="green">Утверждён</Badge> : <Badge tone="amber">Черновик</Badge>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>{deleted ? "Удалённых актов нет" : "Актов списания пока нет"}</Empty>
        )}
      </Card>
    </>
  );
}
