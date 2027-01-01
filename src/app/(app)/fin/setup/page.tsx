import { ActionForm, ConfirmButton, SubmitButton } from "@/components/client";
import { qp, type SP } from "@/components/list";
import { Alert, Badge, Card, Empty, Field, Input, PageHeader, Select, Table, Tabs, Td, Th } from "@/components/ui";
import { db, schema } from "@/db";
import { DIRECTION_LABEL, suggestDesk } from "@/lib/fin/rules";
import { addDays, fmtMoney, today } from "@/lib/format";
import { activeDesks, articles, deskPeople, deskRows, finAreas, finStart, freeWarehouses, getDesk, ORDERS_ARTICLE, regionStats, type Desk } from "@/lib/services/fin";
import { finPage } from "@/lib/services/fin-access";
import { finSyncStatus, MAX_BACK } from "@/lib/services/fin-sync";
import { desksFromStockAction, saveAreasAction, saveArticleAction, saveCityAction, saveDeskAction, saveStartAction } from "../actions";
import { SyncNote, TestBadge } from "../parts";

export const metadata = { title: "Настройка касс" };
const BASE = "/fin/setup";

export default async function SetupPage({ searchParams }: { searchParams: Promise<SP> }) {
  const u = await finPage(true);
  const sp = await searchParams;
  const tab = ["areas", "articles"].includes(qp(sp, "tab")) ? qp(sp, "tab") : "desks";
  return (
    <>
      <PageHeader help="fin-setup" title={<>Настройка<TestBadge /></>} subtitle="Кассы, кто их ведёт, какие области куда сдают деньги" />
      <Tabs base={BASE} current={tab} tabs={[{ key: "desks", label: "Кассы" }, { key: "areas", label: "Области" }, { key: "articles", label: "Статьи" }]} />
      {tab === "desks" ? <DesksTab u={u} edit={qp(sp, "desk")} /> : tab === "areas" ? <AreasTab /> : <ArticlesTab />}
    </>
  );
}

