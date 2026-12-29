import Link from "next/link";
import { addDays, fmtDate, today } from "@/lib/format";
import { crmStatus, crmUnknown, kitsLoaded } from "@/lib/services/crm-sync";
import { crmStart, listGoods, loadGoodsSheet, transferNo, type Transfer, type TransferLine } from "@/lib/services/goods";
import { CHANNELS, lineList, NOT_SET, type Group } from "@/lib/warehouse/channels";
import { dayKinds, fieldsOf, lineDiff, MOVES } from "@/lib/warehouse/goods";
import { isDate, monthOf, weekday } from "@/lib/warehouse/month";
import { Alert, Badge, btnClass, Card, cn, Empty, inputClass } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { FSelect, qp, withQuery, type SP } from "@/components/list";
import { DayPicker } from "../output/day-picker";
import { Sheet } from "../sheet";
import { uploadBlankAction } from "./actions";

export const Mark = ({ mark }: { mark: string | null }) => (mark ? <Badge tone={mark === "СНЯТО" ? "red" : "blue"}>{mark.toLowerCase()}</Badge> : null);
/** Минус виден сразу: такого остатка не бывает */
export const Qty = ({ n }: { n: number }) => (n ? <span className={n < 0 ? "font-semibold text-rose-700" : undefined}>{n.toLocaleString("ru-RU")}</span> : <span className="text-slate-400">0</span>);
export const FileInput = () => <input type="file" name="file" accept=".xlsx" required aria-label="Файл Excel" className={inputClass + " !py-1.5 sm:!w-80"} />;

const pick = (list: readonly string[], none: string) => [...list.map((v) => ({ value: v, label: v })), { value: NOT_SET, label: none }];
/** Фильтры «Канал» и «Линейка» */
export const GroupFilter = ({ sp, goods }: { sp: SP; goods: Group[] }) => (
  <>
    <FSelect name="channel" sp={sp} options={pick(CHANNELS, "Канал не указан")} placeholder="Все каналы" />
    <FSelect name="line" sp={sp} options={pick(lineList(goods), "Линейка не указана")} placeholder="Все линейки" />
  </>
);

export const NoGoods = () => (
  <Empty>
    Список товаров пуст. Загрузите его из своей таблицы на странице{" "}
    <Link href="/warehouse/goods/list" className="text-brand-700 hover:underline">
      «Список товаров»
    </Link>
    .
  </Empty>
);

/** Кнопки «Сегодня», «Вчера»… над вкладками с днями */
export function QuickDays({ sp, from, to }: { sp: SP; from: string; to: string }) {
  const now = today();
  const quick = [["Сегодня", now, now], ["Вчера", addDays(now, -1), addDays(now, -1)], ["7 дней", addDays(now, -6), now], ["30 дней", addDays(now, -29), now]] as const;
  return (
    <nav aria-label="За какие дни" className="mb-3 flex flex-wrap gap-2">
      {quick.map(([label, a, b]) => {
        const on = a === from && b === to;
        return <Link key={label} href={withQuery("/warehouse/goods", sp, { from: a, to: b, page: null })} scroll={false} aria-current={on || undefined} className={cn("rounded-full border px-3 py-1 text-sm", on ? "border-brand-600 bg-brand-50 font-medium text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")}>{label}</Link>;
      })}
    </nav>
  );
}

/** Что мешает считать отправки: видно, только когда есть что исправить. setup — «Настройка»: там список несвязанных и так на странице */
export async function CrmProblems({ running, setup }: { running?: boolean; setup?: boolean }) {
  const [st, un, kits] = await Promise.all([crmStatus(), crmUnknown(), kitsLoaded()]);
  const unknown = un.lines.length + un.products.length;
  return (
    <div className="mb-4 space-y-3 empty:hidden">
      {!st.configured && <Alert tone="red">Подключение к заказам СРМ не настроено: на сервере не задан ключ доступа ORDERS_MCP_TOKEN. Его добавляет администратор.</Alert>}
      {running && st.running && <Alert tone="blue">Идёт обновление из СРМ. Числа за последние дни ещё могут измениться, откройте страницу заново через минуту.</Alert>}
      {st.error && !st.running && <Alert tone="red">Последнее обновление из СРМ не удалось: {st.error}. {st.at ? "Показаны прежние данные. " : ""}Программа попробует ещё раз сама.</Alert>}
      {!kits && <Alert>Не загружен справочник наборов: без него программа не знает, сколько упаковок в наборе. <Link href="/warehouse/goods/crm/links" className="font-medium underline">Загрузить</Link></Alert>}
      {!setup && kits > 0 && unknown > 0 && (
        <Alert>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <span>Товаров из СРМ не связано со складом: {unknown}. Их отправки не считаются.</span>
            <Link href="/warehouse/goods/setup#link" className={btnClass("primary", "sm")}>Связать товары</Link>
          </div>
        </Alert>
      )}
    </div>
  );
}

