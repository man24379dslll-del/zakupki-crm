import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/client";
import { FDate, FilterBar, qp, type SP } from "@/components/list";
import { Card, cn, Empty, Field, Input, LinkButton, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { requestNo, sumMoney, transferNo } from "@/lib/fin/rules";
import { addDays, fmtDate, fmtDateTime, fmtMoney, today } from "@/lib/format";
import { balanceOf, deskChecks, deskLedger, getDesk } from "@/lib/services/fin";
import { finPage, whoFor } from "@/lib/services/fin-access";
import { isDate } from "@/lib/warehouse/month";
import { checkAction } from "../../actions";
import { Signed, TestBadge } from "../../parts";

export const metadata = { title: "Касса" };

export default async function DeskPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<SP> }) {
  const u = await finPage();
  const desk = await getDesk((await params).id);
  const who = desk && (await whoFor(u, desk.id));
  if (!desk || !who?.see) notFound();
  const sp = await searchParams;
  const to = isDate(qp(sp, "to")) ? qp(sp, "to") : today();
  const wanted = isDate(qp(sp, "from")) ? qp(sp, "from") : addDays(today(), -30);
  const from = wanted < desk.startOn ? desk.startOn : wanted;
  const [balance, ledger, checks] = await Promise.all([balanceOf(desk.id), deskLedger(desk, from, to), deskChecks(desk.id)]);
  const income = sumMoney(ledger.moves.map((m) => Math.max(0, m.sum)));
  const outcome = sumMoney(ledger.moves.map((m) => Math.min(0, m.sum)));
  let left = ledger.open;
  const rows = ledger.moves.map((m) => ({ ...m, left: (left = sumMoney([left, m.sum])) })).reverse();
  const edit = (who.work || who.manage) && desk.isActive;
  return (
    <>
      <PageHeader help="fin-check" back={{ href: "/fin", label: "Кассы" }} title={<>{desk.name}<TestBadge /></>} subtitle={`${desk.kind === "ACCOUNT" ? "Счёт" : "Наличные"} · ведётся с ${fmtDate(desk.startOn)}, было ${fmtMoney(desk.startSum, 2)}`} actions={edit ? <><LinkButton href={`/fin/handover/${desk.id}`}>Деньги по заказам</LinkButton><LinkButton href={`/fin/requests/new?desk=${desk.id}`} variant="primary">+ Заявка</LinkButton></> : undefined} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Сейчас в кассе" value={fmtMoney(balance, 2)} tone={balance < 0 ? "red" : undefined} sub="столько должно быть на руках" />
        <Stat label={`Было на ${fmtDate(from)}`} value={fmtMoney(ledger.open, 2)} sub="утром" />
        <Stat label="Пришло" value={fmtMoney(income, 2)} sub="за выбранные дни" />
        <Stat label="Ушло" value={fmtMoney(-outcome, 2)} sub="за выбранные дни" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <FilterBar base={`/fin/desks/${desk.id}`} sp={sp}><FDate name="from" sp={{ from }} label="С" /><FDate name="to" sp={{ to }} label="по" /></FilterBar>
          <Card pad={false} title="Движение денег">
            {rows.length ? (
              <Table>
                <thead><tr><Th>День</Th><Th>Что</Th><Th right>Сумма</Th><Th right>Стало</Th></tr></thead>
                <tbody>
                  {rows.map((m) => (
                    <tr key={m.kind + m.ref} className="hover:bg-slate-50">
                      <Td className="whitespace-nowrap">{fmtDate(m.day)}</Td>
                      <Td>{m.kind === "request" ? <Link href={`/fin/requests/${m.ref}`} className="font-medium text-brand-700 hover:underline">{requestNo(m.number)}</Link> : <Link href={`/fin/transfers?desk=${desk.id}`} className="font-medium text-brand-700 hover:underline">{transferNo(m.number)}</Link>} {m.what}{m.who && <div className="text-xs text-slate-500">{m.who}</div>}</Td>
                      <Td right><Signed n={m.sum} /></Td>
                      <Td right className={cn(m.left < 0 && "text-rose-600")}>{fmtMoney(m.left, 2)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            ) : <Empty>За эти дни движения не было</Empty>}
          </Card>
        </div>
        <Card title="Пересчёт">
          {edit && (
            <ActionForm action={checkAction} resetOnOk className="mb-4">
              <input type="hidden" name="deskId" value={desk.id} />
              <Field label={desk.kind === "ACCOUNT" ? "Сколько на счёте, ₽" : "Сколько денег на руках, ₽"} required><Input name="counted" inputMode="decimal" required /></Field>
              <Field label="Комментарий" className="mt-2"><Input name="comment" maxLength={300} placeholder="Если не сошлось — почему" /></Field>
              <div className="mt-3"><SubmitButton size="sm">Записать</SubmitButton></div>
            </ActionForm>
          )}
          {checks.length ? (
            <ul className="space-y-2 text-sm">
              {checks.map((c) => {
                const gap = sumMoney([c.counted, -Number(c.expected)]);
                return <li key={c.id} className="border-t border-slate-100 pt-2"><div className="flex justify-between gap-2"><span>{fmtMoney(c.counted, 2)}</span>{gap ? <Signed n={gap} /> : <span className="text-emerald-700">сошлось</span>}</div><div className="text-xs text-slate-500">{fmtDateTime(c.created_at)}, {c.who}{c.comment && ` · ${c.comment}`}</div></li>;
              })}
            </ul>
          ) : <p className="text-sm text-slate-500">Пересчётов пока не было</p>}
        </Card>
      </div>
    </>
  );
}
