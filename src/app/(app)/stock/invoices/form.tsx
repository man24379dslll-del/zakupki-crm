import Link from "next/link";
import { contactOptions, invoiceGoods, loadContacts } from "@/lib/services/invoices";
import { SHELF_OPTIONS } from "@/lib/stock/invoice";
import { ActionForm, SubmitButton } from "@/components/client";
import { Alert, Card, Field, Input, Select, Textarea } from "@/components/ui";
import { saveInvoiceAction } from "../invoice-actions";
import { InvoiceItems, type EditorItem } from "./editor";

export interface InvoiceValues {
  id?: string;
  snapshotId?: string;
  date: string;
  senderId: string;
  recipientId: string;
  delivery?: string | null;
  note?: string | null;
  items: EditorItem[];
}

/** Форма накладной: новая, по заявке и исправление */
export async function InvoiceForm({ v }: { v: InvoiceValues }) {
  const [contacts, goods] = await Promise.all([loadContacts(), invoiceGoods()]);
  if (!contacts.some((c) => c.isActive))
    return (
      <Alert>
        Сначала заполните отправителей и получателей: откройте{" "}
        <Link href="/stock/contacts" className="font-medium underline">
          «Кому и от кого»
        </Link>{" "}
        и загрузите шаблон накладной.
      </Alert>
    );
  const options = contactOptions(contacts, [v.senderId, v.recipientId]);
  return (
    <ActionForm action={saveInvoiceAction} className="space-y-4">
      {v.id && <input type="hidden" name="id" value={v.id} />}
      {v.snapshotId && <input type="hidden" name="snapshotId" value={v.snapshotId} />}
      <Card title="Основное">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Field label="Отправитель" required className="lg:col-span-2">
            <Select searchable name="senderId" required placeholder="Выберите отправителя" defaultValue={v.senderId} options={options} />
          </Field>
          <Field label="Получатель" required className="lg:col-span-2">
            <Select searchable name="recipientId" required placeholder="Выберите получателя" defaultValue={v.recipientId} options={options} />
          </Field>
          <Field label="Дата" required>
            <Input type="date" name="date" required defaultValue={v.date} />
          </Field>
          <Field label="Вид отправки">
            <Select name="delivery" defaultValue={v.delivery ?? ""} placeholder="Не указан" options={[{ value: "AVIA", label: "АВИА" }, { value: "TK", label: "ТК" }]} />
          </Field>
        </div>
      </Card>
      <Card title="Товары">
        <InvoiceItems goods={goods} initial={v.items} shelves={SHELF_OPTIONS} />
      </Card>
      <Card>
        <Field label="Примечание" hint="Печатается под таблицей. Например: «Инструкции — в ассортименте»">
          <Textarea name="note" rows={2} defaultValue={v.note ?? ""} />
        </Field>
      </Card>
      <SubmitButton>{v.id ? "Сохранить накладную" : "Создать накладную"}</SubmitButton>
    </ActionForm>
  );
}
