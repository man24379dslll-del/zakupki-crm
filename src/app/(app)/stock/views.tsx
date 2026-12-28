import Link from "next/link";
import type { ReactNode } from "react";
import { fmtQty, today } from "@/lib/format";
import { shiftDate } from "@/lib/stock/api";
import { HIDDEN_GROUP, MOVE_LABEL, MOVE_METRICS, type Matrix, type MoveMetric, type Tone } from "@/lib/stock/matrix";
import { viewQuery, viewTitle, withView, type StockView } from "@/lib/stock/view";
import { Alert, btnClass, cn, Input, Table, Td, Th } from "@/components/ui";
import { NewBadge } from "./parts";

/** Выбор: сейчас, на дату или за период. Обычные формы GET — дата остаётся в адресе, страницу можно обновить или переслать ссылкой */
export function DateBar({ view, base, tab, error }: { view: StockView; base: string; tab?: string; error?: string | null }) {
  const t = today();
  const keep = tab ? <input type="hidden" name="tab" value={tab} /> : null;
  const label = "block text-xs font-medium text-slate-500";
  return (
    <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-3 text-sm">
        <form action={base} className="flex items-end gap-2">
          {keep}
          <label>
            <span className={label}>На дату</span>
            <Input type="date" name="date" max={t} defaultValue={view.mode === "date" ? view.date : t} className="w-40" aria-label="На дату" />
          </label>
          <button type="submit" className={btnClass("secondary", "sm")}>
            Показать
          </button>
        </form>
        <form action={base} className="flex flex-wrap items-end gap-2">
          {keep}
          <label>
            <span className={label}>За период: с</span>
            <Input type="date" name="from" max={t} defaultValue={view.mode === "period" ? view.from : shiftDate(t, -6)} className="w-40" aria-label="Период с" required />
          </label>
          <label>
            <span className={label}>по</span>
            <Input type="date" name="to" max={t} defaultValue={view.mode === "period" ? view.to : t} className="w-40" aria-label="Период по" required />
          </label>
          <button type="submit" className={btnClass("secondary", "sm")}>
            Показать
          </button>
        </form>
        <div className="ml-auto flex items-center gap-3 self-center">
          <span className={cn("rounded-full px-2.5 py-1 text-xs font-medium", view.mode === "now" ? "bg-emerald-50 text-emerald-800" : "bg-blue-50 text-blue-800")}>Показано: {viewTitle(view)}</span>
          {view.mode !== "now" && (
            <Link href={tab ? `${base}?tab=${tab}` : base} className="text-sm font-medium text-brand-700 hover:underline">
              Вернуться к сегодня
            </Link>
          )}
        </div>
      </div>
      {error && (
        <div className="mt-3">
          <Alert tone="red">{error}. Показаны данные на сегодня.</Alert>
        </div>
      )}
    </div>
  );
}

const TONE: Record<Exclude<Tone, null>, string> = {
  red: "bg-rose-100 text-rose-800",
  amber: "bg-amber-100 text-amber-900",
  green: "bg-emerald-50 text-emerald-800",
};

export function Legend() {
  return (
    <span className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
      <span className={cn("rounded px-1.5 py-0.5", TONE.red)}>закончился или меньше половины нормы</span>
      <span className={cn("rounded px-1.5 py-0.5", TONE.amber)}>меньше нормы</span>
      <span className={cn("rounded px-1.5 py-0.5", TONE.green)}>хватает</span>
      <span>без цвета — РЦ или нет продаж</span>
    </span>
  );
}

