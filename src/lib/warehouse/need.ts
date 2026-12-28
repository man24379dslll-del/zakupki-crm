import { addDays } from "@/lib/format";

/**
 * Средний расход товара в день и пределы запаса. Только показывается: остатки и заявки не меняет.
 * Расход = отправлено − вернулось: возврат снова ложится на полку.
 */
/** недели целиком, чтобы выходные не искажали среднее */
export const WINDOW = 28;
export const WEEK = 7;

export interface StockDays {
  min: number;
  max: number;
}
/** решение заказчика: держать запас от 14 до 30 дней */
export const STOCK_DAYS: StockDays = { min: 14, max: 30 };
export const MAX_STOCK_DAYS = 365;
export function readStockDays(v: unknown): StockDays {
  const s = v as Partial<StockDays> | null;
  return s && Number.isInteger(s.min) && Number.isInteger(s.max) && s.min! >= 1 && s.max! >= s.min! && s.max! <= MAX_STOCK_DAYS ? { min: s.min!, max: s.max! } : STOCK_DAYS;
}

export interface Period {
  from: string;
  to: string;
  days: number;
}
const between = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
/** Последние полные дни: сегодняшний ещё не закончился. available — с какого дня есть данные; данных ещё нет — null */
export function lastDays(now: string, days: number, available: string): Period | null {
  const to = addDays(now, -1);
  const from = [addDays(now, -days), available].sort()[1];
  return from > to ? null : { from, to, days: between(from, to) };
}

export interface DayQty {
  date: string;
  shipped: number;
  returned: number;
}
export interface PerDay {
  shipped: number;
  returned: number;
  /** расход: может быть меньше нуля, если возвращается больше, чем уходит */
  net: number;
}
export function perDay(list: DayQty[], p: Period): PerDay {
  const own = list.filter((d) => d.date >= p.from && d.date <= p.to);
  const avg = (k: "shipped" | "returned") => own.reduce((a, d) => a + d[k], 0) / p.days;
  return { shipped: avg("shipped"), returned: avg("returned"), net: avg("shipped") - avg("returned") };
}

/** Сколько держать на складе, штук */
export function limits(net: number, d: StockDays) {
  // 0.1 × 30 = 3.0000000000000004: лишнюю штуку из-за этого не добавляем
  const up = (n: number) => Math.max(0, Math.ceil(Math.round(n * 1000) / 1000));
  return { low: up(net * d.min), high: up(net * d.max) };
}

/** Отправляют заметно больше или меньше, чем обычно: на четверть и хотя бы на штуку в день */
export function trend(week: number, month: number): "up" | "down" | null {
  if (Math.abs(week - month) < 1) return null;
  return week >= month * 1.25 ? "up" : week <= month * 0.75 ? "down" : null;
}

export type Level = "low" | "ok" | "high";
export const level = (good: number, l: { low: number; high: number }): Level => (good < l.low ? "low" : good > l.high ? "high" : "ok");
/** Состояние товара. still — не расходуется: пределов для него нет. Остаток не считали или он ещё не списывается по заказам — null */
export type StockState = Level | "still";
export const stockState = (good: number | null, net: number, l: { low: number; high: number }): StockState | null => (net <= 0 ? "still" : good === null ? null : level(good, l));
/** Что закончится раньше — сверху; дальше — без остатка для сравнения и то, что не расходуется */
export const byUrgency = (a: Urgency, b: Urgency) => (a.left ?? 1e9) - (b.left ?? 1e9) || b.net - a.net || (b.good ?? 0) - (a.good ?? 0);
export interface Urgency {
  left: number | null;
  net: number;
  good: number | null;
}
/** На сколько дней хватит; расхода нет — null */
export const daysLeft = (good: number, net: number) => (net > 0 ? Math.max(0, Math.floor(good / net)) : null);
