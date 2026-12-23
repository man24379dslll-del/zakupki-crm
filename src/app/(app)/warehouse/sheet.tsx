"use client";
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from "react";
import type { ActionResult } from "@/components/client";
import { btnClass, cn } from "@/components/ui";
import { fmtCount, fmtTime, nextCode, parseCount, parseTime } from "@/lib/warehouse/month";
import type { SheetKind } from "@/lib/services/warehouse";
import type { GoodsSheet } from "@/lib/warehouse/goods";
import { saveSheetAction } from "./actions";
import { saveGoodsSheetAction } from "./goods/actions";

export interface SheetRow {
  id: string;
  name: string;
  sub?: string | null;
}
export interface SheetCol {
  key: string;
  label: string;
  sub?: string;
  weekend?: boolean;
}
type Edit = { was: string; now: string };
const GOODS: string[] = ["moves", "count", "transfer"] satisfies GoodsSheet[];
/** столько строк рисуем сразу: с полями на все 500 товаров ввод заметно тормозит */
const FIRST = 100;

/** Где во вкладке лежит несохранённое */
export const draftStore = (kind: string, draftKey: string) => `wh:${kind}:${draftKey}`;

const CODE_TONE: Record<string, string> = { Р: "bg-emerald-50 text-emerald-800", В: "bg-slate-100 text-slate-500", О: "bg-blue-50 text-blue-700", Б: "bg-rose-50 text-rose-700" };

/** Ответ сервера не пришёл (пропала связь, обновляется программа) — таблица и введённое остаются на экране */
async function save(prev: ActionResult, fd: FormData): Promise<ActionResult> {
  try {
    return await (GOODS.includes(String(fd.get("kind"))) ? saveGoodsSheetAction : saveSheetAction)(prev, fd);
  } catch {
    return { error: "Нет ответа от программы. Введённое не потеряно: проверьте интернет и нажмите «Сохранить» ещё раз" };
  }
}

/**
 * Таблица ввода с одной кнопкой «Сохранить». На сервер уходят только изменённые ячейки вместе с тем, что было на экране,
 * поэтому двое могут работать одновременно. Несохранённое хранится во вкладке: переживает обновление страницы и повторный вход.
 */
