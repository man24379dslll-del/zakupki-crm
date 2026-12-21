import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtQty } from "@/lib/format";
import { opt, selectOptions } from "@/lib/services/refs";
import { loadStock } from "@/lib/services/stock";
import { have, pickNorm, shortage, weeksLeft } from "@/lib/stock/calc";
import { ActionForm, SubmitButton } from "@/components/client";
import { Card, DL, Field, PageHeader, Select, Table, Td, Th } from "@/components/ui";
import { linkProductAction } from "../../actions";
import { reportInfo, wk, Weeks } from "../../parts";

export const metadata = { title: "Остатки товара" };

export default async function StockProductPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePagePerm(PERMS.stockView);
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [d, [sp]] = await Promise.all([loadStock(), db.select().from(schema.stockProducts).where(eq(schema.stockProducts.id, id))]);
  if (!d || !sp) notFound();
  const p = d.products.find((x) => x.id === id);
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const total = d.plan.products.find((x) => x.productId === id);
  const rows = d.rows
    .filter((r) => r.productId === id)
    .map((r) => ({ ...r, w: W.get(r.warehouseId)!, weeks: weeksLeft(have(r), r.avgDaily), norm: pickNorm(d.norms.store, W.get(r.warehouseId), p) }))
    .sort((a, b) => Number(b.w.kind === "RC") - Number(a.w.kind === "RC") || (a.weeks ?? 1e9) - (b.weeks ?? 1e9));
  const refs = can(u, PERMS.stockEdit) ? await selectOptions() : null;
  return (
    <>
      <PageHeader help="stock-view" title={sp.name} back={{ href: "/stock?tab=products", label: "Остатки по товарам" }} subtitle={reportInfo(d)} />
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Сводка">
          <DL
            items={[
              ["На РЦ", `${fmtQty(total?.rcStock ?? 0)} шт.`],
              ["Расход всех складов", total?.avgDaily ? `${fmtQty(Math.round(total.avgDaily * 7))} шт. в неделю` : "нет продаж"],
              ["К отправке с РЦ", `${fmtQty(total?.shipped ?? 0)} шт. (нужно ${fmtQty(total?.need ?? 0)})`],
              ["Останется на РЦ", `${fmtQty(total?.rcLeft ?? 0)} шт.`],
              ["Заказано у поставщиков", p?.linked ? `${fmtQty(p.ordered)} шт.` : "нет связи с «Закупками»"],
              ["Запаса РЦ хватит на", total?.weeks == null ? "—" : `${wk(total.weeks)} нед.`],
              ["Закупить", total?.buy ? `${fmtQty(total.buy)} шт.` : "не нужно"],
              ["В коробке", sp.boxQty ? `${sp.boxQty} шт.` : "не указано"],
            ]}
          />
        </Card>
        {refs && (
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
                <Th right>Едет</Th>
                <Th right>Расход в день</Th>
                <Th right>Хватит на</Th>
                <Th right>Не хватает до нормы</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const need = r.w.kind === "RC" ? 0 : shortage(have(r), r.avgDaily, r.norm);
                return (
                  <tr key={r.warehouseId} className="hover:bg-slate-50">
                    <Td>
                      <Link href={`/stock/w/${r.warehouseId}`} className="text-brand-700 hover:underline">
                        {r.w.kind === "HUB" ? `ХАБ ${r.w.name}` : r.w.name}
                      </Link>
                    </Td>
                    <Td right className={r.qty < 0 ? "text-rose-600" : undefined}>
                      {fmtQty(r.qty)}
                    </Td>
                    <Td right>{r.inTransit ? fmtQty(r.inTransit) : "—"}</Td>
                    <Td right>{r.avgDaily ? r.avgDaily.toLocaleString("ru-RU", { maximumFractionDigits: 1 }) : "—"}</Td>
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
