import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { listEmployees, loadSheet } from "@/lib/services/warehouse";
import { Card, PageHeader } from "@/components/ui";
import type { SP } from "@/components/list";
import { inMonth, monthGrid, MonthNav, monthParam, NoStaff, sheetRow, TestBadge } from "../parts";
import { Sheet } from "../sheet";

export const metadata = { title: "График" };

export default async function SchedulePage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whStaff);
  const month = monthParam(await searchParams);
  const [all, values] = await Promise.all([listEmployees(), loadSheet("schedule", month)]);
  const emps = inMonth(all, month);
  const grid = monthGrid(month, emps, false);
  return (
    <>
      <PageHeader help="wh-schedule" title={<>График<TestBadge /></>} subtitle="Нажмите на ячейку: Р — работа, В — выходной, О — отпуск, Б — больничный" actions={<MonthNav base="/warehouse/schedule" month={month} />} />
      <Card pad={false}>{emps.length ? <Sheet key={month} kind="schedule" month={month} draftKey={month} rows={emps.map(sheetRow)} values={values} {...grid} /> : <NoStaff />}</Card>
    </>
  );
}
