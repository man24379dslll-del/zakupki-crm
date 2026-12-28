import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { addDays, fmtDate, fmtDateTime, fmtQty, today } from "@/lib/format";
import { normKey } from "@/lib/normalize";
import { crmReport, crmStatus, crmUnknown, kitsLoaded } from "@/lib/services/crm-sync";
import { crmStart } from "@/lib/services/goods";
import { weekday } from "@/lib/warehouse/month";
import { Alert, Badge, btnClass, Card, Empty, Input, PageHeader, Stat, Table, Th } from "@/components/ui";
import { ActionForm, ExpandableRow, SubmitButton } from "@/components/client";
import { FilterBar, qp, SearchInput, type SP } from "@/components/list";
import { TestBadge } from "../../parts";
import { period } from "../view";
import { setCrmStartAction, syncCrmAction } from "./actions";

export const metadata = { title: "Отправки из СРМ" };

function StartCard({ start }: { start: string | null }) {
  return (
    <Card title={start ? `Остатки меняются по заказам СРМ с ${fmtDate(start)}` : "Остатки пока не меняются"} className="mb-4">
      <p className="mb-3 text-sm text-slate-600">
        {start
          ? "С этого дня «Отправлено» и «Возвраты» в остатках берутся отсюда, вручную их не вносят."
          : "Сейчас программа только показывает, что ушло и вернулось. Сверьте числа ниже со своими. Потом сделайте настоящий пересчёт склада и выберите следующий за ним день: с него остатки начнут меняться сами."}
      </p>
      <div className="flex flex-wrap items-start gap-3">
        <ActionForm key={start ?? "off"} action={setCrmStartAction}>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <label className="flex items-center gap-2">Списывать с <Input type="date" name="day" required defaultValue={start ?? addDays(today(), 1)} className="!w-40" /></label>
            <SubmitButton variant={start ? "secondary" : "primary"}>{start ? "Изменить день" : "Начать списывать"}</SubmitButton>
          </div>
        </ActionForm>
        {start && (
          <ActionForm action={setCrmStartAction}>
            <input type="hidden" name="off" value="1" />
            <SubmitButton variant="ghost">Выключить</SubmitButton>
          </ActionForm>
        )}
      </div>
    </Card>
  );
}

export default async function CrmPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePagePerm(PERMS.whGoods);
  const sp = await searchParams;
  const [st, start, un, kits] = await Promise.all([crmStatus(), crmStart(), crmUnknown(), kitsLoaded()]);
  const p = period(qp(sp, "from"), qp(sp, "to"));
  const to = p.to;
  // раньше первого дня данные приблизительные, они только для среднего расхода
  const from = st.first && p.from < st.first ? st.first : p.from;
  const { rows: all, orders } = await crmReport(from, to);
  const words = normKey(qp(sp, "q")).split(" ").filter(Boolean);
  const rows = all.filter((r) => words.every((w) => normKey(r.name).includes(w)));
  const sum = (k: "shipped" | "returned") => rows.reduce((a, r) => a + r[k], 0);
  const unknown = un.lines.length + un.products.length;
  return (
    <>
      <PageHeader
        help="wh-crm"
        title={<>Отправки из СРМ<TestBadge /></>}
        subtitle={`Почта, 5Post и CDEK. ${st.at ? `Обновлено ${fmtDateTime(st.at)}, дальше само раз в час` : "Данных ещё нет"}`}
        actions={
          <>
            <Link href="/warehouse/goods/crm/links" className={btnClass()}>Связь товаров</Link>
            {st.configured && <ActionForm action={syncCrmAction}><SubmitButton>Обновить из СРМ</SubmitButton></ActionForm>}
          </>
        }
      />
      <div className="mb-4 space-y-3 empty:hidden">
        {!st.configured && <Alert tone="red">Подключение к заказам СРМ не настроено: на сервере не задан ключ доступа ORDERS_MCP_TOKEN. Его добавляет администратор.</Alert>}
        {st.running && <Alert tone="blue">Идёт обновление из СРМ. Числа за последние дни ещё могут измениться, откройте страницу заново через минуту.</Alert>}
        {st.error && !st.running && <Alert tone="red">Последнее обновление не удалось: {st.error}. {st.at ? "Показаны прежние данные. " : ""}Программа попробует ещё раз сама.</Alert>}
        {!kits && <Alert>Не загружен справочник наборов: без него программа не знает, сколько упаковок в наборе. <Link href="/warehouse/goods/crm/links" className="font-medium underline">Загрузить</Link></Alert>}
        {kits > 0 && unknown > 0 && <Alert>Программа не знает, с какого товара склада списывать: {unknown}. Пока их не свяжут, остаток по ним не меняется. <Link href="/warehouse/goods/crm/links" className="font-medium underline">Связать</Link></Alert>}
      </div>
      {st.first && <StartCard start={start} />}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Заказов отправлено" value={fmtQty(orders.sent)} sub={from === to ? fmtDate(from) : `${fmtDate(from)} – ${fmtDate(to)}`} />
        <Stat label="Отправлено, шт." value={fmtQty(sum("shipped"))} sub="в таблице ниже" />
        <Stat label="Заказов вернулось" value={fmtQty(orders.returned)} />
        <Stat label="Вернулось, шт." value={fmtQty(sum("returned"))} sub="в таблице ниже" />
      </div>
      <FilterBar base="/warehouse/goods/crm" sp={sp}>
        <SearchInput sp={sp} placeholder="Товар…" />
        <label className="flex items-center gap-1 text-sm text-slate-600">с <Input type="date" name="from" defaultValue={from} min={st.first ?? undefined} max={to} className="!w-40 !py-1" /></label>
        <label className="flex items-center gap-1 text-sm text-slate-600">по <Input type="date" name="to" defaultValue={to} max={today()} className="!w-40 !py-1" /></label>
      </FilterBar>
      <Card pad={false}>
        {rows.length ? (
          <Table>
            <thead><tr><Th>Товар</Th><Th right>Отправлено</Th><Th right>Возвраты</Th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <ExpandableRow
                  key={r.id}
                  cols={3}
                  cells={[
                    <span key="n" className="font-medium">{r.name} {r.state === "none" && <Link href="/warehouse/goods/crm/links"><Badge tone="amber">не связан</Badge></Link>}{r.state === "skip" && <Badge>не ведётся</Badge>}</span>,
                    r.shipped ? fmtQty(r.shipped) : "—",
                    r.returned ? fmtQty(r.returned) : "—",
                  ]}
                  detail={
                    <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-slate-600">
                      {r.days.map((d) => (
                        <li key={d.date} className="whitespace-nowrap">{fmtDate(d.date).slice(0, 5)}, {weekday(d.date)}: {[d.shipped && `отправлено ${fmtQty(d.shipped)}`, d.returned && `вернулось ${fmtQty(d.returned)}`].filter(Boolean).join(", ")}</li>
                      ))}
                    </ul>
                  }
                />
              ))}
            </tbody>
          </Table>
        ) : <Empty>{all.length ? "Ничего не найдено" : st.first ? `За эти дни отправок и возвратов нет. Данные есть с ${fmtDate(st.first)}` : "Здесь появятся отправки и возвраты по заказам СРМ"}</Empty>}
      </Card>
    </>
  );
}
