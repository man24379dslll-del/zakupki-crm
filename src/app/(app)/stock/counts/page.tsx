import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate, today } from "@/lib/format";
import { listCounts } from "@/lib/services/counts";
import { COUNT_STATUS } from "@/lib/stock/count";
import { ActionForm, SubmitButton } from "@/components/client";
import { Badge, Card, Empty, PageHeader, Table, Td, Th } from "@/components/ui";
import { CountFields } from "./fields";
import { saveCountAction } from "../count-actions";
import { TestBadge } from "../parts";

export const metadata = { title: "Инвентаризация" };

export default async function CountsPage() {
  const u = await requireUser();
  const edit = can(u, PERMS.stockEdit);
  if (!edit && !can(u, PERMS.stockCount)) redirect(`/no-access?perm=${encodeURIComponent(PERMS.stockCount)}`);
  const list = await listCounts(u);
  return (
    <>
      <PageHeader
        help="stock-counts"
        title={
          <>
            Инвентаризация
            <TestBadge />
          </>
        }
        subtitle={edit ? "Назначьте склад, дату и ответственного. Учётный остаток программа возьмёт из СРМ в момент начала пересчёта" : "Инвентаризации, где вы ответственный"}
      />
      {edit && (
        <div className="mb-4">
          <Card title="Назначить инвентаризацию">
            <ActionForm action={saveCountAction}>
              <CountFields />
              <div className="mt-4">
                <SubmitButton>Назначить</SubmitButton>
              </div>
            </ActionForm>
          </Card>
        </div>
      )}
      <Card pad={false}>
        {list.length ? (
          <Table>
            <thead>
              <tr>
                <Th>№</Th>
                <Th>Дата</Th>
                <Th>Склад</Th>
                <Th>Ответственный</Th>
                <Th>Состояние</Th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => {
                const st = COUNT_STATUS[c.status];
                const late = c.status === "PLANNED" && c.plannedDate < today();
                return (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <Td>
                      <Link href={`/stock/counts/${c.id}`} className="font-medium text-brand-700 hover:underline">
                        № {c.number}
                      </Link>
                    </Td>
                    <Td className="whitespace-nowrap">{fmtDate(c.plannedDate)}</Td>
                    <Td>{c.warehouse}</Td>
                    <Td>{c.responsible ?? "—"}</Td>
                    <Td>
                      <Badge tone={late ? "red" : st.tone}>{late ? "Просрочена" : st.label}</Badge>
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <Empty>{edit ? "Инвентаризаций пока нет" : "Вам пока не назначено ни одной инвентаризации"}</Empty>
        )}
      </Card>
    </>
  );
}
