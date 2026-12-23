import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty, today } from "@/lib/format";
import { listTransfers } from "@/lib/services/goods";
import { DIRECTION, lineDiff } from "@/lib/warehouse/goods";
import { Card, Empty, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, Pagination, pageParams, qp, type SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { TransferLink, TransferStatus } from "../parts";
import { TransferForm } from "./form";

export const metadata = { title: "Перемещения" };
const STATUS = { way: "В пути", done: "Принятые", diff: "Не сошлось", cancelled: "Отменённые" } as const;

export default async function TransfersPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const all = await listTransfers();
  const partners = [...new Set(all.map((x) => x.t.partner))].sort((a, b) => a.localeCompare(b, "ru"));
  const [status, direction, partner] = ["status", "direction", "partner"].map((k) => qp(sp, k));
  const rows = all.filter(({ t, lines }) => {
    if ((direction && t.direction !== direction) || (partner && t.partner !== partner)) return false;
    if (status === "cancelled") return !!t.deletedAt;
    if (t.deletedAt) return false;
    return status === "way" ? !t.receivedOn : status === "done" ? !!t.receivedOn : status === "diff" ? !!t.receivedOn && lines.some((l) => lineDiff(l)) : true;
  });
  const { page, limit, offset } = pageParams(sp);
  const now = today();
  return (
    <>
      <PageHeader help="wh-transfers" title={<>Перемещения<TestBadge /></>} subtitle="Товар между Балашихой и другими складами: отправлено → принято" />
      <Card title="Новое перемещение" className="mb-4"><TransferForm partners={partners} /></Card>
      <FilterBar base="/warehouse/goods/transfers" sp={sp}>
        <FSelect name="status" sp={sp} options={Object.entries(STATUS).map(([value, label]) => ({ value, label }))} placeholder="Все, кроме отменённых" />
        <FSelect name="direction" sp={sp} options={Object.entries(DIRECTION).map(([value, label]) => ({ value, label }))} placeholder="К нам и от нас" />
        <FSelect name="partner" sp={sp} options={partners.map((p) => ({ value: p, label: p }))} placeholder="Все склады" />
      </FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>№</Th><Th>Отправлено</Th><Th>Куда</Th><Th>Другой склад</Th><Th right>Товаров</Th><Th right>Отправлено, шт.</Th><Th right>Пришло, шт.</Th><Th>Состояние</Th><Th>Примечание</Th></tr></thead>
            <tbody>
              {rows.slice(offset, offset + limit).map(({ t, lines }) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <Td className="whitespace-nowrap"><TransferLink t={t} /></Td>
                  <Td>{fmtDate(t.sentOn)}</Td>
                  <Td className="whitespace-nowrap">{DIRECTION[t.direction]}</Td>
                  <Td>{t.partner}</Td>
                  <Td right>{lines.length || "—"}</Td>
                  <Td right>{fmtQty(lines.reduce((a, l) => a + (l.sent ?? 0), 0))}</Td>
                  <Td right>{t.receivedOn ? fmtQty(lines.reduce((a, l) => a + (l.received ?? 0), 0)) : "—"}</Td>
                  <Td><TransferStatus t={t} lines={lines} now={now} />{t.receivedOn && !t.deletedAt && <div className="mt-0.5 text-xs text-slate-500">{fmtDate(t.receivedOn)}</div>}</Td>
                  <Td className="max-w-xs text-slate-600">{t.note ?? ""}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>{all.length ? "Ничего не найдено" : "Перемещений пока нет"}</Empty>}
        <Pagination base="/warehouse/goods/transfers" sp={sp} total={rows.length} page={page} size={limit} />
      </Card>
    </>
  );
}