function DeskForm({ d, people, who }: { d?: Desk; people: { id: string; name: string }[]; who: string[] }) {
  return (
    <ActionForm action={saveDeskAction} resetOnOk={!d}>
      {d && <input type="hidden" name="id" value={d.id} />}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Название" required><Input name="name" required maxLength={80} defaultValue={d?.name ?? ""} placeholder="Город или счёт" /></Field>
        <Field label="Вид"><Select name="kind" defaultValue={d?.kind ?? "CASH"} options={[{ value: "CASH", label: "Наличные" }, { value: "ACCOUNT", label: "Счёт" }]} /></Field>
        <Field label="С какого дня ведём" required><Input type="date" name="startOn" required max={today()} defaultValue={d?.startOn ?? today()} /></Field>
        <Field label="Сколько было утром этого дня, ₽" required><Input name="startSum" inputMode="decimal" required defaultValue={d ? Number(d.startSum).toFixed(2).replace(".", ",") : "0"} /></Field>
      </div>
      <div className="mt-3">
        <div className="mb-1 text-xs font-medium text-slate-600">Кто ведёт</div>
        {people.length ? <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">{people.map((p) => <label key={p.id} className="flex items-center gap-1.5"><input type="checkbox" name="user" value={p.id} defaultChecked={who.includes(p.id)} />{p.name}</label>)}</div> : <p className="text-sm text-slate-500">Пока некого назначить. В «Пользователях» отметьте сотруднику право «Фин СРМ: вести свою кассу».</p>}
      </div>
      {d && <label className="mt-3 flex items-center gap-1.5 text-sm"><input type="checkbox" name="isActive" value="1" defaultChecked={d.isActive} />Касса действует</label>}
      <div className="mt-3"><SubmitButton size="sm">{d ? "Сохранить" : "Создать кассу"}</SubmitButton></div>
    </ActionForm>
  );
}

async function DesksTab({ u, edit }: { u: Parameters<typeof deskRows>[0]; edit: string }) {
  const [rows, people, free, links, start, s] = await Promise.all([deskRows(u), deskPeople(), freeWarehouses(), db.select().from(schema.finDeskUsers), finStart(), finSyncStatus()]);
  const full = new Map((await Promise.all(rows.map((r) => getDesk(r.id)))).map((d) => [d!.id, d!]));
  return (
    <div className="space-y-4">
      <Card title="Деньги по заказам">
        <p className="mb-3 text-sm text-slate-600">С этого дня программа ждёт деньги по доставленным заказам Лаки и ЗДР. Дни раньше должны быть уже сданы.</p>
        <ActionForm action={saveStartAction} className="mb-3 flex flex-wrap items-end gap-2">
          <Field label="Считать с"><Input type="date" name="start" required min={addDays(today(), -MAX_BACK)} max={today()} defaultValue={start ?? today()} /></Field>
          <SubmitButton variant="secondary">{start ? "Изменить" : "Включить"}</SubmitButton>
        </ActionForm>
        {start && <SyncNote s={s} />}
      </Card>
      {free.length > 0 && (
        <Card title="Создать кассы по складам Lucky Stock">
          <ActionForm action={desksFromStockAction}>
            <div className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-3 lg:grid-cols-5">{free.map((w) => <label key={w.id} className="flex items-center gap-1.5"><input type="checkbox" name="warehouse" value={w.id} />{w.name}</label>)}</div>
            <div className="flex flex-wrap items-end gap-2"><Field label="С какого дня ведём"><Input type="date" name="startOn" required max={today()} defaultValue={start ?? today()} /></Field><SubmitButton>Создать отмеченные</SubmitButton></div>
          </ActionForm>
        </Card>
      )}
      <Card title={`Кассы (${rows.length})`}>
        {rows.length ? (
          <ul className="divide-y divide-slate-100">
            {rows.map((r) => (
              <li key={r.id} className="py-2">
                <details open={edit === r.id}>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm"><b className="font-medium text-slate-900">{r.name}</b>{r.kind === "ACCOUNT" && <Badge>счёт</Badge>}{!r.active && <Badge>закрыта</Badge>}<span className={r.people ? "text-slate-500" : "text-amber-800"}>{r.people ?? "никто не назначен"}</span><span className="ml-auto tabular-nums text-slate-600">{fmtMoney(r.balance, 2)}</span></summary>
                  <div className="mt-3 rounded-lg bg-slate-50 p-3"><DeskForm d={full.get(r.id)} people={people} who={links.filter((l) => l.deskId === r.id).map((l) => l.userId)} /></div>
                </details>
              </li>
            ))}
          </ul>
        ) : <Empty>Касс пока нет</Empty>}
      </Card>
      <Card title="Новая касса"><DeskForm people={people} who={[]} /></Card>
    </div>
  );
}

async function AreasTab() {
  const [stats, areas, desks] = await Promise.all([regionStats(), finAreas(), activeDesks()]);
  const set = new Map(areas.filter((a) => !a.city).map((a) => [a.region, a.deskId]));
  // область, у которой касса закрыта или давно не было заказов, тоже видна
  const regions = [...stats, ...[...set.keys()].filter((r) => !stats.some((s) => s.region === r)).map((region) => ({ region, orders: 0, sum: 0 }))];
  const cities = areas.filter((a) => a.city);
  const names = new Map(desks.map((d) => [d.id, d.name]));
  const options = desks.map((d) => ({ value: d.id, label: d.name }));
  if (!desks.length) return <Alert tone="blue">Сначала создайте кассы на вкладке «Кассы».</Alert>;
  if (!regions.length) return <Alert tone="blue">Областей пока нет: они появятся, когда программа прочитает заказы из СРМ.</Alert>;
  const guess = regions.filter((r) => !set.has(r.region) && suggestDesk(r.region, desks)).length;
  return (
    <div className="space-y-4">
      <Card title="Какая область в какую кассу сдаёт деньги">
        {guess > 0 && <div className="mb-3"><Alert tone="blue">Для {guess} областей касса подобрана по названию города (отмечено «подсказка»). Проверьте и нажмите «Сохранить».</Alert></div>}
        <ActionForm action={saveAreasAction}>
          <Table>
            <thead><tr><Th>Область</Th><Th right>Заказов</Th><Th right>Сумма</Th><Th>Касса</Th></tr></thead>
            <tbody>
              {regions.map((r) => {
                const saved = set.get(r.region);
                const tip = saved ? null : suggestDesk(r.region, desks);
                return <tr key={r.region}><Td>{r.region || <i>не указана в СРМ</i>}</Td><Td right>{r.orders}</Td><Td right>{fmtMoney(r.sum)}</Td><Td><div className="flex items-center gap-2"><div className="w-56"><Select name={`d:${r.region}`} defaultValue={saved ?? tip ?? ""} placeholder="Не выбрана" options={options} /></div>{tip && <Badge tone="blue">подсказка</Badge>}</div></Td></tr>;
              })}
            </tbody>
          </Table>
          <div className="mt-3"><SubmitButton>Сохранить</SubmitButton></div>
        </ActionForm>
      </Card>
      <Card title="Города-исключения">
        <p className="mb-3 text-sm text-slate-600">Если город сдаёт деньги не туда, куда вся область.</p>
        {cities.length > 0 && <ul className="mb-4 space-y-1.5 text-sm">{cities.map((c) => <li key={c.region + c.city} className="flex flex-wrap items-center gap-2"><b className="font-medium">{c.city}</b><span className="text-slate-500">{c.region}</span>→ {names.get(c.deskId) ?? "закрытая касса"}<ConfirmButton action={saveCityAction} question="Убрать исключение?" hidden={{ what: "remove", region: c.region, city: c.city }}>✕</ConfirmButton></li>)}</ul>}
        <ActionForm action={saveCityAction} resetOnOk className="grid grid-cols-1 items-end gap-3 sm:grid-cols-4">
          <Field label="Область"><Select name="region" required placeholder="Выберите" options={regions.filter((r) => r.region).map((r) => ({ value: r.region, label: r.region }))} /></Field>
          <Field label="Город, как в СРМ"><Input name="city" required maxLength={120} /></Field>
          <Field label="Касса"><Select name="deskId" required placeholder="Выберите" options={options} /></Field>
          <div><SubmitButton variant="secondary">Добавить</SubmitButton></div>
        </ActionForm>
      </Card>
    </div>
  );
}

async function ArticlesTab() {
  const list = await articles();
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(["OUT", "IN"] as const).map((d) => (
        <Card key={d} title={DIRECTION_LABEL[d]}>
          <ul className="mb-4 space-y-1.5 text-sm">
            {list.filter((a) => a.direction === d).map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2"><span className={a.isActive ? "" : "text-slate-400 line-through"}>{a.name}</span>{a.name !== ORDERS_ARTICLE && <ActionForm action={saveArticleAction}><input type="hidden" name="id" value={a.id} /><SubmitButton size="sm" variant="ghost">{a.isActive ? "Скрыть" : "Вернуть"}</SubmitButton></ActionForm>}</li>
            ))}
          </ul>
          <ActionForm action={saveArticleAction} resetOnOk className="flex flex-wrap gap-2"><input type="hidden" name="direction" value={d} /><Input name="name" required maxLength={80} placeholder="Новая статья" aria-label="Новая статья" className="max-w-xs" /><SubmitButton variant="secondary">Добавить</SubmitButton></ActionForm>
        </Card>
      ))}
    </div>
  );
}
