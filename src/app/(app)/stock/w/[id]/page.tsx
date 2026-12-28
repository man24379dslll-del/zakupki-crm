import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtQty, today } from "@/lib/format";
import { loadMovement, loadStock, loadStockAt, type Movement, type StockData } from "@/lib/services/stock";
import { StockApiError } from "@/lib/stock/api";
import { parseView, viewTitle, withView } from "@/lib/stock/view";
import { qp, type SP } from "@/components/list";
import { have, pickNorm, shortage, weeksLeft } from "@/lib/stock/calc";
import { Alert, Card, LinkButton, PageHeader, Table, Td, Th } from "@/components/ui";
import { NewBadge, reportInfo, Weeks } from "../../parts";
import { DateBar, emptyMove, MoveHint, MoveTable } from "../../views";

export const metadata = { title: "Остатки на складе" };

export default async function StockWarehousePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.stockView);
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { view, error } = parseView({ date: qp(sp, "date"), from: qp(sp, "from"), to: qp(sp, "to") }, today());
  let problem: string | null = null;
  let d: StockData | null = null;
  let mv: Movement | null = null;
  try {
    if (view.mode === "period") mv = await loadMovement(view.from, view.to);
    else d = view.mode === "date" ? await loadStockAt(view.date) : await loadStock();
  } catch (e) {
    if (!(e instanceof StockApiError)) throw e;
    problem = e.message;
  }
  const base = await loadStock();
  const w = (d ?? mv ?? base)?.warehouses.find((x) => x.id === id);
  if (!w) notFound();
  const all = (d ?? mv ?? base)!.warehouses;
  const parent0 = w.kind === "STORE" ? all.find((x) => x.id === w.parentId && x.kind === "HUB") : undefined;
  const where = w.kind === "RC" ? "Центральный склад" : parent0 ? `Снабжает ХАБ ${parent0.name}` : "Снабжается с РЦ";
  const head = (subtitle: string, actions?: React.ReactNode) => (
    <>
      <PageHeader
        help={view.mode === "now" ? "stock-view" : "stock-dates"}
        title={w.kind === "HUB" ? `ХАБ ${w.name}` : w.name}
        back={{ href: withView("/stock", view), label: "Остатки" }}
        subtitle={subtitle}
        actions={actions}
      />
      <DateBar view={view} base={`/stock/w/${id}`} error={error} />
      {problem && (
        <div className="mb-4">
          <Alert tone="red">Не удалось получить данные из СРМ: {problem}</Alert>
        </div>
      )}
    </>
  );
  if (mv) {
    const P = new Map(mv.products.map((p) => [p.id, p]));
    const rows = mv.rows.filter((r) => r.warehouseId === id).sort((a, b) => P.get(a.productId)!.name.localeCompare(P.get(b.productId)!.name, "ru"));
    return (
      <>
        {head(`${where} · движение ${viewTitle(view)}`)}
        <Card pad={false}>
          <MoveTable
            first="Товар"
            rows={rows.map((r) => ({
              key: r.productId,
              v: { ...emptyMove(), ...r },
              label: (
                <Link href={withView(`/stock/p/${r.productId}`, view)} className="text-brand-700 hover:underline">
                  {P.get(r.productId)!.name}
                </Link>
              ),
            }))}
          />
        </Card>
        <MoveHint />
      </>
    );
  }
  if (!d) return head(where);
  const now = view.mode === "now";
  const isRc = w.kind === "RC";
  const P = new Map(d.products.map((p) => [p.id, p]));
  const parent = w.kind === "STORE" ? d.warehouses.find((x) => x.id === w.parentId && x.kind === "HUB") : undefined;
  const rows = d.rows
    .filter((r) => r.warehouseId === id)
    .map((r) => ({
      ...r,
      p: P.get(r.productId)!,
      weeks: weeksLeft(have(r), r.avgDaily),
      norm: pickNorm(d.norms.store, w, P.get(r.productId)),
    }))
    .sort((a, b) => (a.weeks ?? 1e9) - (b.weeks ?? 1e9) || a.p.name.localeCompare(b.p.name, "ru"));
  return (
    <>
      {head(
        `${where} · ${reportInfo(d)}`,
        now && !isRc && (
          <LinkButton href={parent ? `/stock/requests?tab=hub&to=${w.id}` : `/stock/requests?to=${w.id}`} size="sm">
            {parent ? `Заявка с ХАБа ${parent.name}` : "Заявка с РЦ"}
          </LinkButton>
        ),
      )}
      <Card pad={false}>
        <Table>
          <thead>
            <tr>
              <Th>Товар</Th>
              <Th right>Остаток</Th>
              {now && <Th right>Едет</Th>}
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
              const need = r.p.isNew ? 0 : shortage(have(r), r.avgDaily, r.norm);
              return (
                <tr key={r.productId} className="hover:bg-slate-50">
                  <Td>
                    <Link href={withView(`/stock/p/${r.productId}`, view)} className="text-brand-700 hover:underline">
                      {r.p.name}
                    </Link>
                    {r.p.isNew && <NewBadge />}
                  </Td>
                  <Td right className={r.qty < 0 ? "text-rose-600" : undefined}>
                    {fmtQty(r.qty)}
                  </Td>
                  {now && <Td right>{r.inTransit ? fmtQty(r.inTransit) : "—"}</Td>}
                  {!isRc && (
                    <>
                      <Td right>
                        {r.avgDaily
                          ? r.avgDaily.toLocaleString("ru-RU", {
                              maximumFractionDigits: 1,
                            })
                          : "—"}
                      </Td>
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
