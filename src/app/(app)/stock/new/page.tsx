import { and, desc, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { can, canReviewGoods, PERMS } from "@/lib/permissions";
import { fmtDate, fmtDateTime, fmtQty } from "@/lib/format";
import { isSimilar } from "@/lib/normalize";
import { newGoods } from "@/lib/services/stock";
import { opt, selectOptions } from "@/lib/services/refs";
import { looksPrinted } from "@/lib/stock/new-goods";
import type { Changes } from "@/lib/audit";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Empty, Field, Input, PageHeader, Select } from "@/components/ui";
import { TestBadge } from "../parts";
import { confirmNewGoodAction } from "./actions";

export const metadata = { title: "Новые товары" };

export default async function NewGoodsPage() {
  const u = await requirePagePerm(PERMS.stockView);
  const review = canReviewGoods(u);
  const L = schema.activityLogs;
  const [list, refs, done] = await Promise.all([
    newGoods(),
    review ? selectOptions() : null,
    db.select({ id: L.id, at: L.createdAt, summary: L.summary, changes: L.changes, by: schema.users.name }).from(L).leftJoin(schema.users, eq(schema.users.id, L.userId)).where(and(eq(L.entityType, "stock"), eq(L.action, "confirm"))).orderBy(desc(L.createdAt)).limit(10),
  ]);
  const create = can(u, PERMS.productsEdit);
  const first = [...(create ? [{ value: "new", label: "Создать новый товар" }] : []), { value: "none", label: "Не добавлять в «Закупки»" }];
  return (
    <>
      <PageHeader help="stock-new" title={<>Новые товары<TestBadge /></>} subtitle="Появились в СРМ и ждут проверки. До подтверждения видны в остатках, но в заявки не попадают" />
      {!review && list.length > 0 && <div className="mb-4"><Alert>Подтверждает новые товары руководитель.</Alert></div>}
      {!list.length && <Card><Empty>Новых товаров нет. Когда в СРМ заведут товар, он появится здесь, а руководителю придёт уведомление.</Empty></Card>}
      <div className="space-y-4">
        {list.map((p) => {
          const similar = refs?.products.filter((x) => x.id !== p.product_id && isSimilar(x.name, p.name)).slice(0, 4) ?? [];
          const printed = p.ignored || looksPrinted(p.name);
          const linked = refs?.products.some((x) => x.id === p.product_id) ? p.product_id! : null;
          // есть похожий — выбирает человек: иначе в «Закупках» появится дубль
          const start = linked ?? (similar.length ? "" : printed || !create ? "none" : "new");
          return (
            <Card key={p.id} title={p.name}>
              <p className="mb-3 text-sm text-slate-600">
                Появился {fmtDate(p.created_at)}.{" "}
                {p.stores ? `На складах ${fmtQty(p.qty)} шт., складов: ${p.stores}.` : "На складах пока нет."}
                {p.transit > 0 && ` Едет ${fmtQty(p.transit)} шт.`}
              </p>
              {refs && (
                <ActionForm action={confirmNewGoodAction}>
                  <input type="hidden" name="id" value={p.id} />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                    <Field label="В «Закупках»" required className="sm:col-span-2" hint={linked ? "Товар с таким же названием уже есть" : similar.length ? `Похожие уже есть: ${similar.map((s) => `«${s.name}»`).join(", ")}` : undefined}>
                      <Select searchable name="purchase" defaultValue={start} placeholder="Выберите" options={[...first, ...opt(refs.products)]} />
                    </Field>
                    <Field label="В коробке, шт."><Input name="box" inputMode="numeric" defaultValue={p.box ?? ""} /></Field>
                    <Field label="Срок годности"><Input name="shelf" maxLength={40} defaultValue={p.shelf ?? ""} placeholder="24 мес." /></Field>
                  </div>
                  <div className="my-3 flex flex-col gap-2 text-sm text-slate-700">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" name="use" value="1" defaultChecked={!printed} /> Учитывать в заявках и закупке{printed && <span className="text-slate-500">— похоже на печатную продукцию, обычно её не считают</span>}
                    </label>
                    {can(u, PERMS.whGoods) && (
                      <label className="flex items-center gap-2">
                        <input type="checkbox" name="warehouse" value="1" /> Добавить в модуль «Склады» (Балашиха)
                      </label>
                    )}
                  </div>
                  <SubmitButton>Подтвердить</SubmitButton>
                </ActionForm>
              )}
            </Card>
          );
        })}
      </div>
      {done.length > 0 && (
        <Card title="Недавно подтверждены" className="mt-4">
          <ul className="space-y-2 text-sm">
            {done.map((d) => (
              <li key={d.id}>
                <div className="text-slate-900">{d.summary.replace(/^Остатки: подтверждён новый товар /, "")}</div>
                <div className="text-xs text-slate-500">
                  {[fmtDateTime(d.at), d.by, ...Object.entries((d.changes ?? {}) as Changes).map(([k, [, v]]) => `${k}: ${v}`)].filter(Boolean).join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