/** Таблица «товары × склады» с закреплёнными товаром и заголовком */
export function MatrixView({ m, view, q, metric, excel }: { m: Matrix; view: StockView; q: string; metric?: MoveMetric; excel: string }) {
  const cols = m.groups.flatMap((g) => g.cols);
  const first = new Set(m.groups.map((g) => g.cols[0].id));
  const hiddenCols = new Set(m.groups.find((g) => g.title === HIDDEN_GROUP)?.cols.map((c) => c.id));
  const head = "border-b border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold text-slate-600";
  const sticky = "sticky left-0 z-10 border-r border-slate-200";
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <form action="/stock" className="flex items-center gap-2">
          <input type="hidden" name="tab" value="table" />
          {view.mode === "date" && <input type="hidden" name="date" value={view.date} />}
          {view.mode === "period" && (
            <>
              <input type="hidden" name="from" value={view.from} />
              <input type="hidden" name="to" value={view.to} />
            </>
          )}
          {metric && <input type="hidden" name="m" value={metric} />}
          <Input name="q" defaultValue={q} placeholder="Найти товар" aria-label="Найти товар" className="w-56" />
          <button type="submit" className={btnClass("secondary", "sm")}>
            Найти
          </button>
        </form>
        {metric ? (
          <div className="flex flex-wrap gap-1">
            {MOVE_METRICS.map((k) => (
              <Link
                key={k}
                href={withView(`/stock?tab=table&m=${k}${q ? `&q=${encodeURIComponent(q)}` : ""}`, view)}
                scroll={false}
                className={cn("rounded-full border px-2.5 py-1 text-xs font-medium", k === metric ? "border-brand-600 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-slate-300")}
              >
                {MOVE_LABEL[k]}
              </Link>
            ))}
          </div>
        ) : (
          <Legend />
        )}
        <a href={excel} className={cn(btnClass("secondary", "sm"), "ml-auto")}>
          ⬇ Excel
        </a>
      </div>
      {!m.rows.length ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">{q ? "Товаров с таким названием нет" : "Данных нет"}</div>
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="border-separate border-spacing-0 text-xs tabular-nums">
            <thead className="sticky top-0 z-20">
              <tr>
                <th rowSpan={2} className={cn(head, sticky, "z-30 min-w-[220px] text-left align-bottom")}>
                  Товар
                </th>
                <th rowSpan={2} className={cn(head, "text-right align-bottom")}>
                  Всего
                </th>
                {m.groups.map((g) => (
                  <th key={g.title} colSpan={g.cols.length} className={cn(head, "whitespace-nowrap border-l text-left")}>
                    {g.title}
                  </th>
                ))}
              </tr>
              <tr>
                {cols.map((w) => (
                  <th key={w.id} className={cn(head, "whitespace-nowrap text-right font-medium", first.has(w.id) && "border-l")}>
                    {hiddenCols.has(w.id) ? (
                      <span title="Не учитывается в заявках">{w.name}</span>
                    ) : (
                      <Link href={withView(`/stock/w/${w.id}`, view)} className="hover:text-brand-700 hover:underline">
                        {w.kind === "HUB" ? `ХАБ ${w.name}` : w.name}
                      </Link>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {m.rows.map((r, i) => [
                r.ignored && (i === 0 || !m.rows[i - 1].ignored) && (
                  <tr key="ignored">
                    <td colSpan={cols.length + 2} className="border-b border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold text-slate-600">
                      <span className="sticky left-2">Не учитываются в заявках: газеты, каталоги, купоны</span>
                    </td>
                  </tr>
                ),
                <tr key={r.productId} className={cn("group", r.ignored && "text-slate-400")}>
                  <td className={cn(sticky, "border-b border-slate-100 bg-white px-2 py-1 group-hover:bg-slate-50")}>
                    {r.ignored ? (
                      <span className="text-slate-500">{r.name}</span>
                    ) : (
                      <Link href={withView(`/stock/p/${r.productId}`, view)} className="text-brand-700 hover:underline">
                        {r.name}
                      </Link>
                    )}
                    {r.isNew && <NewBadge />}
                  </td>
                  <td className={cn("border-b border-slate-100 px-2 py-1 text-right font-semibold group-hover:bg-slate-50", !r.ignored && "text-slate-900")}>{fmtQty(r.total)}</td>
                  {r.cells.map((c, j) => (
                    <td
                      key={cols[j].id}
                      className={cn(
                        "whitespace-nowrap border-b border-slate-100 px-2 py-1 text-right",
                        first.has(cols[j].id) && "border-l border-l-slate-200",
                        c?.tone ? TONE[c.tone] : "group-hover:bg-slate-50",
                        c && c.v < 0 && "text-rose-600",
                      )}
                    >
                      {c ? fmtQty(c.v) : ""}
                    </td>
                  ))}
                </tr>,
              ])}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">
        Товаров: {m.rows.length}. Нажмите на склад или товар, чтобы открыть подробности{view.mode === "now" ? "" : ` ${viewTitle(view)}`}.
      </p>
    </>
  );
}

export const excelHref = (view: StockView, q: string, metric?: MoveMetric) => {
  const p = [viewQuery(view), metric && `m=${metric}`, q && `q=${encodeURIComponent(q)}`].filter(Boolean).join("&");
  return `/api/stock/matrix${p ? `?${p}` : ""}`;
};

export type MoveValues = Record<MoveMetric, number>;
export const emptyMove = (): MoveValues => ({
  start: 0,
  income: 0,
  returned: 0,
  sold: 0,
  movedOut: 0,
  written: 0,
  other: 0,
  end: 0,
});
export function addMove(a: MoveValues, b: MoveValues) {
  for (const k of Object.keys(a) as MoveMetric[]) a[k] += b[k];
  return a;
}
const COLS: MoveMetric[] = ["start", "income", "returned", "sold", "movedOut", "written", "other", "end"];

/** Движение за период: строки — склады или товары, столбцы — от остатка на начало до остатка на конец */
export function MoveTable({
  rows,
  first,
}: {
  first: string;
  rows: (
    | {
        key: string;
        label: ReactNode;
        v: MoveValues;
        indent?: boolean;
        bold?: boolean;
      }
    | { key: string; group: string }
  )[];
}) {
  const data = rows.filter((r): r is Extract<(typeof rows)[number], { v: MoveValues }> => "v" in r);
  const cols = COLS.filter((k) => k !== "other" || data.some((r) => Math.abs(r.v.other) > 1e-9));
  const total = data.reduce((a, r) => addMove(a, r.v), emptyMove());
  const num = (v: number, k: MoveMetric) => (v ? <span className={cn(v < 0 && "text-rose-600", (k === "start" || k === "end") && "font-medium text-slate-900")}>{fmtQty(v)}</span> : "—");
  return (
    <Table>
      <thead>
        <tr>
          <Th>{first}</Th>
          {cols.map((k) => (
            <Th key={k} right>
              {MOVE_LABEL[k]}
            </Th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) =>
          "group" in r ? (
            <tr key={r.key}>
              <td colSpan={cols.length + 1} className="border-b border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-semibold text-slate-600">
                {r.group}
              </td>
            </tr>
          ) : (
            <tr key={r.key} className="hover:bg-slate-50">
              <Td className={cn(r.indent && "pl-7", r.bold && "font-medium")}>{r.label}</Td>
              {cols.map((k) => (
                <Td key={k} right>
                  {num(r.v[k], k)}
                </Td>
              ))}
            </tr>
          ),
        )}
        <tr className="bg-slate-50 font-semibold">
          <Td>Итого</Td>
          {cols.map((k) => (
            <Td key={k} right>
              {fmtQty(total[k])}
            </Td>
          ))}
        </tr>
      </tbody>
    </Table>
  );
}

export const MoveHint = () => (
  <p className="mt-2 text-xs text-slate-500">
    «Пришло» — приёмка, оприходование и перемещения на склад. «Отправлено на склады» — перемещения с этого склада. «Списано» — списания и брак. «Прочее» — инвентаризация и другие изменения остатка. На начало + пришло +
    вернули − продано − отправлено − списано ± прочее = на конец.
  </p>
);
