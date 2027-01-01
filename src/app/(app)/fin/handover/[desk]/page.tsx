import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/client";
import { FDate, FilterBar, qp, type SP } from "@/components/list";
import { Alert, Card, Empty, Field, Input, PageHeader } from "@/components/ui";
import { fmtDate, today } from "@/lib/format";
import { getDesk, knownCouriers, openOrders } from "@/lib/services/fin";
import { finPage, whoFor } from "@/lib/services/fin-access";
import { finSyncStatus } from "@/lib/services/fin-sync";
import { isDate } from "@/lib/warehouse/month";
import { handoverAction } from "../../actions";
import { SyncNote, TestBadge } from "../../parts";
import { OrdersPick } from "../../pick";

export const metadata = { title: "Внести деньги по заказам" };

export default async function DeskHandoverPage({ params, searchParams }: { params: Promise<{ desk: string }>; searchParams: Promise<SP> }) {
  const u = await finPage();
  const desk = await getDesk((await params).desk);
  const who = desk && (await whoFor(u, desk.id));
  if (!desk || !who?.see) notFound();
  const sp = await searchParams;
  const from = isDate(qp(sp, "from")) ? qp(sp, "from") : null;
  const to = isDate(qp(sp, "to")) ? qp(sp, "to") : null;
  const [orders, couriers, s] = await Promise.all([openOrders(desk, from, to), knownCouriers(desk.id), finSyncStatus()]);
  const edit = (who.work || who.manage) && desk.isActive;
  return (
    <>
      <PageHeader help="fin-handover" back={{ href: "/fin/handover", label: "Деньги по заказам" }} title={<>{desk.name}<TestBadge /></>} subtitle="Доставленные заказы, деньги по которым ещё не внесены в кассу" />
      <SyncNote s={s} />
      <FilterBar base={`/fin/handover/${desk.id}`} sp={sp}><FDate name="from" sp={sp} label="Доставлены с" /><FDate name="to" sp={sp} label="по" /></FilterBar>
      <Card title={from && from === to ? `Доставлены ${fmtDate(from)}` : "Ждём деньги"}>
        {!orders.length ? <Empty>Все деньги за эти дни уже в кассе</Empty> : (
          <ActionForm action={handoverAction}>
            <input type="hidden" name="deskId" value={desk.id} />
            <OrdersPick key={orders.map((o) => o.id).join()} orders={orders} />
            {edit ? (
              <>
                <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <Field label="Кто сдал деньги" hint="СРМ не передаёт курьера, поэтому впишите сами">
                    <Input name="courier" list="couriers" maxLength={200} autoComplete="off" />
                    <datalist id="couriers">{couriers.map((c) => <option key={c} value={c} />)}</datalist>
                  </Field>
                  <Field label="Когда внесли" required><Input type="date" name="day" required min={desk.startOn} max={today()} defaultValue={today()} /></Field>
                  <Field label="Комментарий"><Input name="comment" maxLength={300} /></Field>
                </div>
                <div className="mt-3"><SubmitButton>Внести деньги в кассу</SubmitButton></div>
              </>
            ) : <div className="mt-3"><Alert tone="blue">Вносить деньги может тот, кто ведёт эту кассу.</Alert></div>}
          </ActionForm>
        )}
      </Card>
    </>
  );
}
