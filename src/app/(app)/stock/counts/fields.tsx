import { today } from "@/lib/format";
import { activeWarehouses, warehousePeople } from "@/lib/services/counts";
import { Field, Input, Textarea } from "@/components/ui";
import { WarehouseAndPerson } from "./fields-client";

/** Поля назначения инвентаризации — общие для новой и для изменения */
export async function CountFields({ v }: { v?: { warehouseId: string; plannedDate: string; responsibleName: string | null; note: string | null } }) {
  const [warehouses, { byWarehouse, list }] = await Promise.all([activeWarehouses(), warehousePeople()]);
  const kind = { RC: "РЦ", HUB: "ХАБ", STORE: "" } as Record<string, string>;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <WarehouseAndPerson
        v={v}
        byWarehouse={Object.fromEntries(byWarehouse)}
        warehouses={warehouses.map((w) => ({ value: w.id, label: w.name, hint: kind[w.kind] || null }))}
        people={list.map((p) => ({ value: p.fio, label: p.fio, hint: p.place }))}
      />
      <Field label="Дата" required>
        <Input type="date" name="plannedDate" required defaultValue={v?.plannedDate ?? today()} min={v ? undefined : today()} />
      </Field>
      <Field label="Примечание" className="sm:col-span-2 lg:col-span-4">
        <Textarea name="note" rows={2} defaultValue={v?.note ?? ""} placeholder="Например: состав комиссии, особые указания" />
      </Field>
    </div>
  );
}
