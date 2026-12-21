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

/** Сколько в коробке: сначала полное совпадение названия, затем — по названию до запятой, если оно одно */
export function guessBox(name: string): number | null {
  const k = normKey(name);
  const exact = BOXES.find(([n]) => normKey(n) === k);
  if (exact) return exact[1];
  const near = new Set(BOXES.filter(([n]) => firstPart(n) === firstPart(name)).map(([, q]) => q));
  return near.size === 1 ? [...near][0] : null;
}

/** В отчёте у газет, каталогов и купонов стоит условный остаток около миллиона — по ним остатки не ведутся */
export const FAKE_STOCK = 900_000;
