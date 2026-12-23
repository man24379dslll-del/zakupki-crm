import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { fmtDate, today } from "@/lib/format";
import { listEmployees, type Employee } from "@/lib/services/warehouse";
import { btnClass, Card, Empty, Field, Input, PageHeader, Table, Td, Th } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { qp, type SP } from "@/components/list";
import { saveEmployeeAction } from "../actions";
import { TestBadge } from "../parts";

export const metadata = { title: "Сотрудники склада" };

function EmployeeForm({ e, sites }: { e?: Employee; sites: string[] }) {
  return (
    <ActionForm key={e?.id ?? "new"} action={saveEmployeeAction} resetOnOk={!e}>
      {e && <input type="hidden" name="id" value={e.id} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="ФИО" required className="lg:col-span-2"><Input name="name" defaultValue={e?.name} required /></Field>
        <Field label="Должность"><Input name="position" defaultValue={e?.position ?? ""} placeholder="Сборщик" /></Field>
        <Field label="Точка"><Input name="site" list="wh-sites" defaultValue={e ? (e.site ?? "") : (sites[0] ?? "Балашиха")} /></Field>
        <Field label="Дата приёма" required><Input type="date" name="hiredOn" defaultValue={e?.hiredOn} required /></Field>
        {e && <Field label="Последний рабочий день" hint="Заполните, если сотрудник уволен"><Input type="date" name="firedOn" defaultValue={e.firedOn ?? ""} /></Field>}
      </div>
      <datalist id="wh-sites">{sites.map((s) => <option key={s} value={s} />)}</datalist>
      <div className="mt-4 flex gap-2">
        <SubmitButton>{e ? "Сохранить" : "Добавить"}</SubmitButton>
        {e && <Link href="/warehouse/staff" className={btnClass("ghost")}>Закрыть</Link>}
      </div>
    </ActionForm>
  );
}

export default async function StaffPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whStaff);
  const sp = await searchParams;
  const all = await listEmployees();
  const now = today();
  const gone = (e: Employee) => !!e.firedOn && e.firedOn < now;
  const active = all.filter((e) => !gone(e));
  const fired = all.filter(gone);
  const sites = [...new Set(all.flatMap((e) => (e.site ? [e.site] : [])))];
  const edit = all.find((e) => e.id === qp(sp, "id"));
  const table = (list: Employee[]) => (
    <Table>
      <thead><tr><Th>ФИО</Th><Th>Должность</Th><Th>Точка</Th><Th>Принят</Th><Th>Последний день</Th><Th /></tr></thead>
      <tbody>
        {list.map((e) => (
          <tr key={e.id} className="hover:bg-slate-50">
            <Td className="font-medium">{e.name}</Td>
            <Td>{e.position ?? "—"}</Td>
            <Td>{e.site ?? "—"}</Td>
            <Td>{fmtDate(e.hiredOn)}</Td>
            <Td>{fmtDate(e.firedOn)}</Td>
            <Td right><Link href={`/warehouse/staff?id=${e.id}`} className="text-brand-700 hover:underline">Изменить</Link></Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
  return (
    <>
      <PageHeader help="wh-staff" title={<>Сотрудники склада<TestBadge /></>} subtitle="Входа в программу у них нет: данные вносит руководитель" />
      <Card title={edit ? `Изменить: ${edit.name}` : "Новый сотрудник"} className="mb-4"><EmployeeForm e={edit} sites={sites} /></Card>
      <Card title={`Работают: ${active.length}`} pad={false} className="mb-4">{active.length ? table(active) : <Empty>Добавьте первого сотрудника в форме выше</Empty>}</Card>
      {fired.length > 0 && (
        <details className="rounded-xl border border-slate-200 bg-white">
          <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800">Уволены: {fired.length}</summary>
          {table(fired)}
        </details>
      )}
    </>
  );
}
