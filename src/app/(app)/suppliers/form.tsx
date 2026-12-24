import { Field, Input, Select, Textarea } from "@/components/ui";
import { SUPPLIER_STATUS_LABEL } from "@/lib/format";

/** Договор в форме нового поставщика: только реквизиты и файлы, условия — потом на странице договора */
export function ContractFields() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="№ договора">
        <Input name="contractNumber" placeholder="например, 15/2025" />
      </Field>
      <Field label="Дата договора">
        <Input name="contractDate" type="date" />
      </Field>
      <Field label="Действует до" hint="Пусто — бессрочный. За 30 дней до окончания придёт напоминание">
        <Input name="contractUntil" type="date" />
      </Field>
      <Field label="Файлы: Word и подписанный скан">
        <input type="file" name="contractFile" multiple className="text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm" />
      </Field>
      <Field label="Примечание" className="sm:col-span-2 lg:col-span-4" hint="Товар, график и оплату можно внести потом: «Договоры» → договор → «Изменить»">
        <Input name="contractNote" placeholder="особенности договора" />
      </Field>
    </div>
  );
}

type S = Partial<Record<"name" | "legalName" | "inn" | "contactPerson" | "phone" | "email" | "address" | "bankDetails" | "activity" | "comment" | "status" | "startedAt", string | null>>;

export function SupplierFields({ s = {} }: { s?: S }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <Field label="Название компании" required>
        <Input name="name" defaultValue={s.name ?? ""} required />
      </Field>
      <Field label="Юридическое лицо (полное наименование)">
        <Input name="legalName" defaultValue={s.legalName ?? ""} />
      </Field>
      <Field label="ИНН">
        <Input name="inn" defaultValue={s.inn ?? ""} inputMode="numeric" />
      </Field>
      <Field label="Контактное лицо">
        <Input name="contactPerson" defaultValue={s.contactPerson ?? ""} />
      </Field>
      <Field label="Телефон">
        <Input name="phone" defaultValue={s.phone ?? ""} type="tel" />
      </Field>
      <Field label="Email">
        <Input name="email" defaultValue={s.email ?? ""} type="email" />
      </Field>
      <Field label="Адрес" className="sm:col-span-2">
        <Input name="address" defaultValue={s.address ?? ""} />
      </Field>
      <Field label="Направление деятельности">
        <Input name="activity" defaultValue={s.activity ?? ""} />
      </Field>
      <Field label="Статус сотрудничества">
        <Select name="status" defaultValue={s.status ?? "ACTIVE"} options={Object.entries(SUPPLIER_STATUS_LABEL).map(([v, l]) => ({ value: v, label: l }))} />
      </Field>
      <Field label="Начало сотрудничества">
        <Input name="startedAt" type="date" defaultValue={s.startedAt ?? ""} />
      </Field>
      <Field label="Банковские реквизиты" className="sm:col-span-2 lg:col-span-3">
        <Textarea name="bankDetails" rows={2} defaultValue={s.bankDetails ?? ""} />
      </Field>
      <Field label="Комментарий" className="sm:col-span-2 lg:col-span-3">
        <Textarea name="comment" rows={2} defaultValue={s.comment ?? ""} />
      </Field>
    </div>
  );
}
