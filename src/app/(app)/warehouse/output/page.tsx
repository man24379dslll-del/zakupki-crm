import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { addDays, fmtQty, today } from "@/lib/format";
import { closedMonth, listEmployees, loadOutput, monthTotals } from "@/lib/services/warehouse";
import { OUTPUT_FIELDS, OUTPUT_LABEL } from "@/lib/warehouse/pay";
import { daysOf, fmtCount, isDate, monthLabel, monthOf, shortDate, weekday, worksIn } from "@/lib/warehouse/month";
import { btnClass, Card, Empty, PageHeader, Table, Tabs, Td, Th } from "@/components/ui";
import { qp, type SP } from "@/components/list";
import { ClosedAlert, MonthNav, monthParam, NoStaff, sheetRow, TestBadge } from "../parts";
import { Sheet } from "../sheet";
import { DayPicker } from "./day-picker";

export const metadata = { title: "Выработка" };

export default async function OutputPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePagePerm(PERMS.whStaff);
  const sp = await searchParams;
  const now = today();
  const tab = qp(sp, "tab") === "month" ? "month" : "day";
  const asked = qp(sp, "date");
  const date = isDate(asked) && asked <= now ? asked : now;
  const month = tab === "month" ? monthParam(sp) : monthOf(date);
  const closed = await closedMonth(month);
  const header = (actions: React.ReactNode) => (
    <>
      <PageHeader help="wh-output" title={<>Выработка<TestBadge /></>} subtitle="Сколько штук собрал каждый сотрудник" actions={actions} />
      <Tabs base={tab === "day" ? `/warehouse/output?date=${date}&month=${month}` : `/warehouse/output?month=${month}`} current={tab} tabs={[{ key: "day", label: "Ввод за день" }, { key: "month", label: "Итоги за месяц" }]} />
      {tab === "day" && <ClosedAlert closed={closed} month={month} u={u} />}
    </>
  );

  if (tab === "day") {
    const [all, out] = await Promise.all([listEmployees(), loadOutput(date, date)]);
    const values = Object.fromEntries(out.flatMap((r) => OUTPUT_FIELDS.map((f) => [`${r.employeeId}|${r.date}|${f}`, fmtCount(r[f])])));
    const emps = all.filter((e) => worksIn(e, date, date));
    const cols = OUTPUT_FIELDS.map((f) => ({ key: `${date}|${f}`, label: OUTPUT_LABEL[f] }));
    return (
      <>
        {header(
          <div className="flex items-center gap-1">
            <Link href={`/warehouse/output?date=${addDays(date, -1)}`} className={btnClass("secondary", "sm")} aria-label="Предыдущий день">‹</Link>
            <DayPicker date={date} max={now} />
            <span className="w-6 text-sm text-slate-500">{weekday(date)}</span>
            {date < now && <Link href={`/warehouse/output?date=${addDays(date, 1)}`} className={btnClass("secondary", "sm")} aria-label="Следующий день">›</Link>}
          </div>,
        )}
        <Card pad={false}>{emps.length ? <Sheet key={date} kind="output" month={month} draftKey={date} rows={emps.map(sheetRow)} cols={cols} values={values} readOnly={!!closed} rowTotals={false} /> : <NoStaff />}</Card>
      </>
    );
  }

  const days = daysOf(month);
  const [rows, out] = await Promise.all([monthTotals(month), loadOutput(days[0], days[days.length - 1])]);
  const picked = rows.find((r) => r.emp.id === qp(sp, "emp"));
  return (
    <>
      {header(<MonthNav base="/warehouse/output?tab=month" month={month} />)}
      {picked && (
        <Card className="mb-4" pad={false} title={`${picked.emp.name}: ${monthLabel(month)} по дням`} actions={<Link href={`/warehouse/output?tab=month&month=${month}`} className="text-xs text-brand-700 hover:underline">закрыть</Link>}>
          {picked.t.outputDays ? (
            <Table>
              <thead><tr><Th>День</Th>{OUTPUT_FIELDS.map((f) => <Th key={f} right>{OUTPUT_LABEL[f]}</Th>)}</tr></thead>
              <tbody>
                {out.filter((r) => r.employeeId === picked.emp.id).map((r) => (
                  <tr key={r.date}>
                    <Td><Link href={`/warehouse/output?date=${r.date}`} className="text-brand-700 hover:underline">{shortDate(r.date)}, {weekday(r.date)}</Link></Td>
                    {OUTPUT_FIELDS.map((f) => <Td key={f} right>{r[f] ? fmtQty(r[f]) : "—"}</Td>)}
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : <Empty>Выработки за этот месяц нет</Empty>}
        </Card>
      )}
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Сотрудник</Th><Th right>Смен</Th>{OUTPUT_FIELDS.map((f) => <Th key={f} right>{OUTPUT_LABEL[f]}</Th>)}</tr></thead>
            <tbody>
              {rows.map(({ emp, t }) => (
                <tr key={emp.id} className="hover:bg-slate-50">
                  <Td><Link href={`/warehouse/output?tab=month&month=${month}&emp=${emp.id}`} className="font-medium text-brand-700 hover:underline">{emp.name}</Link></Td>
                  <Td right>{t.outputDays || "—"}</Td>
                  {OUTPUT_FIELDS.map((f) => <Td key={f} right>{t.output[f] ? fmtQty(t.output[f]) : "—"}</Td>)}
                </tr>
              ))}
              <tr className="bg-slate-50 font-semibold">
                <Td>Итого</Td>
                <Td right>{rows.reduce((s, r) => s + r.t.outputDays, 0)}</Td>
                {OUTPUT_FIELDS.map((f) => <Td key={f} right>{fmtQty(rows.reduce((s, r) => s + r.t.output[f], 0))}</Td>)}
              </tr>
            </tbody>
          </Table>
        ) : <NoStaff />}
      </Card>
    </>
  );
}
