import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, fmtDateTime, fmtMoney, fmtQty, today } from "@/lib/format";
import { closedMonth, listAdvances, loadPay } from "@/lib/services/warehouse";
import { OUTPUT_FIELDS, OUTPUT_LABEL } from "@/lib/warehouse/pay";
import { fmtTime, monthLabel } from "@/lib/warehouse/month";
import { Alert, Card, cn, Empty, Field, Input, PageHeader, Select, Table, Td, Th } from "@/components/ui";
import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import type { SP } from "@/components/list";
import { addAdvanceAction, closeMonthAction, openMonthAction, toggleAdvanceAction } from "../actions";
import { MonthNav, monthParam, NoStaff, TestBadge } from "../parts";

export const metadata = { title: "Зарплата" };

const m = (v: number) => (v ? fmtMoney(v, 2) : "—");
const q = (v: number) => (v ? fmtQty(v) : "—");

export default async function PayPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whPay);
  const month = monthParam(await searchParams);
  const now = today();
  const [{ rows, tariffs, from }, advances, closed] = await Promise.all([loadPay(month), listAdvances(month), closedMonth(month)]);
  const missing = OUTPUT_FIELDS.filter((f) => rows.some((r) => r.r.missing.includes(f)));
  const total = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
  const live = advances.filter((x) => !x.a.deletedAt);
  const removed = advances.filter((x) => x.a.deletedAt);
  const label = monthLabel(month);
  return (
    <>
      <PageHeader help="wh-pay" title={<>Зарплата<TestBadge /></>} subtitle="Считается сама по табелю, выработке, жалобам и авансам" actions={<MonthNav base="/warehouse/pay" month={month} />} />
      <div className="mb-4 space-y-2">
        {closed && <Alert tone="blue">Месяц закрыт {fmtDateTime(closed.at)}{closed.by && `, ${closed.by}`}. Табель, выработка, жалобы, авансы и тарифы за него не меняются.</Alert>}
        {!from && <Alert>На этот месяц тарифы не сохранены: посчитано по ставкам из технического задания. <Link href="/warehouse/tariffs" className="font-medium underline">Проверьте и сохраните тарифы</Link>.</Alert>}
        {missing.length > 0 && <Alert tone="red">Тариф не задан: {missing.map((f) => OUTPUT_LABEL[f]).join(", ")}. Эти штуки в сумму не вошли. <Link href="/warehouse/tariffs" className="font-medium underline">Задать тариф</Link></Alert>}
      </div>
      <Card pad={false} className="mb-4">
        {rows.length ? (
          <Table>
            <thead>
              <tr>
                <Th className="sticky left-0 z-10">Сотрудник</Th><Th right>Смен</Th><Th right>Часов</Th><Th right>За часы</Th><Th right>Сверх нормы</Th>
                <Th right>Розница / опт</Th><Th right>ФТ / каталог</Th><Th right>За выработку</Th><Th right>Жалоб</Th><Th right>Премия</Th><Th right>Начислено</Th><Th right>Аванс</Th><Th right className="sticky right-0 border-l border-l-slate-200 z-10">К выплате</Th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ emp, t, r }) => (
                <tr key={emp.id} className="hover:bg-slate-50">
                  <Td className="sticky left-0 whitespace-nowrap bg-white font-medium">{emp.name}</Td>
                  <Td right>{t.shifts || "—"}</Td>
                  <Td right>{fmtTime(t.minutes) || "—"}</Td>
                  <Td right>{m(r.hoursPay)}</Td>
                  <Td right>{m(r.overtimePay)}{r.overtimeMinutes > 0 && <div className="text-xs text-slate-500">{fmtTime(r.overtimeMinutes)} ч</div>}</Td>
                  <Td right>{q(t.output.retail)} / {q(t.output.wholesale)}</Td>
                  <Td right>{q(t.output.ft)} / {q(t.output.catalog)}</Td>
                  <Td right>{m(r.outputPay)}{r.missing.length > 0 && <div className="text-xs text-rose-600">не всё: нет тарифа</div>}</Td>
                  <Td right>{t.complaints || "—"}<div className="text-xs text-slate-500">можно {r.complaintsAllowed}</div></Td>
                  <Td right>{m(r.bonus)}{r.noBonus && <div className="text-xs text-slate-500">{r.noBonus}</div>}</Td>
                  <Td right>{m(r.accrued)}</Td>
                  <Td right>{m(t.advance)}</Td>
                  <Td right className={cn("sticky right-0 border-l border-l-slate-200 bg-white font-semibold", r.toPay < 0 ? "text-rose-600" : "text-slate-900")}>{fmtMoney(r.toPay, 2)}</Td>
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold">
                <Td className="sticky left-0 bg-slate-50">Итого</Td>
                <Td right>{total((r) => r.t.shifts)}</Td>
                <Td right>{fmtTime(total((r) => r.t.minutes)) || "—"}</Td>
                <Td right>{m(total((r) => r.r.hoursPay))}</Td>
                <Td right>{m(total((r) => r.r.overtimePay))}</Td>
                <Td right>{q(total((r) => r.t.output.retail))} / {q(total((r) => r.t.output.wholesale))}</Td>
                <Td right>{q(total((r) => r.t.output.ft))} / {q(total((r) => r.t.output.catalog))}</Td>
                <Td right>{m(total((r) => r.r.outputPay))}</Td>
                <Td right>{total((r) => r.t.complaints) || "—"}</Td>
                <Td right>{m(total((r) => r.r.bonus))}</Td>
                <Td right>{m(total((r) => r.r.accrued))}</Td>
                <Td right>{m(total((r) => r.t.advance))}</Td>
                <Td right className="sticky right-0 border-l border-l-slate-200 bg-slate-50 text-slate-900">{fmtMoney(total((r) => r.r.toPay), 2)}</Td>
              </tr>
            </tbody>
          </Table>
        ) : <NoStaff />}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
            <span className="text-xs text-slate-500">Норма {fmtQty(tariffs.normHours)} ч, час {fmtQty(tariffs.hour)} ₽, сверх нормы {fmtQty(tariffs.overtime)} ₽. Премия {fmtMoney(tariffs.bonus)}: от {tariffs.minShifts} смен и не больше одной жалобы на {fmtQty(tariffs.piecesPerComplaint)} шт. розницы.</span>
            {closed ? (
              <ConfirmButton key="open" action={openMonthAction} variant="secondary" hidden={{ month }} question={`Открыть ${label} для правок? Суммы пересчитаются, если что-то изменить.`}>Открыть месяц</ConfirmButton>
            ) : month <= now.slice(0, 7) ? (
              <ConfirmButton key="close" action={closeMonthAction} variant="primary" hidden={{ month }} question={`Закрыть ${label}${month === now.slice(0, 7) ? " (он ещё не закончился)" : ""}? Менять табель, выработку, жалобы и авансы за него будет нельзя.`}>Закрыть месяц</ConfirmButton>
            ) : null}
          </div>
        )}
      </Card>
      <Card title={`Авансы за ${label}`}>
        {!closed && rows.length > 0 && (
          <ActionForm key={month} action={addAdvanceAction} resetOnOk className="mb-4">
            <input type="hidden" name="month" value={month} />
            <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Сотрудник" required className="lg:col-span-2"><Select name="employeeId" required placeholder="Выберите" options={rows.map((r) => ({ value: r.emp.id, label: r.emp.name }))} /></Field>
              <Field label="Сумма, ₽" required><Input name="amount" inputMode="decimal" required /></Field>
              <Field label="Дата выдачи" required><Input type="date" name="date" defaultValue={now} required /></Field>
              <Field label="Комментарий"><Input name="note" /></Field>
            </div>
            <div className="mt-3"><SubmitButton>Добавить аванс</SubmitButton></div>
          </ActionForm>
        )}
        {live.length ? (
          <Table>
            <thead><tr><Th>Дата</Th><Th>Сотрудник</Th><Th right>Сумма</Th><Th>Комментарий</Th><Th>Кто внёс</Th><Th /></tr></thead>
            <tbody>
              {live.map(({ a, name, by }) => (
                <tr key={a.id}>
                  <Td>{fmtDate(a.date)}</Td><Td className="font-medium">{name}</Td><Td right>{fmtMoney(a.amount, 2)}</Td><Td>{a.note ?? "—"}</Td><Td className="text-xs">{by ?? "—"}</Td>
                  <Td right>{!closed && <ConfirmButton action={toggleAdvanceAction} hidden={{ id: a.id }} question="Убрать аванс?">Убрать</ConfirmButton>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <Empty>Авансов нет</Empty>}
        {removed.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer text-slate-500">Убранные авансы: {removed.length}</summary>
            <ul className="mt-2 space-y-1">
              {removed.map(({ a, name }) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2 text-slate-500">
                  <span className="line-through">{fmtDate(a.date)}, {name}, {fmtMoney(a.amount, 2)}</span>
                  {!closed && <ConfirmButton action={toggleAdvanceAction} variant="secondary" hidden={{ id: a.id, restore: "1" }} question="Вернуть аванс?">Вернуть</ConfirmButton>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
    </>
  );
}
