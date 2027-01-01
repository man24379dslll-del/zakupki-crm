/**
 * Правила модуля «Фин СРМ» без базы: этапы заявок и переводов, какая касса отвечает за область, таблица сдачи денег (тесты: tests/fin.test.ts).
 * Остаток кассы не хранится: на начало + внесено − оплачено − отправлено + получено (запрос — FIN_MOVES в src/lib/services/fin.ts).
 */
export type Direction = "IN" | "OUT";
export type RequestStatus = "DRAFT" | "REVIEW" | "RETURNED" | "TO_PAY" | "DONE" | "REJECTED" | "CANCELLED";
export type TransferStatus = "PATH" | "DONE" | "CANCELLED";
export type Channel = "ZDR" | "LAKI";

export const DIRECTION_LABEL: Record<Direction, string> = { IN: "Приход", OUT: "Расход" };
export const CHANNEL_LABEL: Record<Channel, string> = { ZDR: "ЗДР", LAKI: "Лаки" };
export const REQUEST_LABEL: Record<RequestStatus, string> = { DRAFT: "Черновик", REVIEW: "На согласовании", RETURNED: "Вернули на доработку", TO_PAY: "К оплате", DONE: "Выполнена", REJECTED: "Отклонена", CANCELLED: "Отменена" };
export const REQUEST_TONE: Record<RequestStatus, string> = { DRAFT: "gray", REVIEW: "amber", RETURNED: "red", TO_PAY: "blue", DONE: "green", REJECTED: "red", CANCELLED: "gray" };
export const TRANSFER_LABEL: Record<TransferStatus, string> = { PATH: "В пути", DONE: "Получено", CANCELLED: "Отменён" };
export const TRANSFER_TONE: Record<TransferStatus, string> = { PATH: "blue", DONE: "green", CANCELLED: "gray" };

export const requestNo = (n: number) => `Ф-${n}`;
export const transferNo = (n: number) => `ПД-${n}`;

// ---------- заявка ----------
export type RequestAction = "send" | "approve" | "return" | "reject" | "pay" | "cancel";
export const ACTION_LABEL: Record<RequestAction, string> = { send: "Отправить на согласование", approve: "Согласовать", return: "Вернуть на доработку", reject: "Отклонить", pay: "Оплатить", cancel: "Отменить заявку" };
export interface Who {
  /** ведёт эту кассу */
  work: boolean;
  /** согласует и исправляет проведённое */
  manage: boolean;
}

/** Что с заявкой станет после действия; null — так сделать нельзя. Согласованный приход сразу попадает в кассу, расход ждёт оплаты */
export function nextStatus(r: { status: RequestStatus; direction: Direction }, action: RequestAction, who: Who): RequestStatus | null {
  const own = who.work || who.manage;
  switch (action) {
    case "send":
      return own && (r.status === "DRAFT" || r.status === "RETURNED") ? "REVIEW" : null;
    case "approve":
      return who.manage && r.status === "REVIEW" ? (r.direction === "IN" ? "DONE" : "TO_PAY") : null;
    case "return":
      return who.manage && (r.status === "REVIEW" || r.status === "TO_PAY") ? "RETURNED" : null;
    case "reject":
      return who.manage && r.status === "REVIEW" ? "REJECTED" : null;
    case "pay":
      return own && r.status === "TO_PAY" && r.direction === "OUT" ? "DONE" : null;
    case "cancel":
      // деньги уже прошли по кассе — отменяет только тот, кто согласует
      if (r.status === "DONE") return who.manage ? "CANCELLED" : null;
      return own && (["DRAFT", "REVIEW", "RETURNED", "TO_PAY"] as RequestStatus[]).includes(r.status) ? "CANCELLED" : null;
  }
}
export const actionsFor = (r: { status: RequestStatus; direction: Direction }, who: Who) => (Object.keys(ACTION_LABEL) as RequestAction[]).filter((a) => nextStatus(r, a, who));
/** Править можно, пока заявку не согласовали */
export const canEditRequest = (s: RequestStatus, who: Who) => (who.work || who.manage) && (s === "DRAFT" || s === "RETURNED");

// ---------- перевод ----------
/** Деньги уходят из кассы, когда перевод создан, и приходят, когда их подтвердил получатель */
export function nextTransfer(status: TransferStatus, action: "receive" | "cancel", who: { from: boolean; to: boolean; manage: boolean }): TransferStatus | null {
  if (action === "receive") return status === "PATH" && (who.to || who.manage) ? "DONE" : null;
  if (status === "PATH") return who.from || who.manage ? "CANCELLED" : null;
  return status === "DONE" && who.manage ? "CANCELLED" : null;
}