export function Sheet({
  kind,
  month,
  draftKey,
  rows,
  cols,
  values,
  locked = [],
  readOnly,
  today,
  colTotals = true,
  rowTotals = true,
  head = "Сотрудник",
  search,
  info,
}: {
  kind: SheetKind | GoodsSheet;
  month: string;
  draftKey: string;
  rows: SheetRow[];
  cols: SheetCol[];
  /** «сотрудник|столбец» → как показано на экране */
  values: Record<string, string>;
  /** ячейки, в которые вводить нельзя: день не наступил, сотрудник не работал */
  locked?: string[];
  readOnly?: boolean;
  /** этот столбец должен быть виден сразу после открытия */
  today?: string;
  colTotals?: boolean;
  rowTotals?: boolean;
  /** заголовок первого столбца */
  head?: string;
  /** поиск по строкам и «только заполненные» — для длинных списков */
  search?: boolean;
  /** справочный столбец после названия: id строки → текст */
  info?: { label: string; values: Record<string, string> };
}) {
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [restored, setRestored] = useState(false);
  const [state, action, pending] = useActionState(save, undefined);
  const [hideMsg, setHideMsg] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const lockedSet = useMemo(() => new Set(locked), [locked]);
  const store = draftStore(kind, draftKey);
  const isTime = kind === "timesheet";
  const isCode = kind === "schedule";
  const isCount = kind === "count" || kind === "transfer";
  const [find, setFind] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [all, setAll] = useState(false);
  const parse = isTime ? parseTime : parseCount;
  const norm = (v: string) => {
    if (isCode) return v;
    // пересчёт и перемещение: пусто — «не считали», ноль — «товара нет»
    if (isCount && !v.trim()) return "";
    const n = parse(v);
    if (isCount && n !== null) return String(n);
    return n === null ? v.trim() : isTime ? fmtTime(n) : fmtCount(n);
  };
  const bad = (v: string) => !isCode && parse(v) === null;

  // черновик этой вкладки
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const d = JSON.parse(sessionStorage.getItem(store) ?? "null") as Record<string, Edit> | null;
      const ok = Object.entries(d ?? {}).filter(([k, e]) => e.now !== (values[k] ?? "") && !readOnly);
      if (ok.length) {
        setEdits(Object.fromEntries(ok));
        setRestored(true);
      }
    } catch {}
    loaded.current = true;
    // только при открытии таблицы
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      if (Object.keys(edits).length) sessionStorage.setItem(store, JSON.stringify(edits));
      else sessionStorage.removeItem(store);
    } catch {}
  }, [edits, store]);
  // пришли свежие данные: сохранённые ячейки больше не «изменены»
  useEffect(() => {
    setEdits((e) => {
      const left = Object.entries(e).filter(([k, x]) => norm(x.now) !== (values[k] ?? ""));
      return left.length === Object.keys(e).length ? e : Object.fromEntries(left);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values]);

  // месяц не помещается по ширине: сразу показываем сегодняшний день
  useEffect(() => {
    const th = table.current?.querySelector<HTMLElement>("th[data-today]");
    const last = table.current?.querySelector<HTMLElement>("th:last-child");
    const box = table.current?.parentElement;
    if (th && last && box) box.scrollLeft = Math.max(0, th.offsetLeft + th.offsetWidth * 2 + last.offsetWidth - box.clientWidth);
  }, [today]);

  const get = (k: string) => edits[k]?.now ?? values[k] ?? "";
  const dirty = Object.entries(edits).filter(([k, e]) => norm(e.now) !== (values[k] ?? "") || e.was !== (values[k] ?? ""));
  const errors = dirty.filter(([, e]) => bad(e.now)).length;
  const count = dirty.length;

  useEffect(() => {
    if (!count) return;
    const unload = (e: BeforeUnloadEvent) => e.preventDefault();
    const click = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!a || a.getAttribute("target") === "_blank" || e.ctrlKey || e.metaKey) return;
      if (!window.confirm(`Не сохранено изменений: ${count}. Уйти со страницы без сохранения?`)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, [count]);

  const words = find.toLowerCase().replace(/ё/g, "е").split(/\s+/).filter(Boolean);
  const keysOf = (r: SheetRow) => cols.map((c) => `${r.id}|${c.key}`);
  // строка с ошибкой видна всегда: иначе её не найти из-за поиска
  const wrong = (r: SheetRow) => errors > 0 && keysOf(r).some((k) => edits[k] && bad(edits[k].now));
  const found = !search ? rows : rows.filter((r) => ((!words.length || words.every((w) => r.name.toLowerCase().replace(/ё/g, "е").includes(w))) && (!onlyFilled || keysOf(r).some((k) => get(k)))) || wrong(r));
  const shown = !search || all ? found : found.filter((r, i) => i < FIRST || wrong(r));

  function change(list: [string, string][]) {
    setHideMsg(true);
    setEdits((prev) => {
      const next = { ...prev };
      for (const [k, now] of list) {
        const was = prev[k]?.was ?? values[k] ?? "";
        if (norm(now) === was && now === norm(now)) delete next[k];
        else next[k] = { was, now };
      }
      return next;
    });
  }
  function submit(confirm: boolean) {
    const fd = new FormData();
    fd.set("kind", kind);
    fd.set("month", month);
    if (confirm) fd.set("confirm", "1");
    fd.set("cells", JSON.stringify(dirty.map(([k, e]) => ({ e: k.slice(0, 36), c: k.slice(37), was: e.was, now: norm(e.now) }))));
    setHideMsg(false);
    setRestored(false);
    startTransition(() => action(fd));
  }
  const focus = (r: number, c: number) => {
    const el = table.current?.querySelector<HTMLInputElement>(`[data-cell="${r}:${c}"]`);
    el?.focus();
    el?.select?.();
  };
  /** Вставка блока из Excel: заполняются ячейки вправо и вниз от текущей */
  function paste(e: React.ClipboardEvent, r: number, c: number) {
    const text = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n$/, "");
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    const list: [string, string][] = [];
    text.split("\n").forEach((line, i) =>
      line.split("\t").forEach((v, j) => {
        const k = found[r + i] && cols[c + j] && `${found[r + i].id}|${cols[c + j].key}`;
        if (k && !lockedSet.has(k)) list.push([k, norm(v)]);
      }),
    );
    change(list);
  }

  const sum = (keys: string[]) => {
    const n = keys.reduce((s, k) => s + (parse(get(k)) ?? 0), 0);
    return n ? (isTime ? fmtTime(n) : n.toLocaleString("ru-RU")) : "—";
  };
  const works = (keys: string[]) => keys.filter((k) => get(k) === "Р").length || "—";
  const total = isCode ? works : sum;
  const wide = cols.length <= 7;
  const msg = hideMsg ? undefined : state || undefined;

  return (
    <div>
      {restored && count > 0 && <div className="mx-4 mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Здесь остались несохранённые изменения с прошлого раза: {count}. Проверьте их и нажмите «Сохранить».</div>}
      {search && (
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 px-4 py-2.5">
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Найти товар…" aria-label="Найти товар" className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm focus:border-brand-500 focus:outline-none sm:w-72" />
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={onlyFilled} onChange={(e) => setOnlyFilled(e.target.checked)} />
            Только заполненные
          </label>
          <span className="text-xs text-slate-500">Показано {shown.length} из {rows.length}</span>
        </div>
      )}
      <div className={cn("overflow-auto", search ? "max-h-[max(16rem,calc(100vh-25rem))]" : "max-h-[calc(100vh-17rem)]")}>
        <table ref={table} className={cn("border-separate border-spacing-0 text-sm", wide ? "min-w-full" : "")}>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20 min-w-40 border-b border-r border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-semibold text-slate-600 sm:min-w-52">{head}</th>
              {info && <th className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-xs font-semibold text-slate-600">{info.label}</th>}
              {cols.map((c) => (
                <th key={c.key} data-today={c.key === today || undefined} className={cn("sticky top-0 z-10 border-b border-slate-200 px-1 py-1.5 text-center text-xs font-semibold", c.weekend ? "bg-rose-50 text-rose-700" : "bg-slate-50 text-slate-600", c.key === today && "underline decoration-brand-500 decoration-2 underline-offset-2")}>
                  {c.label}
                  {c.sub && <div className="text-[10px] font-normal">{c.sub}</div>}
                </th>
              ))}
              {rowTotals && <th className="sticky right-0 top-0 z-20 border-b border-l border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-xs font-semibold text-slate-600">{isCode ? "Смен" : "Итого"}</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, ri) => {
              const keys = keysOf(r);
              return (
                <tr key={r.id} className="group">
                  <td className="sticky left-0 z-10 border-b border-r border-slate-100 bg-white px-3 py-1 group-hover:bg-slate-50">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className={cn("font-medium text-slate-800", search ? "line-clamp-2 max-w-40 sm:max-w-sm" : "truncate")} title={r.name}>{r.name}</div>
                        {r.sub && <div className="truncate text-xs text-slate-500">{r.sub}</div>}
                      </div>
                      {isCode && !readOnly && (
                        <button type="button" className={btnClass("ghost", "sm")} title="Заполнить пустые дни: пн–пт — работа, сб и вс — выходной" onClick={() => change(cols.map((c, i) => [keys[i], c.weekend ? "В" : "Р"] as [string, string]).filter(([k]) => !get(k) && !lockedSet.has(k)))}>
                          5/2
                        </button>
                      )}
                    </div>
                  </td>
                  {info && <td className={cn("whitespace-nowrap border-b border-slate-100 px-3 py-1 text-right tabular-nums", info.values[r.id]?.startsWith("-") ? "font-semibold text-rose-700" : "text-slate-600")}>{info.values[r.id] ?? "—"}</td>}
                  {cols.map((c, ci) => {
                    const k = keys[ci];
                    const v = get(k);
                    const off = readOnly || lockedSet.has(k);
                    const changed = !!edits[k] && norm(edits[k].now) !== (values[k] ?? "");
                    const label = `${r.name}, ${c.label}`;
                    return (
                      <td key={c.key} className={cn("border-b border-slate-100 p-0.5 text-center", c.weekend && "bg-rose-50/40")}>
                        {isCode ? (
                          <button type="button" disabled={off || pending} aria-label={`${label}: ${v || "пусто"}`} onClick={() => change([[k, nextCode(v)]])} className={cn("h-8 w-8 rounded text-sm font-semibold disabled:cursor-default", CODE_TONE[v] ?? "hover:bg-slate-100", !v && lockedSet.has(k) && "bg-slate-100", changed && "ring-2 ring-amber-400")}>
                            {v}
                          </button>
                        ) : (
                          <input
                            data-cell={`${ri}:${ci}`}
                            value={v}
                            readOnly={pending}
                            disabled={off}
                            inputMode={isTime ? "text" : "numeric"}
                            autoComplete="off"
                            aria-label={label}
                            aria-invalid={bad(v)}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => change([[k, e.target.value]])}
                            onBlur={() => edits[k] && !bad(v) && norm(v) !== v && change([[k, norm(v)]])}
                            onPaste={(e) => paste(e, ri, ci)}
                            onKeyDown={(e) => {
                              const d = e.key === "ArrowDown" || e.key === "Enter" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                              if (!d) return;
                              e.preventDefault();
                              focus(ri + d, ci);
                            }}
                            className={cn(
                              "h-8 rounded border px-1 text-center tabular-nums focus:border-brand-500 focus:outline-none disabled:border-transparent disabled:bg-slate-100 disabled:text-slate-600",
                              wide ? "w-24" : isTime ? "w-12" : "w-10",
                              bad(v) ? "border-rose-500 bg-rose-50" : changed ? "border-amber-400 bg-amber-50" : "border-slate-200 bg-white",
                            )}
                          />
                        )}
                      </td>
                    );
                  })}
                  {rowTotals && <td className="sticky right-0 z-10 whitespace-nowrap border-b border-l border-slate-100 bg-white px-3 py-1 text-right font-medium tabular-nums group-hover:bg-slate-50">{total(keys)}</td>}
                </tr>
              );
            })}
          </tbody>
          {colTotals && (
            <tfoot>
              <tr>
                <td className="sticky bottom-0 left-0 z-20 border-r border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-600">{isCode ? "Работают" : "Итого"}</td>
                {info && <td className="sticky bottom-0 z-10 border-t border-slate-200 bg-slate-50" />}
                {cols.map((c) => (
                  <td key={c.key} className="sticky bottom-0 z-10 whitespace-nowrap border-t border-slate-200 bg-slate-50 px-0.5 py-1.5 text-center text-xs font-medium tabular-nums text-slate-700">{total(rows.map((r) => `${r.id}|${c.key}`))}</td>
                ))}
                {rowTotals && <td className="sticky bottom-0 right-0 z-20 whitespace-nowrap border-l border-t border-slate-200 bg-slate-50 px-3 py-1.5 text-right text-xs font-semibold tabular-nums">{total(rows.flatMap((r) => cols.map((c) => `${r.id}|${c.key}`)))}</td>}
              </tr>
            </tfoot>
          )}
        </table>
        {search && !shown.length && <div className="px-4 py-8 text-center text-sm text-slate-500">Ничего не найдено</div>}
      </div>
      {shown.length < found.length && (
        <div className="border-t border-slate-100 px-4 py-2 text-sm">
          <button type="button" className="text-brand-700 hover:underline" onClick={() => setAll(true)}>
            Показать все: {found.length}
          </button>
        </div>
      )}
      {!readOnly && (
        <div className="space-y-2 border-t border-slate-200 px-4 py-3">
          <div className="flex flex-wrap items-center gap-3" aria-live="polite">
            <button type="button" disabled={pending || !count || errors > 0} onClick={() => submit(false)} className={btnClass("primary")}>
              {pending ? "Сохранение…" : "Сохранить"}
            </button>
            {count > 0 && !pending && (
              <>
                <span className={cn("text-sm", errors ? "text-rose-700" : "text-amber-800")}>{errors ? `Исправьте ячейки, отмеченные красным: ${errors}` : `Не сохранено изменений: ${count}`}</span>
                <button type="button" className={btnClass("ghost", "sm")} onClick={() => { setEdits({}); setRestored(false); setHideMsg(true); }}>
                  Отменить изменения
                </button>
              </>
            )}
            {msg?.ok && !pending && <span className="text-sm font-medium text-emerald-700">{msg.ok}</span>}
          </div>
          {msg?.error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{msg.error}</div>}
          {msg?.needConfirm && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <div className="whitespace-pre-line">{msg.needConfirm}</div>
              <button type="button" disabled={pending} onClick={() => submit(true)} className={cn(btnClass("primary", "sm"), "mt-2")}>
                Поставить мои значения
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
