import { desc, eq, isNull } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDateTime } from "@/lib/format";
import { loadNorms } from "@/lib/services/stock";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { Badge, Card, Empty, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { deleteSnapshotAction, saveNormsAction, saveWarehousesAction } from "../actions";
import { cellClass, NoReport, TestBadge, weeksInput } from "../parts";

export const metadata = { title: "Нормы и склады" };

export default async function StockNormsPage() {
  const u = await requirePagePerm(PERMS.stockView);
  const edit = can(u, PERMS.stockEdit);
  const [norms, all, snaps] = await Promise.all([
    loadNorms(),
    db.select().from(schema.stockWarehouses),
    db
      .select({ id: schema.stockSnapshots.id, fileName: schema.stockSnapshots.fileName, createdAt: schema.stockSnapshots.createdAt, by: schema.users.name })
      .from(schema.stockSnapshots)
      .leftJoin(schema.users, eq(schema.users.id, schema.stockSnapshots.createdById))
      .where(isNull(schema.stockSnapshots.deletedAt))
      .orderBy(desc(schema.stockSnapshots.createdAt))
      .limit(20),
  ]);
  const order = { RC: 0, HUB: 1, STORE: 2 };
  const list = [...all].sort((a, b) => order[a.kind] - order[b.kind] || a.shortName.localeCompare(b.shortName, "ru"));
  const hubs = list.filter((w) => w.kind === "HUB" && !w.isIgnored);
  return (
    <>
      <PageHeader
        help="stock-norms"
        title={
          <>
            Нормы и склады
            <TestBadge />
          </>
        }
        subtitle="Заявки пересчитываются сразу после сохранения"
      />
      <Card title="Общие нормы, в неделях продаж" className="mb-4">
        <ActionForm action={saveNormsAction}>
          <fieldset disabled={!edit} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Склады: заявка, если запаса меньше">
              <Input name="storeMin" defaultValue={weeksInput(norms.store.min)} inputMode="decimal" required />
            </Field>
            <Field label="Склады: довозить до">
              <Input name="storeTarget" defaultValue={weeksInput(norms.store.target)} inputMode="decimal" required />
            </Field>
            <Field label="Закупка: если запаса РЦ меньше" hint="Берётся расход всех складов">
              <Input name="buyMin" defaultValue={weeksInput(norms.buy.min)} inputMode="decimal" required />
            </Field>
            <Field label="Закупка: закупать до">
              <Input name="buyTarget" defaultValue={weeksInput(norms.buy.target)} inputMode="decimal" required />
            </Field>
          </fieldset>
          {edit && (
            <div className="mt-4">
              <SubmitButton>Сохранить нормы</SubmitButton>
            </div>
          )}
        </ActionForm>
      </Card>
      <Card title="Склады: кто кого снабжает" pad={false} className="mb-4">
        {!list.length ? (
          <NoReport />
        ) : (
          <ActionForm action={saveWarehousesAction} className="pb-3">
            <Table>
              <thead>
                <tr>
                  <Th>Склад</Th>
                  <Th>Откуда снабжается</Th>
                  <Th right>Заявка, если меньше, нед.</Th>
                  <Th right>Довозить до, нед.</Th>
                </tr>
              </thead>
              <tbody>
                {list.map((w) => (
                  <tr key={w.id} className="hover:bg-slate-50">
                    <Td className={w.kind === "STORE" ? "" : "font-medium"}>{w.shortName}</Td>
                    <Td>
                      <select
                        name={`from_${w.id}`}
                        defaultValue={w.isIgnored ? "SKIP" : w.kind === "STORE" ? (w.parentId ?? "DIRECT") : w.kind}
                        disabled={!edit}
                        aria-label={`Откуда снабжается: ${w.shortName}`}
                        className="w-60 rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm disabled:bg-slate-50"
                      >
                        <option value="RC">Это РЦ</option>
                        <option value="HUB">Это ХАБ (получает с РЦ)</option>
                        <option value="DIRECT">Напрямую с РЦ</option>
                        {hubs
                          .filter((h) => h.id !== w.id)
                          .map((h) => (
                            <option key={h.id} value={h.id}>
                              ХАБ {h.shortName}
                            </option>
                          ))}
                        <option value="SKIP">Не учитывать</option>
                      </select>
                    </Td>
                    <Td right>
                      <input name={`min_${w.id}`} defaultValue={weeksInput(w.minWeeks)} placeholder="общая" disabled={!edit} inputMode="decimal" aria-label={`Заявка, если меньше: ${w.shortName}`} className={cellClass} />
                    </Td>
                    <Td right>
                      <input name={`target_${w.id}`} defaultValue={weeksInput(w.targetWeeks)} placeholder="общая" disabled={!edit} inputMode="decimal" aria-label={`Довозить до: ${w.shortName}`} className={cellClass} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            {edit && (
              <div className="sticky bottom-0 border-t border-slate-200 bg-white px-4 py-3">
                <SubmitButton>Сохранить склады</SubmitButton>
              </div>
            )}
          </ActionForm>
        )}
      </Card>
      <Card title="Загруженные отчёты" pad={false}>
        {snaps.length ? (
          <Table>
            <tbody>
              {snaps.map((x, i) => (
                <tr key={x.id}>
                  <Td>
                    <span className="mr-2">{fmtDateTime(x.createdAt)}</span>
                    {i === 0 && <Badge tone="green">действует</Badge>}
                  </Td>
                  <Td>{x.fileName ?? "—"}</Td>
                  <Td>{x.by ?? "—"}</Td>
                  <Td right>
                    {edit && (
                      <ConfirmButton action={deleteSnapshotAction} question={i === 0 && snaps.length > 1 ? "Удалить? Расчёт вернётся к предыдущему отчёту" : "Удалить отчёт?"} hidden={{ id: x.id }}>
                        Удалить
                      </ConfirmButton>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <Empty>Пока ничего не загружено</Empty>
        )}
      </Card>
    </>
  );
}
