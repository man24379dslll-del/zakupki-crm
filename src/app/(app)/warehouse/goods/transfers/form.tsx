import { today } from "@/lib/format";
import type { Transfer } from "@/lib/services/goods";
import { DIRECTION, PARTNERS } from "@/lib/warehouse/goods";
import { Field, Input, Select } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { createTransferAction, editTransferAction } from "../actions";

export function TransferForm({ t, partners }: { t?: Transfer; partners: string[] }) {
  return (
    <ActionForm action={t ? editTransferAction : createTransferAction}>
      {t && <input type="hidden" name="id" value={t.id} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Куда едет товар" required>
          <Select name="direction" defaultValue={t?.direction ?? "in"} options={Object.entries(DIRECTION).map(([value, label]) => ({ value, label }))} />
        </Field>
        <Field label="Другой склад" required><Input name="partner" list="wh-partners" defaultValue={t?.partner} required maxLength={100} placeholder="РЦ, ВБ, ОЗОН…" /></Field>
        <Field label="День отправки" required><Input type="date" name="sentOn" defaultValue={t?.sentOn ?? today()} max={today()} required /></Field>
        <Field label="Примечание"><Input name="note" defaultValue={t?.note ?? ""} maxLength={500} placeholder="номер накладной, машина" /></Field>
      </div>
      <datalist id="wh-partners">{[...new Set([...PARTNERS, ...partners])].map((p) => <option key={p} value={p} />)}</datalist>
      <div className="mt-4 flex flex-wrap items-center gap-2"><SubmitButton>{t ? "Сохранить" : "Создать и внести товар"}</SubmitButton></div>
    </ActionForm>
  );
}
