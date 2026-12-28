import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { ActionForm, SubmitButton } from "@/components/client";
import { Card, Empty, PageHeader, Table, Td, Th } from "@/components/ui";
import { FilterBar, FSelect, qp, SearchInput, type SP } from "@/components/list";
import { saveStockProductsAction } from "../actions";
import { cellClass, NewBadge, NoReport, TestBadge, weeksInput } from "../parts";

export const metadata = { title: "Товары и коробки" };

export default async function StockProductsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePagePerm(PERMS.stockView);
  const sp = await searchParams;
  const edit = can(u, PERMS.stockEdit);
  const all = await db.select().from(schema.stockProducts).orderBy(asc(schema.stockProducts.isIgnored), asc(schema.stockProducts.name));
  const q = qp(sp, "q").toLowerCase().trim();
  const show = qp(sp, "show");
  const list = all.filter((p) => (!q || p.name.toLowerCase().includes(q)) && (show === "nobox" ? !p.boxQty && !p.isIgnored : show === "nolink" ? !p.productId && !p.isIgnored : true));
  return (
    <>
      <PageHeader
        help="stock-products"
        title={
          <>
            Товары и коробки
            <TestBadge />
          </>
        }
        subtitle="Заявки округляются до целых коробок. Свою норму указывайте, только если товару не подходит общая"
      />
      <FilterBar base="/stock/products" sp={sp}>
        <SearchInput sp={sp} placeholder="Название товара" />
        <FSelect name="show" sp={sp} placeholder="Все товары" options={[{ value: "nobox", label: "Не указана коробка" }, { value: "nolink", label: "Нет связи с «Закупками»" }]} />
      </FilterBar>
      <Card pad={false}>
        {!all.length ? (
          <NoReport />
        ) : !list.length ? (
          <Empty>Ничего не найдено</Empty>
        ) : (
          <ActionForm key={`${q}|${show}`} action={saveStockProductsAction} className="pb-3">
            <Table>
              <thead>
                <tr>
                  <Th>Товар</Th>
                  <Th>В «Закупках»</Th>
                  <Th right>В коробке, шт.</Th>
                  <Th>Срок годности</Th>
                  <Th right>Заявка, если меньше, нед.</Th>
                  <Th right>Довозить до, нед.</Th>
                  <Th>Учитывать</Th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <Td>
                      <input type="hidden" name="row" value={p.id} />
                      <Link href={`/stock/p/${p.id}`} className="text-brand-700 hover:underline">
                        {p.name}
                      </Link>
                      {p.isNew && <NewBadge />}
                    </Td>
                    <Td className="text-xs">{p.productId ? <span className="text-emerald-700">связан</span> : <span className="text-slate-400">нет</span>}</Td>
                    <Td right>
                      <input name={`box_${p.id}`} defaultValue={p.boxQty ?? ""} disabled={!edit} inputMode="numeric" aria-label={`В коробке: ${p.name}`} className={cellClass} />
                    </Td>
                    <Td>
                      <input name={`shelf_${p.id}`} defaultValue={p.shelfLife ?? ""} disabled={!edit} maxLength={40} aria-label={`Срок годности: ${p.name}`} className={cellClass.replace("text-right", "")} />
                    </Td>
                    <Td right>
                      <input name={`min_${p.id}`} defaultValue={weeksInput(p.minWeeks)} disabled={!edit} placeholder="общая" inputMode="decimal" aria-label={`Заявка, если меньше: ${p.name}`} className={cellClass} />
                    </Td>
                    <Td right>
                      <input name={`target_${p.id}`} defaultValue={weeksInput(p.targetWeeks)} disabled={!edit} placeholder="общая" inputMode="decimal" aria-label={`Довозить до: ${p.name}`} className={cellClass} />
                    </Td>
                    <Td>
                      <input type="checkbox" name={`use_${p.id}`} value="1" defaultChecked={!p.isIgnored} disabled={!edit} aria-label={`Учитывать остатки: ${p.name}`} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {edit && (
              <div className="sticky bottom-0 border-t border-slate-200 bg-white px-4 py-3">
                <SubmitButton>Сохранить</SubmitButton>
              </div>
            )}
          </ActionForm>
        )}
      </Card>
    </>
  );
}
