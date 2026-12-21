import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtQty } from "@/lib/format";
import { loadStock } from "@/lib/services/stock";
import { have, pickNorm, shortage, weeksLeft } from "@/lib/stock/calc";
import { Card, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { reportInfo, Weeks } from "../../parts";

export const metadata = { title: "Остатки на складе" };

export default async function StockWarehousePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePerm(PERMS.stockView);
  const { id } = await params;
  const d = await loadStock();
  const w = d?.warehouses.find((x) => x.id === id);
  if (!d || !w) notFound();
  const isRc = w.kind === "RC";
  const P = new Map(d.products.map((p) => [p.id, p]));
  const parent = w.kind === "STORE" ? d.warehouses.find((x) => x.id === w.parentId && x.kind === "HUB") : undefined;
  const rows = d.rows
    .filter((r) => r.warehouseId === id)
    .map((r) => ({ ...r, p: P.get(r.productId)!, weeks: weeksLeft(have(r), r.avgDaily), norm: pickNorm(d.norms.store, w, P.get(r.productId)) }))
    .sort((a, b) => (a.weeks ?? 1e9) - (b.weeks ?? 1e9) || a.p.name.localeCompare(b.p.name, "ru"));
  return (
    <>
      <PageHeader
        help="stock-view"
        title={w.kind === "HUB" ? `ХАБ ${w.name}` : w.name}
        back={{ href: "/stock", label: "Остатки" }}
        subtitle={`${isRc ? "Центральный склад" : parent ? `Снабжает ХАБ ${parent.name}` : "Снабжается с РЦ"} · ${reportInfo(d)}`}
        actions={
          !isRc && (
            <LinkButton href={parent ? `/stock/requests?tab=hub&to=${w.id}` : `/stock/requests?to=${w.id}`} size="sm">
              {parent ? `Заявка с ХАБа ${parent.name}` : "Заявка с РЦ"}
            </LinkButton>
          )
        }
      />
      <Card pad={false}>
        <Table>
          <thead>
            <tr>
              <Th>Товар</Th>
              <Th right>Остаток</Th>
              <Th right>Едет</Th>
              <Th right>Упаковано</Th>
              {!isRc && (
                <>
                  <Th right>Расход в день</Th>
                  <Th right>Хватит на</Th>
                  <Th right>Не хватает до нормы</Th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const need = shortage(have(r), r.avgDaily, r.norm);
              return (
                <tr key={r.productId} className="hover:bg-slate-50">
                  <Td>
                    <Link href={`/stock/p/${r.productId}`} className="text-brand-700 hover:underline">
                      {r.p.name}
                    </Link>
                  </Td>
                  <Td right className={r.qty < 0 ? "text-rose-600" : undefined}>
                    {fmtQty(r.qty)}
                  </Td>
                  <Td right>{r.inTransit ? fmtQty(r.inTransit) : "—"}</Td>
                  <Td right>{r.packed ? fmtQty(r.packed) : "—"}</Td>
                  {!isRc && (
                    <>
                      <Td right>{r.avgDaily ? r.avgDaily.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) : "—"}</Td>
                      <Td right>
                        <Weeks value={r.weeks} min={r.norm.min} />
                      </Td>
                      <Td right>{need ? <b className="text-slate-900">{fmtQty(need)}</b> : "—"}</Td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
