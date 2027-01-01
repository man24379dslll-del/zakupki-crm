import Link from "next/link";
import { Card, cn, LinkButton, PageHeader, Stat, Table, Td, Th } from "@/components/ui";
import { handTable, sumMoney } from "@/lib/fin/rules";
import { fmtDateTime, fmtMoney, today } from "@/lib/format";
import { can, PERMS } from "@/lib/permissions";
import { deskRows, handRows, writableDesks } from "@/lib/services/fin";
import { finPage } from "@/lib/services/fin-access";
import { NoDesk, Signed, TestBadge } from "./parts";

export const metadata = { title: "Кассы" };

export default async function FinPage() {
  const u = await finPage();
  const [all, hand, mine] = await Promise.all([deskRows(u), handRows(u, today()), writableDesks(u)]);
  const wait = new Map(handTable(hand.rows, [today()]).map((l) => [l.deskId, l.total.left]));
  // закрытые кассы не мешают, пока в них пусто
  const rows = all.filter((d) => d.active || d.balance);
  const sum = (k: "balance" | "toPay" | "incoming") => sumMoney(rows.map((d) => d[k]));
  const nowhere = wait.get(null) ?? 0;
  const waiting = sumMoney([...wait.values()]);
  return (
    <>
      <PageHeader
        help="fin-desks"
        title={<>Кассы<TestBadge /></>}
        subtitle="Сколько денег должно быть в каждой кассе сейчас"
        actions={mine.length ? <><LinkButton href="/fin/transfers">Перевод</LinkButton><LinkButton href="/fin/requests/new" variant="primary">+ Заявка</LinkButton></> : undefined}
      />
      {!rows.length ? <NoDesk u={u} /> : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="В кассах" value={fmtMoney(sum("balance"), 2)} sub={rows.length > 1 ? `касс: ${rows.length}` : rows[0].name} tone={rows.some((d) => d.balance < 0) ? "red" : undefined} />
            <Stat label="Ещё не внесено по заказам" value={fmtMoney(waiting, 2)} sub={nowhere ? `без кассы: ${fmtMoney(nowhere)}` : "доставлены, деньги не в кассе"} href="/fin/handover" tone={waiting ? "amber" : undefined} />
            <Stat label="К оплате" value={fmtMoney(sum("toPay"), 2)} sub="согласовано, ещё не оплачено" href="/fin/requests?status=TO_PAY" />
            <Stat label="В пути" value={fmtMoney(sum("incoming"), 2)} sub="переводы ждут подтверждения" href="/fin/transfers?status=PATH" />
          </div>
          <Card pad={false}>
            <Table>
              <thead><tr><Th>Касса</Th><Th right>Остаток</Th><Th right>Не внесено по заказам</Th><Th right>К оплате</Th><Th right>Едет к ней</Th><Th right>На согласовании</Th><Th>Последний пересчёт</Th></tr></thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50">
                    <Td><Link href={`/fin/desks/${d.id}`} className="font-medium text-brand-700 hover:underline">{d.name}</Link><div className="text-xs text-slate-500">{d.kind === "ACCOUNT" ? "счёт" : "наличные"}{d.active ? "" : ", закрыта"} · {d.people ?? "никто не назначен"}</div></Td>
                    <Td right className={cn("font-semibold", d.balance < 0 && "text-rose-600")}>{fmtMoney(d.balance, 2)}</Td>
                    <Td right>{wait.get(d.id) ? <Link href={`/fin/handover/${d.id}`} className="text-brand-700 hover:underline">{fmtMoney(wait.get(d.id), 2)}</Link> : "—"}</Td>
                    <Td right>{d.toPay ? <Link href={`/fin/requests?desk=${d.id}&status=TO_PAY`} className="text-brand-700 hover:underline">{fmtMoney(d.toPay, 2)}</Link> : "—"}</Td>
                    <Td right>{d.incoming ? fmtMoney(d.incoming, 2) : "—"}</Td>
                    <Td right>{d.review ? <Link href={`/fin/requests?desk=${d.id}&status=REVIEW`} className="text-brand-700 hover:underline">{d.review}</Link> : "—"}</Td>
                    <Td className="whitespace-nowrap">{!d.check ? <span className="text-slate-400">не было</span> : <>{d.check.diff ? <Signed n={d.check.diff} /> : <span className="text-emerald-700">сошлось</span>}<div className="text-xs text-slate-500">{fmtDateTime(d.check.at)}</div></>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
          {can(u, PERMS.finManage) && rows.some((d) => !d.people && d.active) && <p className="mt-3 text-sm text-slate-500">Кассе без ответственного некому подтвердить перевод. Назначить можно в <Link href="/fin/setup" className="text-brand-700 hover:underline">«Настройке»</Link>.</p>}
        </>
      )}
    </>
  );
}
