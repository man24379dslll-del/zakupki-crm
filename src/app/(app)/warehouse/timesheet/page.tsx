import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { closedMonth, listEmployees, loadSheet } from "@/lib/services/warehouse";
import { Card, PageHeader } from "@/components/ui";
import type { SP } from "@/components/list";
import { ClosedAlert, inMonth, monthGrid, MonthNav, monthParam, NoStaff, sheetRow, TestBadge } from "../parts";
import { Sheet } from "../sheet";

export const metadata = { title: "Табель" };

export default async function TimesheetPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await requirePagePerm(PERMS.whStaff);
  const month = monthParam(await searchParams);
  const [all, values, closed] = await Promise.all([listEmployees(), loadSheet("timesheet", month), closedMonth(month)]);
  const emps = inMonth(all, month);
  const grid = monthGrid(month, emps, true);
  return (
    <>
      <PageHeader help="wh-timesheet" title={<>Табель<TestBadge /></>} subtitle="Отработанное время за день: 8:30 или 8,5" actions={<MonthNav base="/warehouse/timesheet" month={month} />} />
      <ClosedAlert closed={closed} month={month} u={u} />
      <Card pad={false}>{emps.length ? <Sheet key={month} kind="timesheet" month={month} draftKey={month} rows={emps.map(sheetRow)} values={values} {...grid} readOnly={!!closed} /> : <NoStaff />}</Card>
    </>
  );
}
