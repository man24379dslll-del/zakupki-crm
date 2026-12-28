import Link from "next/link";
import { requirePagePerm } from "@/lib/auth";
import { PERMS } from "@/lib/permissions";
import { addDays, fmtDate, fmtDateTime, fmtQty, today } from "@/lib/format";
import { crmStatus, crmUnknown, kitsLoaded, stockDays } from "@/lib/services/crm-sync";
import { crmStart } from "@/lib/services/goods";
import { MAX_STOCK_DAYS } from "@/lib/warehouse/need";
import { btnClass, Card, Input, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { TestBadge } from "../../parts";
import { saveStockDaysAction, setCrmStartAction, syncCrmAction } from "../crm/actions";
import { CrmProblems } from "../parts";

export const metadata = { title: "Настройка остатков" };

export default async function SetupPage() {
  await requirePagePerm(PERMS.whGoods);
  const [st, start, un, kits, days] = await Promise.all([crmStatus(), crmStart(), crmUnknown(), kitsLoaded(), stockDays()]);
  const unknown = un.lines.length + un.products.length;
  const text = "mb-3 text-sm text-slate-600";
  return (
    <>
      <PageHeader help="wh-crm" back={{ href: "/warehouse/goods", label: "Остатки" }} title={<>Настройка<TestBadge /></>} subtitle="Откуда берутся отправки, какой держать запас и с какого дня списывать" />
      <CrmProblems running />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Заказы из СРМ">
          <p className={text}>Почта, 5Post и CDEK. {st.at ? `Обновлено ${fmtDateTime(st.at)}, дальше само раз в час.` : "Данных ещё нет."}</p>
          <div className="flex flex-wrap items-start gap-2">
            {st.configured && <ActionForm action={syncCrmAction}><SubmitButton variant="secondary">Обновить сейчас</SubmitButton></ActionForm>}
            <Link href="/warehouse/goods/crm" className={btnClass()}>Сверить отправки</Link>
          </div>
        </Card>
        <Card title="Связь товаров с СРМ">
          <p className={text}>{unknown ? `Не связано со складом: ${unknown}. Расход по этим товарам не считается.` : kits ? "Все проданные товары связаны со складом." : "Справочник наборов ещё не загружен."} {kits > 0 && `Состав известен у товаров СРМ: ${fmtQty(kits)}.`}</p>
          <Link href="/warehouse/goods/crm/links" className={btnClass(unknown || !kits ? "primary" : "secondary")}>{unknown ? "Связать" : "Открыть"}</Link>
        </Card>
        <Card title="Сколько дней держать запас">
          <p className={text}>Общее для всех товаров. По этим дням считаются столбец «Держать» и пометки «мало» и «много».</p>
          <ActionForm key={`${days.min}-${days.max}`} action={saveStockDaysAction}>
            <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
              <label className="flex items-center gap-2">от <Input type="number" name="min" min={1} max={MAX_STOCK_DAYS} required defaultValue={days.min} className="!w-20" /></label>
              <label className="flex items-center gap-2">до <Input type="number" name="max" min={1} max={MAX_STOCK_DAYS} required defaultValue={days.max} className="!w-20" /></label>
              <span>дней</span>
              <SubmitButton variant="secondary">Сохранить</SubmitButton>
            </div>
          </ActionForm>
        </Card>
        {st.first && (
          <Card title={start ? `Остатки списываются по заказам с ${fmtDate(start)}` : "Списание по заказам выключено"}>
            <p className={text}>
              {start
                ? "С этого дня «Отправлено» и «Возвраты» берутся из заказов СРМ, вручную их не вносят."
                : "Отправки и возвраты из СРМ видны, но остаток не меняют. Чтобы он менялся сам, сделайте пересчёт склада и выберите следующий за ним день."}
            </p>
            <div className="flex flex-wrap items-start gap-3">
              <ActionForm key={start ?? "off"} action={setCrmStartAction}>
                <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                  <label className="flex items-center gap-2">Списывать с <Input type="date" name="day" required defaultValue={start ?? addDays(today(), 1)} className="!w-40" /></label>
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
          </Card>
        )}
      </div>
    </>
  );
}
