import type { Channel } from "./rules";

/**
 * Доставленные заказы «Своей курьерской (л)» для «Фин СРМ»: Лаки (ru400) и ЗДР (ru200) — решение заказчика от 01.01.2027.
 * Берём номер, область, город и сумму. Имени, телефона, адреса клиента не сохраняем.
 */
export const FIN_ORDERS = { delivery_type_ids: [10], delivery_department_nicks: ["ru200", "ru400"] };
const CHANNEL: Record<string, Channel> = { ru200: "ZDR", ru400: "LAKI" };

export interface RawFinOrder {
  id?: unknown;
  total_price?: unknown;
  region?: unknown;
  city?: unknown;
  currency?: unknown;
  warehouse?: { code?: unknown } | null;
}
export interface FinOrder {
  id: number;
  channel: Channel;
  region: string;
  city: string;
  /** null — сумму СРМ не дала: это не ноль */
  amount: number | null;
}
const text = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 120) : "");

export function toFinOrder(o: RawFinOrder): FinOrder | null {
  const id = Number(o.id);
  const channel = CHANNEL[String(o.warehouse?.code)];
  if (!Number.isInteger(id) || id <= 0 || !channel) return null;
  const n = o.total_price === null || o.total_price === undefined || o.total_price === "" ? NaN : Number(o.total_price);
  // чужая валюта в рублёвую кассу не складывается
  const rub = !o.currency || /^(₽|руб\.?|rub)$/i.test(String(o.currency));
  return { id, channel, region: text(o.region), city: text(o.city), amount: rub && Number.isFinite(n) && n >= 0 ? n : null };
}
