import Link from "next/link";
import { addDays, fmtDate, today } from "@/lib/format";
import { listGoods, loadGoodsSheet } from "@/lib/services/goods";
import { fieldsOf, type GoodsSheet } from "@/lib/warehouse/goods";
import { isDate, monthOf, weekday } from "@/lib/warehouse/month";
import { Badge, btnClass, Card, Empty, inputClass } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client";
import { qp, type SP } from "@/components/list";
import { DayPicker } from "../output/day-picker";
import { Sheet } from "../sheet";
import { uploadBlankAction } from "./actions";

export const Mark = ({ mark }: { mark: string | null }) => (mark ? <Badge tone={mark === "СНЯТО" ? "red" : "blue"}>{mark.toLowerCase()}</Badge> : null);
/** Минус виден сразу: такого остатка не бывает */
export const Qty = ({ n }: { n: number }) => (n ? <span className={n < 0 ? "font-semibold text-rose-700" : undefined}>{n.toLocaleString("ru-RU")}</span> : <span className="text-slate-400">0</span>);
export const FileInput = () => <input type="file" name="file" accept=".xlsx" required aria-label="Файл Excel" className={inputClass + " !py-1.5 sm:!w-80"} />;

export const NoGoods = () => (
  <Empty>
    Список товаров пуст. Загрузите его из своей таблицы на странице{" "}
    <Link href="/warehouse/goods/list" className="text-brand-700 hover:underline">
      «Список товаров»
    </Link>
    .
  </Empty>
);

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

/** Таблица ввода за день и загрузка того же из Excel */
export async function DaySheet({ kind, date, info }: { kind: GoodsSheet; date: string; info?: { label: string; values: Record<string, string> } }) {
  const [all, values] = await Promise.all([listGoods(), loadGoodsSheet(kind, date)]);
  const filled = new Set(Object.keys(values).map((k) => k.slice(0, 36)));
  const goods = all.filter((g) => g.isActive || filled.has(g.id));
  if (!goods.length) return <Card pad={false}><NoGoods /></Card>;
  const cols = Object.entries(fieldsOf(kind)).map(([f, label]) => ({ key: `${date}|${f}`, label }));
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
