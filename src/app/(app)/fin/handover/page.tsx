import Link from "next/link";
import { qp, type SP } from "@/components/list";
import { Alert, Card, cn, Empty, LinkButton, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { handTable, type HandCell } from "@/lib/fin/rules";
import { addDays, fmtDate, fmtMoney, today } from "@/lib/format";
import { can, PERMS } from "@/lib/permissions";
import { deskRows, handRows } from "@/lib/services/fin";
import { finPage } from "@/lib/services/fin-access";
import { finSyncStatus } from "@/lib/services/fin-sync";
import { isDate, shortDate, weekday } from "@/lib/warehouse/month";
import { SyncNote, TestBadge } from "../parts";

export const metadata = { title: "Деньги по заказам" };
const BASE = "/fin/handover";
const DAYS = 7;

export default async function HandoverPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage();
  const sp = await searchParams;
  const now = today();
  const end = isDate(qp(sp, "to")) && qp(sp, "to") < now ? qp(sp, "to") : now;
  const days = Array.from({ length: DAYS }, (_, i) => addDays(end, i - DAYS + 1));
  const [desks, { rows, noSum }, s] = await Promise.all([deskRows(u), handRows(u, days[0]), finSyncStatus()]);
  const names = new Map(desks.map((d) => [d.id, d.name]));
  // дни позже показанных не смешиваем с «Раньше»
  const table = handTable(rows.filter((r) => r.day <= end), days).sort((a, b) => Number(!!a.deskId) - Number(!!b.deskId) || b.total.left - a.total.left);
  const all = handTable(rows.filter((r) => r.day <= end).map((r) => ({ ...r, deskId: "all" })), days)[0];
  const nowhere = table.find((l) => !l.deskId);
  const manage = can(u, PERMS.finManage);
  const cell = (c: HandCell | undefined, href: string | null) => {
    if (!c || (!c.leftOrders && !c.handedOrders)) return <span className="text-slate-300">—</span>;
    const left = <>{fmtMoney(c.left)}<span className="ml-1 text-xs text-slate-400">{c.leftOrders}</span></>;
    return (
      <>
        {c.leftOrders > 0 && (href ? <Link href={href} className="font-medium text-amber-800 hover:underline">{left}</Link> : <span className="font-medium text-amber-800">{left}</span>)}
        {c.handedOrders > 0 && <div className="text-xs text-emerald-700">✓ {fmtMoney(c.handed)}</div>}
      </>
    );
  };
  return (
    <>
      <PageHeader help="fin-handover" title={<>Деньги по заказам<TestBadge /></>} subtitle="Доставленные заказы «Своей курьерской (л)», Лаки и ЗДР: сколько должны были привезти и сколько уже в кассе" />
      {!s.start ? (
        <Alert tone="blue">{manage ? <>Укажите в <Link href="/fin/setup" className="font-medium underline">«Настройке»</Link>, с какого дня считать деньги по заказам.</> : "Руководитель ещё не включил деньги по заказам."}</Alert>
      ) : (
        <>
          <SyncNote s={s} />
          {nowhere && nowhere.total.left > 0 && manage && <div className="mb-4"><Alert>{fmtMoney(nowhere.total.left)} ждут в областях, у которых нет кассы. Выберите кассу в <Link href="/fin/setup?tab=areas" className="font-medium underline">«Настройке» → «Области»</Link>.</Alert></div>}
          {noSum > 0 && <div className="mb-4"><Alert>У {noSum} заказов СРМ не показывает сумму: в таблице они посчитаны, но без денег.</Alert></div>}
          {all && (
            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Не внесено" value={fmtMoney(all.total.left)} sub={`заказов: ${all.total.leftOrders}`} tone={all.total.left ? "amber" : undefined} />
              <Stat label="Внесено за эти дни" value={fmtMoney(all.total.handed)} sub={`заказов: ${all.total.handedOrders}`} />
              <Stat label="ЗДР не внесено" value={fmtMoney(all.channels.ZDR.left)} sub={`заказов: ${all.channels.ZDR.leftOrders}`} />
              <Stat label="Лаки не внесено" value={fmtMoney(all.channels.LAKI.left)} sub={`заказов: ${all.channels.LAKI.leftOrders}`} />
            </div>
          )}
          <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <LinkButton size="sm" href={`${BASE}?to=${addDays(end, -DAYS)}`}>← Раньше</LinkButton>
            <span className="text-slate-600">{fmtDate(days[0])} — {fmtDate(end)}</span>
            {end < now && <LinkButton size="sm" href={addDays(end, DAYS) < now ? `${BASE}?to=${addDays(end, DAYS)}` : BASE}>Позже →</LinkButton>}
            <span className="ml-auto text-xs text-slate-500"><span className="text-amber-800">Жёлтое</span> — ждём деньги, рядом число заказов. <span className="text-emerald-700">✓</span> — уже в кассе</span>
          </div>
          <Card pad={false}>
            {table.length ? (
              <Table>
                <thead><tr><Th className="sticky left-0 z-10">Касса</Th><Th right>Раньше</Th>{days.map((d) => <Th key={d} right>{weekday(d)} {shortDate(d)}</Th>)}<Th right>Всего</Th></tr></thead>
                <tbody>
                  {table.map((l) => {
                    const base = l.deskId ? `${BASE}/${l.deskId}` : null;
                    return (
                      <tr key={l.deskId ?? ""} className="hover:bg-slate-50">
                        <Td className="sticky left-0 bg-white">{base ? <Link href={base} className="font-medium text-brand-700 hover:underline">{names.get(l.deskId!)}</Link> : <span className="font-medium text-amber-800">Без кассы</span>}</Td>
                        <Td right>{cell(l.older, base && `${base}?to=${addDays(days[0], -1)}`)}</Td>
                        {days.map((d) => <Td key={d} right>{cell(l.days[d], base && `${base}?from=${d}&to=${d}`)}</Td>)}
                        <Td right>{cell(l.total, base)}</Td>
                      </tr>
                    );
                  })}
                  {table.length > 1 && all && (
                    <tr className={cn("bg-slate-50 font-semibold")}><Td className="sticky left-0 bg-slate-50">Итого</Td><Td right>{cell(all.older, null)}</Td>{days.map((d) => <Td key={d} right>{cell(all.days[d], null)}</Td>)}<Td right>{cell(all.total, null)}</Td></tr>
                  )}
                </tbody>
              </Table>
            ) : <Empty>{s.at ? "Доставленных заказов за эти дни нет" : "Заказы ещё читаются из СРМ. Обновите страницу через пару минут"}</Empty>}
          </Card>
        </>
      )}
    </>
  );
}
