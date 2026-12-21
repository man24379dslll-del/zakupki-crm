import { asc } from "drizzle-orm";
import { db, schema } from "@/db";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { loadContacts } from "@/lib/services/invoices";
import { ActionForm, SubmitButton } from "@/components/client";
import { Badge, Card, Empty, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { importTemplateAction, saveContactAction } from "../invoice-actions";
import { TestBadge } from "../parts";

export const metadata = { title: "Кому и от кого" };

type Contact = Awaited<ReturnType<typeof loadContacts>>[number];

function Fields({ c, warehouses }: { c?: Contact; warehouses: { value: string; label: string }[] }) {
  return (
    <ActionForm action={saveContactAction} resetOnOk={!c} className="grid grid-cols-1 gap-3 lg:grid-cols-4">
      {c && <input type="hidden" name="id" value={c.id} />}
      <Field label="Название" required>
        <Input name="name" required defaultValue={c?.name} />
      </Field>
      <Field label="Склад в остатках" hint="Накладная по заявке подставит эту запись сама">
        <Select searchable name="warehouseId" placeholder="Не связан" defaultValue={c?.warehouseId ?? ""} options={warehouses} />
      </Field>
      <Field label="Как печатать в накладной" required className="lg:col-span-2">
        <Textarea name="details" required rows={2} defaultValue={c?.details} placeholder="Название / адрес / ФИО (паспорт), тел." />
      </Field>
      <div className="flex items-center gap-4 lg:col-span-4">
        <SubmitButton size="sm" variant={c ? "secondary" : "primary"}>
          {c ? "Сохранить" : "Добавить"}
        </SubmitButton>
        {c && (
          <label className="flex items-center gap-1.5 text-sm text-slate-700">
            <input type="checkbox" name="active" value="1" defaultChecked={c.isActive} /> Предлагать в накладных
          </label>
        )}
      </div>
    </ActionForm>
  );
}

export default async function ContactsPage() {
  await requirePagePerm(PERMS.stockEdit);
  const [list, wh] = await Promise.all([loadContacts(), db.select({ value: schema.stockWarehouses.id, label: schema.stockWarehouses.shortName }).from(schema.stockWarehouses).orderBy(asc(schema.stockWarehouses.shortName))]);
  const sorted = [...list].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  return (
    <>
      <PageHeader
        help="stock-contacts"
        title={
          <>
            Кому и от кого
            <TestBadge />
          </>
        }
        subtitle="Отправители и получатели для накладных. Здесь паспортные данные, поэтому раздел закрыт для тех, кто может только смотреть остатки"
      />
      <Card title="Заполнить из шаблона накладной" className="mb-4">
        <ActionForm action={importTemplateAction} resetOnOk className="text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <input type="file" name="file" required accept=".xlsx" aria-label="Файл шаблона" className="max-w-full text-sm" />
            <SubmitButton size="sm">Загрузить</SubmitButton>
            <span className="text-xs text-slate-500">Возьмёт получателей с листа «Контрагенты», а коробки и сроки годности — из таблицы, где они ещё не указаны</span>
          </div>
        </ActionForm>
      </Card>
      <Card title="Добавить вручную" className="mb-4">
        <Fields warehouses={wh} />
      </Card>
      <Card title={`Список${list.length ? `: ${list.length}` : ""}`} pad={false}>
        {!sorted.length && <Empty>Пока пусто. Загрузите шаблон или добавьте запись вручную.</Empty>}
        {sorted.map((c) => (
          <details key={c.id} className="border-b border-slate-100 last:border-0">
            <summary className="cursor-pointer px-4 py-2.5 text-sm hover:bg-slate-50">
              <span className="ml-1 mr-3 inline-block min-w-56 font-medium text-slate-900">{c.name}</span>
              {c.warehouse ? <Badge tone="green">склад {c.warehouse}</Badge> : <Badge>склад не указан</Badge>}
              {!c.isActive && (
                <span className="ml-2">
                  <Badge tone="amber">скрыт</Badge>
                </span>
              )}
            </summary>
            <div className="bg-slate-50/60 px-4 py-3">
              <Fields c={c} warehouses={wh} />
            </div>
          </details>
        ))}
      </Card>
    </>
  );
}
