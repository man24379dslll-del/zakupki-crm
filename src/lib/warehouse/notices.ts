/** Колокольчик склада: о чём и когда предупреждать. Чистые функции, покрыты тестами; запросы и рассылка — src/lib/services/warehouse-notices.ts */
import { fmtDate, fmtQty } from "../format";

/** Сколько часов без обновления из СРМ считаем поломкой: обычно оно раз в час */
export const CRM_LATE_HOURS = 3;

/** О чём уже предупредили: второй раз о том же не пишем */
export interface BellState {
  /** последний день утренней проверки */
  day: string | null;
  returns: Record<string, "last" | "late">;
  low: string[];
  unknown: string[];
  crm: boolean;
}
export const NO_BELL: BellState = { day: null, returns: {}, low: [], unknown: [], crm: false };

export interface Notice {
  /** кому: у кого есть право на этот раздел */
  to: "goods" | "returns";
  type: string;
  title: string;
  body: string;
  link: string;
}
export interface Morning {
  day: string;
  /** необработанные возвраты; days — дней до конца срока, меньше нуля — просрочен */
  returns: { id: string; no: string; owner: string; receivedOn: string; days: number }[];
  /** товары, у которых есть и остаток, и нижний предел; списание выключено — пусто */
  goods: { id: string; name: string; good: number; low: number }[];
  /** товар из СРМ, не связанный со складом */
  unknown: { key: string; name: string }[];
}

const some = (list: string[], n = 10) => [...list.slice(0, n), ...(list.length > n ? [`и ещё ${list.length - n}`] : [])].join("\n");

/** Раз в день утром: сроки возвратов, товар ниже предела, несвязанный товар */
export function morning(was: BellState, m: Morning): { state: BellState; notices: Notice[] } {
  const notices: Notice[] = [];
  const stage = (d: number) => (d < 0 ? "late" : d === 0 ? "last" : null);
  const returns: BellState["returns"] = {};
  for (const r of m.returns) {
    const s = stage(r.days);
    if (s) returns[r.id] = s;
  }
  for (const s of ["late", "last"] as const) {
    const list = m.returns.filter((r) => returns[r.id] === s && was.returns[r.id] !== s);
    if (!list.length) continue;
    const one = list.length === 1;
    notices.push({
      to: "returns",
      type: s === "late" ? "wh_return_late" : "wh_return_last",
      title: s === "late" ? (one ? `Просрочен возврат ${list[0].no}` : `Просрочены возвраты: ${list.length}`) : one ? `Сегодня последний день обработать возврат ${list[0].no}` : `Сегодня последний день обработать возвраты: ${list.length}`,
      body: some(list.map((r) => `${r.no}, ${r.owner}, получен ${fmtDate(r.receivedOn)}`)),
      link: one ? `/warehouse/returns/${list[0].id}` : `/warehouse/returns?show=${s === "late" ? "overdue" : "open"}`,
    });
  }

  const low = m.goods.filter((g) => g.good < g.low);
  const fresh = low.filter((g) => !was.low.includes(g.id));
  if (fresh.length)
    notices.push({
      to: "goods",
      type: "wh_low",
      title: fresh.length === 1 ? `Заканчивается товар: ${fresh[0].name}` : `Заканчивается товар, позиций: ${fresh.length}`,
      body: some(fresh.map((g) => `${g.name}: осталось ${fmtQty(g.good)}, держать от ${fmtQty(g.low)}`)),
      link: "/warehouse/goods/need?show=low",
    });

  const news = m.unknown.filter((x) => !was.unknown.includes(x.key));
  if (news.length)
    notices.push({ to: "goods", type: "wh_unknown", title: `Товар из СРМ не связан со складом: ${news.length}`, body: some(news.map((x) => x.name)), link: "/warehouse/goods/crm/links" });

  return {
    state: {
      ...was,
      day: m.day,
      returns,
      // у самого предела остаток колеблется: снова предупредим, только если товар успели пополнить
      low: m.goods.filter((g) => g.good < g.low || (was.low.includes(g.id) && g.good < g.low * 1.1)).map((g) => g.id),
      unknown: [...new Set([...was.unknown, ...m.unknown.map((x) => x.key)])],
    },
    notices,
  };
}

/** Отправки из СРМ перестали обновляться — один раз, пока не заработает снова. at — последнее удачное обновление; ещё не было или не подключено — null */
export function crmLate(was: BellState, at: string | null, now: Date, text: (at: string) => string): { state: BellState; notices: Notice[] } {
  const late = !!at && now.getTime() - Date.parse(at) > CRM_LATE_HOURS * 3_600_000;
  if (late === was.crm) return { state: was, notices: [] };
  return {
    state: { ...was, crm: late },
    notices: late ? [{ to: "goods", type: "wh_crm", title: "Отправки из СРМ не обновляются", body: `Последнее обновление: ${text(at)}. Причина — на странице «Отправки из СРМ».`, link: "/warehouse/goods/crm" }] : [],
  };
}