export const dayParam = (sp: SP) => {
  const d = qp(sp, "date");
  return isDate(d) && d <= today() ? d : today();
};

export function DayNav({ base, date }: { base: string; date: string }) {
  const now = today();
  return (
    <div className="flex items-center gap-1">
      <Link href={`${base}?date=${addDays(date, -1)}`} className={btnClass("secondary", "sm")} aria-label="Предыдущий день">‹</Link>
      <DayPicker date={date} max={now} base={base} />
      <span className="w-6 text-sm text-slate-500">{weekday(date)}</span>
      {date < now && <Link href={`${base}?date=${addDays(date, 1)}`} className={btnClass("secondary", "sm")} aria-label="Следующий день">›</Link>}
    </div>
  );
}

/** Состояние перемещения; now — сегодня */
export function TransferStatus({ t, lines, now }: { t: Transfer; lines: TransferLine[]; now: string }) {
  if (t.deletedAt) return <Badge>отменено</Badge>;
  if (t.receivedOn) return lines.some((l) => lineDiff(l)) ? <Badge tone="red">принято, не сошлось</Badge> : <Badge tone="green">принято</Badge>;
  const days = Math.round((Date.parse(now) - Date.parse(t.sentOn)) / 86_400_000);
  return <Badge tone={days > 7 ? "amber" : "blue"}>в пути{days ? `, ${days} дн.` : ""}</Badge>;
}
export const TransferLink = ({ t }: { t: Transfer }) => <Link href={`/warehouse/goods/transfers/${t.id}`} className="font-medium text-brand-700 hover:underline">{transferNo(t.number)}</Link>;

/** Таблица ввода за день и загрузка того же из Excel */
export async function DaySheet({ kind, date, info }: { kind: "moves" | "count"; date: string; info?: { label: string; values: Record<string, string> } }) {
  const [all, values, start] = await Promise.all([listGoods(), loadGoodsSheet(kind, date), crmStart()]);
  const filled = new Set(Object.keys(values).map((k) => k.slice(0, 36)));
  const goods = all.filter((g) => g.isActive || filled.has(g.id));
  if (!goods.length) return <Card pad={false}><NoGoods /></Card>;
  // приход и отправку, внесённые до появления «Перемещений», показываем, чтобы их можно было исправить
  const old = kind === "moves" ? (["income", "sent"] as const).filter((k) => Object.keys(values).some((v) => v.endsWith(`|${k}`))).map((k) => [k, MOVES[k].label]) : [];
  const cols = [...old, ...(kind === "moves" ? dayKinds(date, start).map((k) => [k, MOVES[k].label]) : Object.entries(fieldsOf(kind)))].map(([f, label]) => ({ key: `${date}|${f}`, label }));
  return (
    <>
      <Card pad={false} className="mb-4">
        <Sheet key={date} kind={kind} month={monthOf(date)} draftKey={date} head="Товар" search info={info} rows={goods.map((g) => ({ id: g.id, name: g.name, sub: [g.category, g.mark?.toLowerCase()].filter(Boolean).join(" · ") || null }))} cols={cols} values={values} rowTotals={false} />
      </Card>
      <Card title={`Через Excel: ${fmtDate(date)}`}>
        <p className="mb-3 text-sm text-slate-600">
          <a href={`/api/warehouse/goods?blank=${kind}&date=${date}`} className="font-medium text-brand-700 hover:underline">Скачайте бланк</a>, заполните и загрузите обратно. Подойдёт и ваш файл, если в нём есть столбец «Товар» и столбцы с такими же названиями, как в таблице выше.
        </p>
        <ActionForm key={`${kind}-${date}`} action={uploadBlankAction} resetOnOk>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="date" value={date} />
          <div className="flex flex-wrap items-center gap-2">
            <FileInput />
            <SubmitButton>Загрузить</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
