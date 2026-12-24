import { ActionForm, SubmitButton } from "@/components/client";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import type { ComboOption } from "@/components/combobox";
import type { Stage } from "@/lib/contracts";
import { saveContractAction } from "./actions";
import { DatesEditor, StagesEditor, TermField } from "./editor";

export interface FormDoc {
  id?: string;
  version?: string;
  number: string | null;
  date: string | null;
  validUntil: string | null;
  keepsTerm: boolean;
  note: string | null;
  legalId: string | null;
  /** выбор «уже подписан / проект»: пусто — ещё не выбрано, undefined — менять нельзя */
  stage?: "" | "signed" | "draft";
  stages: Stage[];
  dates: { date: string; text: string }[];
}

/** Форма договора и допсоглашения. parent — основной договор: у допсоглашения поставщик и юрлицо берутся из него */
export function ContractForm({ doc, supplier, suppliers, legal, products, parent, parents, firstMonth, canCreateProduct }: {
  doc: FormDoc;
  supplier: { id: string; name: string } | null;
  suppliers: ComboOption[];
  legal: ComboOption[];
  products: ComboOption[];
  parent: { id: string; title: string; term: string } | null;
  /** другие договоры поставщика: старую запись можно сделать допсоглашением */
  parents: ComboOption[];
  firstMonth: string;
  canCreateProduct: boolean;
}) {
  return (
    <ActionForm action={saveContractAction} className="space-y-4">
      {doc.id && <input type="hidden" name="id" value={doc.id} />}
      {doc.version && <input type="hidden" name="version" value={doc.version} />}
      <Card title="Документ">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {supplier ? (
            <Field label="Поставщик" className="sm:col-span-2">
              <input type="hidden" name="supplierId" value={supplier.id} />
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{supplier.name}</div>
            </Field>
          ) : (
            <Field label="Поставщик" required className="sm:col-span-2">
              <Select searchable name="supplierId" required placeholder="Начните вводить название или ИНН" options={suppliers} />
            </Field>
          )}
          {parent && !doc.id ? (
            <Field label="К договору" className="sm:col-span-2">
              <input type="hidden" name="parentId" value={parent.id} />
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{parent.title}</div>
            </Field>
          ) : (
            <>
              {doc.id && (parents.length > 0 || parent) && (
                <Field label="Это доп. соглашение к договору" className={parent ? "sm:col-span-2" : ""}>
                  <Select name="parentId" defaultValue={parent?.id ?? ""} placeholder="Нет, это отдельный договор" options={parents} />
                </Field>
              )}
              {!parent && (
                <Field label="Наше юрлицо">
                  <Select searchable name="legalEntityId" placeholder="—" defaultValue={doc.legalId ?? ""} options={legal} />
                </Field>
              )}
            </>
          )}
          <Field label={parent ? "№ доп. соглашения" : "№ договора"}>
            <Input name="number" defaultValue={doc.number ?? ""} maxLength={100} />
          </Field>
          <Field label="Дата">
            <Input type="date" name="date" defaultValue={doc.date ?? ""} />
          </Field>
          {doc.stage !== undefined && (
            <Field label="Документ" required className="sm:col-span-2" hint="Проект сначала согласует руководитель">
              <Select name="stage" required defaultValue={doc.stage} placeholder="Выберите" options={[{ value: "signed", label: "Уже подписан" }, { value: "draft", label: "Проект — нужно согласовать" }]} />
            </Field>
          )}
          <TermField amendment={!!parent} keepsTerm={doc.keepsTerm} until={doc.validUntil} current={parent?.term} />
          <Field label={doc.id ? "Добавить файлы" : "Файлы: Word и скан, если подписан"} className="sm:col-span-2">
            <input type="file" name="file" multiple className="text-sm file:mr-2 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm" />
          </Field>
          <Field label="Примечание" className="sm:col-span-2 lg:col-span-4" hint="Например: штрафы, минимальная розничная цена, условия эксклюзива">
            <Textarea name="note" rows={2} defaultValue={doc.note ?? ""} />
          </Field>
        </div>
      </Card>
      <Card title="Товар, цена, график и оплата">
        <StagesEditor products={products} initial={doc.stages} firstMonth={firstMonth} amendment={!!parent} canCreate={canCreateProduct} />
      </Card>
      <Card title="Важные даты">
        <p className="mb-3 text-sm text-slate-500">О каждой программа напомнит за 7 дней и в сам день.</p>
        <DatesEditor initial={doc.dates} />
      </Card>
      <SubmitButton>{doc.id ? "Сохранить" : parent ? "Сохранить доп. соглашение" : "Сохранить договор"}</SubmitButton>
    </ActionForm>
  );
}
