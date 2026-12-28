import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtQty, today } from "@/lib/format";
import { opt, selectOptions } from "@/lib/services/refs";
import { loadMovement, loadStock, loadStockAt, type Movement, type StockData } from "@/lib/services/stock";
import { StockApiError } from "@/lib/stock/api";
import { warehouseGroups } from "@/lib/stock/matrix";
import { parseView, viewTitle, withView } from "@/lib/stock/view";
import { qp, type SP } from "@/components/list";
import { have, pickNorm, shortage, weeksLeft } from "@/lib/stock/calc";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, DL, Field, PageHeader, Select, Table, Td, Th } from "@/components/ui";
import { linkProductAction } from "../../actions";
import { reportInfo, wk, Weeks } from "../../parts";
import { DateBar, emptyMove, MoveHint, MoveTable } from "../../views";

export const metadata = { title: "Остатки товара" };

export default async function StockProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const u = await requirePagePerm(PERMS.stockView);
  const [{ id }, sq] = await Promise.all([params, searchParams]);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { view, error } = parseView({ date: qp(sq, "date"), from: qp(sq, "from"), to: qp(sq, "to") }, today());
  const [sp] = await db.select().from(schema.stockProducts).where(eq(schema.stockProducts.id, id));
  if (!sp) notFound();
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
  const now = view.mode === "now";
  const head = (subtitle: string) => (
    <>
      <PageHeader
        help={now ? "stock-view" : "stock-dates"}
        title={sp.name}
        back={{
          href: withView("/stock?tab=products", view),
          label: "Остатки по товарам",
        }}
        subtitle={subtitle}
      />
      <DateBar view={view} base={`/stock/p/${id}`} error={error} />
      {sp.isNew && (
        <div className="mb-4">
          <Alert>
            Новый товар из СРМ, руководитель его ещё не подтвердил: в заявки не входит.{" "}
            <Link href="/stock/new" className="font-medium underline">
              Открыть новые товары
            </Link>
          </Alert>
        </div>
      )}
      {problem && (
        <div className="mb-4">
          <Alert tone="red">Не удалось получить данные из СРМ: {problem}</Alert>
        </div>
      )}
    </>
  );
  if (mv) {
    const rows = new Map(mv.rows.filter((r) => r.productId === id).map((r) => [r.warehouseId, r]));
    return (
      <>
        {head(`Движение ${viewTitle(view)}, по данным СРМ`)}
        <Card title="По складам" pad={false}>
          <MoveTable
            first="Склад"
            rows={warehouseGroups(mv.warehouses).flatMap((g) => {
              const list = g.cols.filter((w) => rows.has(w.id));
              return list.length
                ? [
                    { key: `g-${g.title}`, group: g.title },
                    ...list.map((w) => ({
                      key: w.id,
                      indent: w.kind === "STORE",
                      v: { ...emptyMove(), ...rows.get(w.id)! },
                      label: (
                        <Link href={withView(`/stock/w/${w.id}`, view)} className="text-brand-700 hover:underline">
                          {w.kind === "HUB" ? `ХАБ ${w.name}` : w.name}
                        </Link>
                      ),
                    })),
                  ]
                : [];
            })}
          />
        </Card>
        <MoveHint />
      </>
    );
  }
  if (!d) return head("");
  const p = d.products.find((x) => x.id === id);
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const total = d.plan.products.find((x) => x.productId === id);
  const rows = d.rows
    .filter((r) => r.productId === id)
    .map((r) => ({
      ...r,
      w: W.get(r.warehouseId)!,
      weeks: weeksLeft(have(r), r.avgDaily),
      norm: pickNorm(d.norms.store, W.get(r.warehouseId), p),
    }))
    .sort((a, b) => Number(b.w.kind === "RC") - Number(a.w.kind === "RC") || (a.weeks ?? 1e9) - (b.weeks ?? 1e9));
  const refs = can(u, PERMS.stockEdit) ? await selectOptions() : null;
  return (
    <>
      {head(reportInfo(d))}
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {now && (
          <Card title="Сводка">
            <DL
              items={[
                ["На РЦ", `${fmtQty(total?.rcStock ?? 0)} шт.`],
                ["Расход всех складов", total?.avgDaily ? `${fmtQty(Math.round(total.avgDaily * 7))} шт. в неделю` : "нет продаж"],
                ["К отправке с РЦ", `${fmtQty(total?.shipped ?? 0)} шт. (нужно ${fmtQty(total?.need ?? 0)})`],
                ["Останется на РЦ", `${fmtQty(total?.rcLeft ?? 0)} шт.${total?.held ? `, из них оставлено для складов ${fmtQty(total.held)}` : ""}`],
                ...(total && total.evenWeeks !== null ? ([["Товара мало, поделён", `всем хватит на ${wk(total.evenWeeks)} нед.`]] as [string, string][]) : []),
                ["Заказано у поставщиков", p?.linked ? `${fmtQty(p.ordered)} шт.` : "нет связи с «Закупками»"],
                ["Запаса РЦ хватит на", total?.weeks == null ? "—" : `${wk(total.weeks)} нед.`],
                ["Закупить", total?.buy ? `${fmtQty(total.buy)} шт.` : "не нужно"],
                ["В коробке", sp.boxQty ? `${sp.boxQty} шт.` : "не указано"],
              ]}
            />
          </Card>
        )}
        {refs && !sp.isNew && (
          <Card title="Тот же товар в «Закупках»">
            <ActionForm action={linkProductAction} className="space-y-3">
              <input type="hidden" name="id" value={id} />
              <Field label="Товар" hint="По этой связи программа учитывает, что уже заказано у поставщиков и ещё не приехало">
                <Select searchable name="productId" defaultValue={sp.productId ?? ""} placeholder="Не связан" options={opt(refs.products)} />
              </Field>
              <SubmitButton size="sm">Сохранить</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
      {sp.isIgnored ? (
        <Card>
          <p className="text-sm text-slate-600">Остатки по этому товару не ведутся, в заявки он не попадает. Включить учёт можно в «Товары и коробки».</p>
        </Card>
      ) : (
        <Card title="По складам" pad={false}>
          <Table>
            <thead>
              <tr>
                <Th>Склад</Th>
                <Th right>Остаток</Th>
                {now && <Th right>Едет</Th>}
                <Th right>Расход в день</Th>
                <Th right>Хватит на</Th>
                <Th right>Не хватает до нормы</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const need = r.w.kind === "RC" || sp.isNew ? 0 : shortage(have(r), r.avgDaily, r.norm);
                return (
                  <tr key={r.warehouseId} className="hover:bg-slate-50">
                    <Td>
                      <Link href={withView(`/stock/w/${r.warehouseId}`, view)} className="text-brand-700 hover:underline">
                        {r.w.kind === "HUB" ? `ХАБ ${r.w.name}` : r.w.name}
                      </Link>
                    </Td>
                    <Td right className={r.qty < 0 ? "text-rose-600" : undefined}>
                      {fmtQty(r.qty)}
                    </Td>
                    {now && <Td right>{r.inTransit ? fmtQty(r.inTransit) : "—"}</Td>}
                    <Td right>
                      {r.avgDaily
                        ? r.avgDaily.toLocaleString("ru-RU", {
                            maximumFractionDigits: 1,
                          })
                        : "—"}
                    </Td>
                    <Td right>{r.w.kind === "RC" ? "—" : <Weeks value={r.weeks} min={r.norm.min} />}</Td>
                    <Td right>{need ? <b className="text-slate-900">{fmtQty(need)}</b> : "—"}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
    </>
  );
}
