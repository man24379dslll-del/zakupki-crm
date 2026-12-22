import { today } from "@/lib/format";
import { activeWarehouses, countPeople } from "@/lib/services/counts";
import { Field, Input, Select, Textarea } from "@/components/ui";

/** Поля назначения инвентаризации — общие для новой и для изменения */
export async function CountFields({ v }: { v?: { warehouseId: string; plannedDate: string; responsibleId: string | null; responsibleName: string | null; note: string | null } }) {
  const [warehouses, people] = await Promise.all([activeWarehouses(), countPeople()]);
  const kind = { RC: "РЦ", HUB: "ХАБ", STORE: "" } as Record<string, string>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Склад" required>
        <Select searchable name="warehouseId" required placeholder="Выберите склад" defaultValue={v?.warehouseId ?? ""} options={warehouses.map((w) => ({ value: w.id, label: w.name, hint: kind[w.kind] || null }))} />
      </Field>
      <Field label="Дата" required>
        <Input type="date" name="plannedDate" required defaultValue={v?.plannedDate ?? today()} min={v ? undefined : today()} />
      </Field>
      <Field label="Ответственный — сотрудник" hint="Получит уведомление и сам внесёт пересчёт">
        <Select searchable name="responsibleId" placeholder="Нет в программе" defaultValue={v?.responsibleId ?? ""} options={people.map((p) => ({ value: p.id, label: p.name, hint: p.position ?? null }))} />
      </Field>
      <Field label="…или имя, если нет входа в программу" hint="Пересчёт тогда вносится бланком Excel">
        <Input name="responsibleName" defaultValue={v?.responsibleName ?? ""} placeholder="Например: Иванова А., кладовщик" />
      </Field>
      <Field label="Примечание" className="sm:col-span-2 lg:col-span-4">
        <Textarea name="note" rows={2} defaultValue={v?.note ?? ""} placeholder="Например: состав комиссии, особые указания" />
      </Field>
    </div>
  );
}
