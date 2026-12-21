import { normKey } from "../normalize";
import { BOXES } from "./boxes";

/** Склад РЦ (центральный), ХАБ (получает с РЦ и снабжает свои склады) или обычный склад */
export type WarehouseKind = "RC" | "HUB" | "STORE";

/** Какой ХАБ какие склады снабжает (ТЗ, п. 4). Нужно для первого заполнения, дальше меняется в «Нормы и склады» */
export const HUBS: Record<string, string[]> = {
  Саратов: ["Тольятти", "Воронеж", "Пенза", "Казань", "Самара", "Волгоград", "Ульяновск", "Сыктывкар", "Киров", "Чебоксары"],
  Краснодар: ["Ставрополь", "Пятигорск", "Астрахань", "Ростов-на-Дону", "Белгород", "Симферополь", "Донецк", "Сочи"],
  Хабаровск: ["Южно-Сахалинск", "Елизово"],
  Екатеринбург: ["Пермь", "Челябинск", "Курган", "Березники", "Ижевск", "Тюмень"],
  Уфа: ["Магнитогорск", "Октябрьский", "Оренбург"],
  Новосибирск: ["Кемерово", "Барнаул", "Томск", "Новокузнецк", "Бийск", "Белово"],
  Красноярск: ["Ачинск", "Зеленогорск", "Абакан"],
};

/** «(FG)Склад фасовки Абакан» → «Абакан», «(FG)Склад РЦ Москва» → «РЦ Москва» */
export function warehouseShort(name: string): string {
  return name.replace(/^\s*\(.*?\)\s*/, "").replace(/^склад\s+(фасовки\s+)?/i, "").trim() || name.trim();
}

export function guessWarehouse(name: string): { kind: WarehouseKind; hub: string | null } {
  const short = warehouseShort(name);
  if (/^рц(\s|$)/i.test(short)) return { kind: "RC", hub: null };
  const k = normKey(short);
  for (const [hub, stores] of Object.entries(HUBS)) {
    if (normKey(hub) === k) return { kind: "HUB", hub: null };
    if (stores.some((s) => normKey(s) === k)) return { kind: "STORE", hub };
  }
  return { kind: "STORE", hub: null };
}

const firstPart = (s: string) => normKey(s.split(",")[0].replace(/є/gi, "э"));

/** Значение по названию товара: сначала полное совпадение, затем — по названию до запятой. Разные значения у одного названия — не угадываем */
export function byName<T>(list: readonly (readonly [name: string, value: T])[], name: string): T | null {
  const only = (l: typeof list) => {
    const s = new Set(l.map(([, v]) => v));
    return s.size === 1 ? [...s][0] : null;
  };
  const exact = list.filter(([n]) => normKey(n) === normKey(name));
  return only(exact.length ? exact : list.filter(([n]) => firstPart(n) === firstPart(name)));
}

/** Сколько в коробке по списку из ТЗ */
export const guessBox = (name: string) => byName(BOXES, name);

/** В отчёте у газет, каталогов и купонов стоит условный остаток около миллиона — по ним остатки не ведутся */
export const FAKE_STOCK = 900_000;
