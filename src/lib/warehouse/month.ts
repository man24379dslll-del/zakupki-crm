/** Месяцы и ввод часов для модуля «Склады». Чистые функции, покрыты тестами */

/** «2026-12» */
export const isMonth = (s: string | null | undefined): s is string => !!s && /^20\d{2}-(0[1-9]|1[0-2])$/.test(s);
export const monthOf = (date: string) => date.slice(0, 7);

export function isDate(s: string | null | undefined): s is string {
  if (!s || !/^20\d{2}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** Все даты месяца: «2026-12-01» … «2026-12-31» */
export function daysOf(month: string): string[] {
  const [y, m] = month.split("-").map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

const NAMES = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];
export const monthLabel = (month: string) => `${NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;

const WD = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
export const weekday = (date: string) => WD[new Date(date + "T00:00:00Z").getUTCDay()];
export const isWeekend = (date: string) => [0, 6].includes(new Date(date + "T00:00:00Z").getUTCDay());
export const shortDate = (date: string) => `${date.slice(8)}.${date.slice(5, 7)}`;

/**
 * Часы из ячейки в минуты: «8:30», «8,5», «8». Пусто — 0. Ошибка — null.
 * Храним минуты целым числом: 8:20 в десятичных часах точно не записать.
 */
export function parseTime(s: string): number | null {
  const v = s.trim().replace(",", ".");
  if (!v) return 0;
  const t = /^(\d{1,2}):(\d{2})$/.exec(v);
  let min: number;
  if (t) {
    if (Number(t[2]) > 59) return null;
    min = Number(t[1]) * 60 + Number(t[2]);
  } else if (/^\d{1,2}(\.\d{1,2})?$/.test(v)) min = Math.round(Number(v) * 60);
  else return null;
  return min <= 24 * 60 ? min : null;
}
/** Минуты → «8:30»; 0 — пусто */
export const fmtTime = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}` : "");

/** Целое количество из ячейки: «1 200». Пусто — 0. Ошибка — null */
export function parseCount(s: string): number | null {
  const v = s.replace(/\s/g, "");
  if (!v) return 0;
  return /^\d{1,6}$/.test(v) ? Number(v) : null;
}
export const fmtCount = (n: number) => (n ? String(n) : "");

/** График: Р — работа, В — выходной, О — отпуск, Б — больничный */
export const SCHEDULE = ["Р", "В", "О", "Б"] as const;
export type ScheduleCode = (typeof SCHEDULE)[number];
/** Следующее значение по клику: пусто → Р → В → О → Б → пусто */
export function nextCode(v: string): string {
  const i = (SCHEDULE as readonly string[]).indexOf(v);
  return SCHEDULE[i + 1] ?? "";
}

/** Значение, которое действует в этом месяце: последняя запись с началом не позже него */
export function effective<T extends { month: string }>(rows: T[], month: string): T | null {
  return rows.filter((r) => r.month <= month).sort((a, b) => b.month.localeCompare(a.month))[0] ?? null;
}

/** Закрытые месяцы, на которые повлияет запись «с месяца from»: от него до следующей записи */
export function affectedClosed(from: string, starts: string[], closed: string[]): string[] {
  const next = starts.filter((s) => s > from).sort()[0];
  return closed.filter((m) => m >= from && (!next || m < next)).sort();
}

/** Работает ли сотрудник в этом промежутке (последний рабочий день включается) */
export const worksIn = (e: { hiredOn: string; firedOn: string | null }, from: string, to: string) => e.hiredOn <= to && (!e.firedOn || e.firedOn >= from);
