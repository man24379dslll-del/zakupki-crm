/** Возвраты посылок по ИП. Чистые функции, покрыты тестами */
import { addDays } from "../format";
import { normKey } from "../normalize";

/** Срок обработки, календарных дней со дня получения */
export const RETURN_DAYS = 3;

export const QUALITY = { good: "Годный", defect: "Брак", mixed: "Часть годная, часть брак" } as const;
export type Quality = keyof typeof QUALITY;
/** Что сделали с возвратом */
export const SCENARIO = { refund: "Вернули деньги", exchange: "Новый заказ", back: "Отправили обратно клиенту", other: "Другое" } as const;
export type Scenario = keyof typeof SCENARIO;

export type ReturnState = "open" | "overdue" | "done" | "late";
/** last — последний день срока; days — сколько осталось (меньше нуля — просрочено на столько), у обработанных null */
export function returnState(r: { receivedOn: string; processedOn: string | null }, now: string): { state: ReturnState; last: string; days: number | null } {
  const last = addDays(r.receivedOn, RETURN_DAYS);
  if (r.processedOn) return { state: r.processedOn > last ? "late" : "done", last, days: null };
  const days = Math.round((Date.parse(last) - Date.parse(now)) / 86_400_000);
  return { state: days < 0 ? "overdue" : "open", last, days };
}

export interface ReturnSums {
  refund: string | number | null;
  shipping: string | number | null;
  commission: string | number | null;
  backShipping: string | number | null;
}
/** Расходы на возврат: отправка, комиссия, обратная отправка. Возвращённые клиенту деньги — отдельно */
export const expenses = (r: ReturnSums) => [r.shipping, r.commission, r.backShipping].reduce<number>((a, x) => a + Number(x ?? 0), 0);

/** Чего не хватает, чтобы считать возврат обработанным; null — всё на месте */
export function missing(r: { scenario: Scenario | null; quality: Quality | null; refund: number | null; newOrder: string | null; note: string | null }): string | null {
  if (!r.scenario) return "Выберите, что сделали с возвратом";
  if (!r.quality) return "Укажите качество товара";
  if (r.scenario === "refund" && r.refund === null) return "Укажите, сколько денег вернули";
  if (r.scenario === "exchange" && !r.newOrder) return "Укажите номер нового заказа";
  if (r.scenario === "other" && !r.note) return "Напишите в примечании, что сделали";
  return null;
}

/** Уже известное написание: «ип пример» и «ИП Пример» — одно и то же */
export const sameName = (typed: string, known: string[]) => known.find((k) => normKey(k) === normKey(typed));
