import Link from "next/link";
import { can, PERMS, type SessionUser } from "@/lib/permissions";
import { fmtDateTime, today } from "@/lib/format";
import { daysOf, isMonth, isWeekend, monthLabel, shiftMonth, weekday, worksIn } from "@/lib/warehouse/month";
import type { Employee } from "@/lib/services/warehouse";
import { Alert, btnClass, Empty } from "@/components/ui";
import { qp, type SP } from "@/components/list";

export { TestBadge } from "../stock/parts";

export const monthParam = (sp: SP) => (isMonth(qp(sp, "month")) ? qp(sp, "month") : today().slice(0, 7));

/** Переключение месяца: ‹ декабрь 2026 › */
export function MonthNav({ base, month }: { base: string; month: string }) {
  const href = (m: string) => `${base}${base.includes("?") ? "&" : "?"}month=${m}`;
  return (
    <div className="flex items-center gap-1">
      <Link href={href(shiftMonth(month, -1))} className={btnClass("secondary", "sm")} aria-label="Предыдущий месяц">
        ‹
      </Link>
      <span className="min-w-32 text-center text-sm font-medium first-letter:uppercase">{monthLabel(month)}</span>
      <Link href={href(shiftMonth(month, 1))} className={btnClass("secondary", "sm")} aria-label="Следующий месяц">
        ›
      </Link>
    </div>
  );
}

export function ClosedAlert({ closed, month, u }: { closed: { at: Date; by: string | null } | null; month: string; u: SessionUser }) {
  if (!closed) return null;
  return (
    <div className="mb-4">
      <Alert tone="blue">
        Месяц закрыт {fmtDateTime(closed.at)}
        {closed.by && `, ${closed.by}`}: изменить ничего нельзя.{" "}
        {can(u, PERMS.whPay) ? <Link href={`/warehouse/pay?month=${month}`} className="font-medium underline">Открыть месяц можно в «Зарплате»</Link> : "Если нужно исправить, попросите того, кто считает зарплату."}
      </Alert>
    </div>
  );
}

export const NoStaff = () => (
  <Empty>
    Сотрудников за этот период нет. Добавьте их на странице{" "}
    <Link href="/warehouse/staff" className="text-brand-700 hover:underline">
      «Сотрудники»
    </Link>
    .
  </Empty>
);

/** Столбцы-дни и закрытые ячейки для месячной таблицы */
export function monthGrid(month: string, emps: Employee[], noFuture: boolean) {
  const days = daysOf(month);
  const now = today();
  return {
    today: now,
    cols: days.map((d) => ({ key: d, label: String(Number(d.slice(8))), sub: weekday(d), weekend: isWeekend(d) })),
    locked: emps.flatMap((e) => days.filter((d) => (noFuture && d > now) || !worksIn(e, d, d)).map((d) => `${e.id}|${d}`)),
  };
}
export const inMonth = (emps: Employee[], month: string) => {
  const d = daysOf(month);
  return emps.filter((e) => worksIn(e, d[0], d[d.length - 1]));
};
export const sheetRow = (e: Employee) => ({ id: e.id, name: e.name, sub: [e.position, e.site].filter(Boolean).join(" · ") || null });
