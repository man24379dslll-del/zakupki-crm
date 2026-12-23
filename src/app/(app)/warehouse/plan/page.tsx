import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtPct, fmtQty } from "@/lib/format";
import { loadPlan, monthTotals } from "@/lib/services/warehouse";
import { monthLabel } from "@/lib/warehouse/month";
import { Card, cn, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import type { SP } from "@/components/list";
import { savePlanAction } from "../actions";
import { MonthNav, monthParam, NoStaff, TestBadge } from "../parts";

export const metadata = { title: "План" };

function Done({ fact, plan }: { fact: number; plan: number }) {
  if (!plan) return <>—</>;
  const p = (fact / plan) * 100;
  return <span className={cn("font-medium", p >= 100 ? "text-emerald-700" : p >= 80 ? "text-amber-700" : "text-rose-600")}>{fmtPct(p)}</span>;
}

export default async function PlanPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whPlan);
  const month = monthParam(await searchParams);
  const [plan, rows] = await Promise.all([loadPlan(month), monthTotals(month)]);
  return (
    <>
      <PageHeader help="wh-plan" title={<>План<TestBadge /></>} subtitle="План месяца = план на смену × смены. Смена — день, за который внесена выработка" actions={<MonthNav base="/warehouse/plan" month={month} />} />
      <Card className="mb-4" title={<>План на смену с месяца: {monthLabel(month)}</>}>
        <ActionForm key={month} action={savePlanAction}>
          <input type="hidden" name="month" value={month} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Field label="Розница, шт."><Input name="retail" defaultValue={String(plan.retail)} inputMode="numeric" required /></Field>
            <Field label="Опт, шт."><Input name="wholesale" defaultValue={String(plan.wholesale)} inputMode="numeric" required /></Field>
            <Field label="Комментарий" className="sm:col-span-2"><Input name="note" defaultValue={plan.note ?? ""} /></Field>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <SubmitButton>Сохранить план</SubmitButton>
            <span className="text-xs text-slate-500">{!plan.from ? "План ещё не сохраняли: показаны числа из технического задания." : plan.from === month ? "Действует, пока вы не зададите другой план для более позднего месяца." : `Сейчас действует план с месяца: ${monthLabel(plan.from)}.`}</span>
          </div>
        </ActionForm>
      </Card>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Сотрудник</Th><Th right>Смен</Th><Th right>Розница: план</Th><Th right>Факт</Th><Th right>%</Th><Th right>Опт: план</Th><Th right>Факт</Th><Th right>%</Th></tr></thead>
            <tbody>
              {rows.map(({ emp, t }) => (
                <tr key={emp.id} className="hover:bg-slate-50">
                  <Td className="font-medium">{emp.name}</Td>
                  <Td right>{t.outputDays || "—"}</Td>
                  <Td right>{fmtQty(plan.retail * t.outputDays)}</Td>
                  <Td right>{fmtQty(t.output.retail)}</Td>
                  <Td right><Done fact={t.output.retail} plan={plan.retail * t.outputDays} /></Td>
                  <Td right>{fmtQty(plan.wholesale * t.outputDays)}</Td>
                  <Td right>{fmtQty(t.output.wholesale)}</Td>
                  <Td right><Done fact={t.output.wholesale} plan={plan.wholesale * t.outputDays} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : <NoStaff />}
      </Card>
    </>
  );
}
