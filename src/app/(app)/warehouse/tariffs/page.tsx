import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDateTime, today } from "@/lib/format";
import { listTariffs, loadTariffs } from "@/lib/services/warehouse";
import { DEFAULT_TARIFFS, type Tariffs } from "@/lib/warehouse/pay";
import { monthLabel } from "@/lib/warehouse/month";
import { Alert, Card, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { saveTariffsAction } from "../actions";
import { TestBadge } from "../parts";

export const metadata = { title: "Тарифы" };

const str = (v: number | null) => (v === null ? "" : String(v).replace(".", ","));

export default async function TariffsPage() {
  await requirePagePerm(PERMS.whPay);
  const month = today().slice(0, 7);
  const [cur, history] = await Promise.all([loadTariffs(month), listTariffs()]);
  const t = cur.value;
  const field = (k: keyof Tariffs, label: string, hint?: string) => (
    <Field label={label} hint={hint}>
      <Input name={k} defaultValue={str(t[k])} inputMode="decimal" required={DEFAULT_TARIFFS[k] !== null && !["retail", "wholesale"].includes(k)} placeholder="не задан" />
    </Field>
  );
  return (
    <>
      <PageHeader help="wh-tariffs" title={<>Тарифы<TestBadge /></>} subtitle="Общие для всех сотрудников склада" />
      {!cur.from && <div className="mb-4"><Alert>Тарифы ещё не сохраняли. Ниже — ставки из технического задания: проверьте их, впишите недостающие и сохраните.</Alert></div>}
      <Card className="mb-4">
        <ActionForm action={saveTariffsAction}>
          <h3 className="mb-2 text-sm font-semibold">Часы</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {field("hour", "Час в пределах нормы, ₽")}
            {field("overtime", "Час сверх нормы, ₽", "Вместо обычной ставки, а не в добавку к ней")}
            {field("normHours", "Норма часов в месяц", "По производственному календарю")}
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold">Выработка, ₽ за штуку</h3>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {field("retail", "Розница")}
            {field("wholesale", "Опт")}
            {field("ft", "Розница ФТ")}
            {field("catalog", "Каталог")}
          </div>
          <h3 className="mb-2 mt-5 text-sm font-semibold">Премия за качество</h3>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {field("bonus", "Премия, ₽")}
            {field("piecesPerComplaint", "Одна жалоба допустима на столько штук розницы")}
            {field("minShifts", "Только тем, кто отработал не меньше смен", "Смена — день с часами в табеле")}
          </div>
          <div className="mt-5 flex flex-wrap items-end gap-3">
            <Field label="Действуют с месяца"><Input type="month" name="month" defaultValue={month} required className="!w-48" /></Field>
            <SubmitButton>Сохранить тарифы</SubmitButton>
          </div>
        </ActionForm>
      </Card>
      {history.length > 0 && (
        <Card title="Когда и какие тарифы действовали" pad={false}>
          <Table>
            <thead><tr><Th>С месяца</Th><Th right>Час / сверх нормы</Th><Th right>Норма, ч</Th><Th right>Розница</Th><Th right>Опт</Th><Th right>Розница ФТ</Th><Th right>Каталог</Th><Th right>Премия</Th><Th>Сохранено</Th></tr></thead>
            <tbody>
              {history.map((h) => {
                const v = { ...DEFAULT_TARIFFS, ...(h.value as Partial<Tariffs>) };
                return (
                  <tr key={h.month}>
                    <Td className="font-medium">{monthLabel(h.month)}</Td>
                    <Td right>{str(v.hour)} / {str(v.overtime)} ₽</Td>
                    <Td right>{str(v.normHours)}</Td>
                    {[v.retail, v.wholesale, v.ft, v.catalog].map((x, i) => <Td key={i} right>{x === null ? <span className="text-amber-700">не задан</span> : `${str(x)} ₽`}</Td>)}
                    <Td right>{v.bonus.toLocaleString("ru-RU")} ₽</Td>
                    <Td className="text-xs">{fmtDateTime(h.updatedAt)}{h.by && `, ${h.by}`}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>
      )}
    </>
  );
}