// ---------- проверка ввода ----------
/** Номер карты (16–19 цифр) или счёта (20): в программе их не храним */
export const hasBankNumber = (s: string | null | undefined) => /(?:\d[\s.-]?){15,}\d/.test(s ?? "");

// ---------- чья область ----------
export interface Area {
  region: string;
  /** пусто — вся область; город — исключение из неё */
  city: string;
  deskId: string;
}
const key = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/ё/g, "е").replace(/^(г|пгт|рп|с|п|д)\.?\s+/, "").replace(/[^a-zа-я0-9]+/g, " ").trim();
export const areaKey = (region: string | null, city = "") => `${key(region)}|${key(city)}`;
/** Касса заказа: сначала по городу, потом по области */
export function deskFinder(areas: Area[]) {
  const m = new Map(areas.map((a) => [areaKey(a.region, a.city), a.deskId]));
  return (region: string | null, city: string | null) => m.get(areaKey(region, city ?? "")) ?? m.get(areaKey(region)) ?? null;
}

/** Главный город области — только для подсказки при настройке касс */
const CAPITAL: Record<string, string> = {
  "московская область": "Москва", "ленинградская область": "Санкт-Петербург", "краснодарский край": "Краснодар", "свердловская область": "Екатеринбург", "ростовская область": "Ростов-на-Дону", башкортостан: "Уфа", крым: "Симферополь", севастополь: "Симферополь",
  "камчатский край": "Елизово", "пермский край": "Пермь", татарстан: "Казань", "нижегородская область": "Нижний Новгород", "ставропольский край": "Ставрополь", "сахалинская область": "Южно-Сахалинск", "донецкая народная": "Донецк", "хабаровский край": "Хабаровск",
  "алтайский край": "Барнаул", удмуртская: "Ижевск", "кабардино балкарская": "Пятигорск", "карачаево черкессия": "Пятигорск", "северная осетия": "Пятигорск", хакасия: "Абакан", коми: "Сыктывкар", "красноярский край": "Красноярск", "воронежская область": "Воронеж",
};
const STEM = 4;
/** Касса с тем же городом: «Саратовская область» → «Саратов». Не нашли или подходят несколько — null, выберет человек */
export function suggestDesk(region: string, desks: { id: string; name: string }[]): string | null {
  const r = key(region).replace(/^(респ|республика)\s+/, "").replace(/\s+(респ|республика)$/, "");
  const capital = CAPITAL[r];
  const fit = desks.filter((d) => {
    const n = key(d.name).replace(/^касса\s+/, "");
    if (capital) return n === key(capital);
    return n === r || (n.length >= STEM && r.startsWith(n.slice(0, Math.max(STEM, n.length - 2))));
  });
  return fit.length === 1 ? fit[0].id : null;
}

// ---------- сдача денег ----------
export interface HandRow {
  deskId: string | null;
  day: string;
  channel: Channel;
  /** уже внесены в кассу */
  handed: boolean;
  orders: number;
  sum: number;
}
export interface HandCell {
  left: number;
  leftOrders: number;
  handed: number;
  handedOrders: number;
}
const blank = (): HandCell => ({ left: 0, leftOrders: 0, handed: 0, handedOrders: 0 });
const add = (c: HandCell, r: HandRow) => {
  c[r.handed ? "handed" : "left"] += r.sum;
  c[r.handed ? "handedOrders" : "leftOrders"] += r.orders;
};
export interface HandLine {
  deskId: string | null;
  days: Record<string, HandCell>;
  /** не внесено за дни раньше показанных */
  older: HandCell;
  total: HandCell;
  channels: Record<Channel, HandCell>;
}
/** Касса × день. Старые внесённые не нужны, а старые невнесённые видны в столбце «Раньше» */
export function handTable(rows: HandRow[], days: string[]): HandLine[] {
  const lines = new Map<string, HandLine>();
  const shown = new Set(days);
  for (const r of rows) {
    const k = r.deskId ?? "";
    const l = lines.get(k) ?? lines.set(k, { deskId: r.deskId, days: {}, older: blank(), total: blank(), channels: { ZDR: blank(), LAKI: blank() } }).get(k)!;
    if (shown.has(r.day)) add((l.days[r.day] ??= blank()), r);
    else if (!r.handed) add(l.older, r);
    else continue;
    add(l.total, r);
    add(l.channels[r.channel], r);
  }
  return [...lines.values()];
}

// ---------- деньги ----------
/** Копейки складываем целыми: иначе 0,1 + 0,2 не сойдётся с пересчётом */
export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
export const sumMoney = (list: (number | string | null)[]) => list.reduce<number>((a, x) => a + Math.round(Number(x ?? 0) * 100), 0) / 100;
