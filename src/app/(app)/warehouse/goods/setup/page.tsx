import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { addDays, fmtDate, fmtDateTime, fmtQty, today } from "@/lib/format";
import { crmLinks, crmStatus, crmUnknown, kitsLoaded, stockDays } from "@/lib/services/crm-sync";
import { crmStart, listGoods } from "@/lib/services/goods";
import { isSingle, lineKey, packsInName, suggestKit } from "@/lib/warehouse/crm";
import { MAX_STOCK_DAYS } from "@/lib/warehouse/need";
import { Badge, btnClass, Card, Empty, Input, PageHeader, Select } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { TestBadge } from "../../parts";
import { saveKitAction, saveLinkAction, saveStockDaysAction, setCrmStartAction, syncCrmAction } from "../crm/actions";
import { CrmProblems } from "../parts";

export const metadata = { title: "Настройка склада" };
const LINKS = "/warehouse/goods/crm/links";

export default async function SetupPage() {
  await requirePagePerm(PERMS.whGoods);
  const [st, start, un, kits, days, goods, lines] = await Promise.all([crmStatus(), crmStart(), crmUnknown(), kitsLoaded(), stockDays(), listGoods(), crmLinks()]);
  const unknown = un.lines.length + un.products.length;
  const now = today();
  const options = goods.filter((g) => g.isActive).map((g) => ({ value: g.id, label: g.name }));
  const names = lines.map((l) => l.name);
  /** Набор с понятным названием: товар и число упаковок уже подставлены, остаётся проверить */
  const guess = (name: string) => {
    const hint = suggestKit(name, names);
    const own = hint ? null : suggestKit(name, options.map((o) => o.label));
    const linked = hint && lines.find((l) => l.key === lineKey(hint.line))?.links.find((x) => x.since <= now)?.goodsId;
    return { qty: packsInName(name) ?? 1, goodsId: linked || options.find((o) => o.label === own?.line)?.value || "" };
  };
  const text = "mb-3 text-sm text-slate-600";
  const row = "grid gap-x-4 gap-y-2 px-4 py-3 lg:grid-cols-[minmax(0,3fr)_6rem_minmax(0,7fr)] lg:items-center";
  return (
    <>
      <PageHeader help="wh-crm" title={<>Настройка<TestBadge /></>} subtitle="Сколько держать, с какого дня списывать и с какого товара" />
      <CrmProblems running setup />
      <div className="mb-4 grid gap-4 lg:grid-cols-3">
        <Card title="Сколько дней держать запас">
          <p className={text}>По этим дням считаются столбец «Держать» и пометки «мало» и «много».</p>
          <ActionForm key={`${days.min}-${days.max}`} action={saveStockDaysAction}>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <label className="flex items-center gap-2">от <Input type="number" name="min" min={1} max={MAX_STOCK_DAYS} required defaultValue={days.min} className="!w-20" /></label>
              <label className="flex items-center gap-2">до <Input type="number" name="max" min={1} max={MAX_STOCK_DAYS} required defaultValue={days.max} className="!w-20" /></label>
              <span>дней</span>
              <SubmitButton variant="secondary">Сохранить</SubmitButton>
            </div>
          </ActionForm>
        </Card>
        <Card title="Списание по заказам" actions={start ? <Badge tone="green">{start > now ? "начнётся" : "идёт"} с {fmtDate(start)}</Badge> : <Badge>выключено</Badge>}>
          <p className={text}>{start ? "Отправки и возвраты сами меняют остаток. Вручную вносят только брак." : "Отправки и возвраты видны, но остаток не меняют. Сделайте пересчёт и выберите следующий за ним день."}</p>
          {st.first ? (
            <div className="flex flex-wrap items-start gap-2">
              <ActionForm key={start ?? "off"} action={setCrmStartAction}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <label className="flex items-center gap-2">с <Input type="date" name="day" required defaultValue={start ?? addDays(now, 1)} className="!w-40" /></label>
                  <SubmitButton variant="secondary">{start ? "Изменить день" : "Начать списывать"}</SubmitButton>
                </div>
              </ActionForm>
              {start && (
                <ActionForm action={setCrmStartAction}>
                  <input type="hidden" name="off" value="1" />
                  <SubmitButton variant="ghost">Выключить</SubmitButton>
                </ActionForm>
              )}
            </div>
          ) : <p className="text-sm text-slate-500">Заказов из СРМ ещё нет.</p>}
        </Card>
        <Card title="Заказы из СРМ">
          <p className={text}>Почта, 5Post и CDEK. {st.at ? `Обновлено ${fmtDateTime(st.at)}, дальше само раз в час.` : "Данных ещё нет."}</p>
          <div className="flex flex-wrap items-start gap-2">
            {st.configured && <ActionForm action={syncCrmAction}><SubmitButton variant="secondary">Обновить сейчас</SubmitButton></ActionForm>}
            <Link href="/warehouse/goods/crm" className={btnClass()}>Сверить отправки</Link>
          </div>
        </Card>
      </div>

      <div id="link" className="scroll-mt-20">
        <Card pad={false} title={unknown ? `Связать товары: ${unknown}` : "Связь товаров с СРМ"} actions={<Link href={LINKS} className="text-sm font-medium text-brand-700 hover:underline">Все связи и справочник наборов</Link>}>
          {unknown ? (
            <>
              <div className="border-b border-slate-100 px-4 py-3 text-sm text-slate-600">
                <p>Эти товары продают в СРМ, но программа не знает, с какого товара склада их списывать.</p>
                <ul className="mt-1.5 space-y-0.5">
                  <li><b className="font-medium text-slate-800">Есть в списке склада</b> — выберите его в поле и нажмите «Связать».</li>
                  <li><b className="font-medium text-slate-800">На складе есть, а в списке нет</b> — нажмите «Новый товар»: он добавится под тем же названием.</li>
                  <li><b className="font-medium text-slate-800">Склад его не считает</b> — нажмите «Не вести».</li>
                </ul>
              </div>
              <div className="hidden gap-x-4 border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 lg:grid lg:grid-cols-[minmax(0,3fr)_6rem_minmax(0,7fr)]">
                <span>Товар в СРМ</span><span className="text-right">За месяц</span><span>Списывать с товара склада</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {un.lines.map((l) => (
                  <li key={l.key} className={row}>
                    <span className="font-medium text-slate-800">{l.name}</span>
                    <span className="text-sm tabular-nums text-slate-500 lg:text-right">{fmtQty(l.qty)} шт.</span>
                    <ActionForm action={saveLinkAction}>
                      <input type="hidden" name="key" value={l.key} />
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="w-full sm:w-auto sm:min-w-48 sm:flex-1"><Select name="goodsId" searchable options={options} placeholder="Начните вводить название" /></div>
                        <SubmitButton>Связать</SubmitButton>
                        <SubmitButton variant="secondary" name="what" value="new">Новый товар</SubmitButton>
                        <SubmitButton variant="ghost" name="what" value="skip">Не вести</SubmitButton>
                      </div>
                    </ActionForm>
                  </li>
                ))}
                {un.products.map((p) => {
                  const g = guess(p.name);
                  return (
                    <li key={p.id} className={row}>
                      <span className="font-medium text-slate-800">{p.name}</span>
                      <span className="text-sm tabular-nums text-slate-500 lg:text-right">{fmtQty(p.qty)} шт.</span>
                      <ActionForm action={saveKitAction}>
                        <input type="hidden" name="id" value={p.id} />
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="w-full sm:w-auto sm:min-w-48 sm:flex-1"><Select name="goods1" searchable options={options} placeholder="Начните вводить название" defaultValue={g.goodsId} /></div>
                          <label className="flex items-center gap-2 text-sm text-slate-600">упаковок <Input type="number" name="qty1" min={1} max={100} defaultValue={g.qty} className="!w-20" /></label>
                          <SubmitButton>Связать</SubmitButton>
                          {isSingle(p.name) ? <SubmitButton variant="secondary" name="what" value="new">Новый товар</SubmitButton> : <Link href={`${LINKS}?kit=${p.id}`} className={btnClass()}>Несколько товаров</Link>}
                          <SubmitButton variant="ghost" name="what" value="skip">Не вести</SubmitButton>
                        </div>
                      </ActionForm>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <Empty>{kits ? "Все проданные товары связаны со складом" : <>Загрузите справочник наборов на странице <Link href={LINKS} className="text-brand-700 hover:underline">«Все связи»</Link></>}</Empty>
          )}
        </Card>
      </div>
    </>
  );
}
