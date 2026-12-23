import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtQty } from "@/lib/format";
import { goodsHistory } from "@/lib/services/goods";
import { ledger, MOVE_KINDS, MOVES } from "@/lib/warehouse/goods";
import { weekday } from "@/lib/warehouse/month";
import { btnClass, Card, Empty, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { Mark, Qty } from "../../parts";

export const metadata = { title: "Товар на складе" };

export default async function GoodsCard({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.whGoods);
  const { id } = await params;
  const d = /^[0-9a-f-]{36}$/.test(id) ? await goodsHistory(id) : null;
  if (!d) notFound();
  const days = ledger(d.moves, d.counts);
  const last = days[days.length - 1];
  const counted = d.counts.filter((c) => c.qty !== null).map((c) => c.date).sort().pop();
  const diffText = (n: number | null) => (n ? ` (${n > 0 ? "+" : ""}${fmtQty(n)})` : "");
  return (
    <>
      <PageHeader back={{ href: "/warehouse/goods", label: "Остатки товара" }} title={<>{d.g.name} <Mark mark={d.g.mark} /></>} subtitle={[d.g.category, d.g.channel].filter(Boolean).join(" · ") || undefined} actions={<Link href={`/warehouse/goods/list?id=${id}`} className={btnClass()}>Изменить</Link>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat label="Годный, шт." value={fmtQty(last?.good ?? 0)} tone={last && last.good < 0 ? "red" : undefined} />
        <Stat label="Брак, шт." value={fmtQty(last?.defect ?? 0)} />
        <Stat label="Последний пересчёт" value={counted ? fmtDate(counted) : "не было"} />
      </div>
      <Card pad={false} title="История по дням">
        {days.length ? (
          <Table>
            <thead><tr><Th>День</Th>{MOVE_KINDS.map((k) => <Th key={k} right>{MOVES[k].label}</Th>)}<Th right>Пересчёт</Th><Th right>Остаток</Th><Th right>Брак</Th></tr></thead>
            <tbody>
              {[...days].reverse().map((x) => (
                <tr key={x.date} className="hover:bg-slate-50">
                  <Td><Link href={`/warehouse/goods/moves?date=${x.date}`} className="text-brand-700 hover:underline">{fmtDate(x.date)}, {weekday(x.date)}</Link></Td>
                  {MOVE_KINDS.map((k) => <Td key={k} right>{x.moves[k] ? fmtQty(x.moves[k]) : "—"}</Td>)}
                  <Td right>
                    {x.count && x.count.qty !== null ? <Link href={`/warehouse/goods/count?date=${x.date}`} className="text-brand-700 hover:underline">{fmtQty(x.count.qty)}{diffText(x.goodDiff)}</Link> : "—"}
                    {x.count && x.count.defect !== null && <div className="text-xs text-slate-500">брак {fmtQty(x.count.defect)}{diffText(x.defectDiff)}</div>}
                  </Td>
                  <Td right className="font-semibold"><Qty n={x.good} /></Td>
                  <Td right><Qty n={x.defect} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>Движения и пересчётов по этому товару ещё не было</Empty>}
      </Card>
    </>
  );
}
