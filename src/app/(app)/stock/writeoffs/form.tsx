import { activeWarehouses, stockGoods } from "@/lib/services/counts";
import { opt, selectOptions } from "@/lib/services/refs";
import { WRITEOFF_REASONS } from "@/lib/stock/count";
import { ActionForm, SubmitButton } from "@/components/client";
import { Card, Field, Input, Select, Textarea } from "@/components/ui";
import { saveWriteoffAction } from "../count-actions";
import { WriteoffItems, type WriteoffItem } from "./editor";

export interface WriteoffValues {
  id?: string;
  date: string;
  warehouseId: string;
  legalEntityId: string | null;
  basis: string | null;
  commission: string | null;
  note: string | null;
  items: WriteoffItem[];
}

/** Форма акта списания: новый и исправление черновика */
export async function WriteoffForm({ v }: { v: WriteoffValues }) {
  const [warehouses, goods, { legal }] = await Promise.all([activeWarehouses(), stockGoods(), selectOptions({ inactive: [v.legalEntityId] })]);
  return (
    <ActionForm action={saveWriteoffAction} className="space-y-4">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      <Card title="Основное">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Склад" required>
            <Select searchable name="warehouseId" required placeholder="Выберите склад" defaultValue={v.warehouseId} options={warehouses.map((w) => ({ value: w.id, label: w.name }))} />
          </Field>
          <Field label="Организация">
            <Select searchable name="legalEntityId" placeholder="Не указана" defaultValue={v.legalEntityId ?? ""} options={opt(legal)} />
          </Field>
          <Field label="Дата" required>
            <Input type="date" name="date" required defaultValue={v.date} />
          </Field>
          <Field label="Основание" hint="Приказ, распоряжение">
            <Input name="basis" defaultValue={v.basis ?? ""} placeholder="Приказ № … от …" />
          </Field>
          <Field label="Комиссия" hint="По строке на человека: «должность — ФИО». Первый — председатель" className="sm:col-span-2">
            <Textarea name="commission" rows={3} defaultValue={v.commission ?? ""} placeholder={"Директор — Петров П. П.\nКладовщик — Иванова А. А."} />
          </Field>
          <Field label="Примечание" className="sm:col-span-2">
            <Textarea name="note" rows={3} defaultValue={v.note ?? ""} />
          </Field>
        </div>
      </Card>
      <Card title="Товары">
        <WriteoffItems goods={goods.map((g) => g.name)} initial={v.items} reasons={WRITEOFF_REASONS} />
      </Card>
      <SubmitButton>{v.id ? "Сохранить акт" : "Создать акт"}</SubmitButton>
    </ActionForm>
  );
}
