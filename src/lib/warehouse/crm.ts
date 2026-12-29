/**
 * Отправки и возвраты склада Балашихи по заказам СРМ: разбор наборов и узнавание товаров. Чистые функции, покрыты тестами.
 * Правила (решения заказчика 28.12.2026): товар уходит в день статуса «Отправлен», возвращается в день статуса «Вернулся»;
 * только Почта, CDEK и 5Post (курьерские заказы — не наш склад); газеты, каталоги и купоны считаются вместе с товаром.
 */

/** Что лежит в товаре СРМ: линейка и сколько её упаковок */
export interface Part {
  key: string;
  name: string;
  qty: number;
}

/** Буквы и цифры через один пробел: регистр, ё, кавычки, дефисы и знаки не важны */
export const plainKey = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/ё/g, "е").replace(/[^0-9a-zа-я]+/g, " ").trim();
const SIZE = /(?<![а-яё])р(?:азмер)?\.?\s*(\d{2}(?:\s*[-–/]\s*\d{2})?)(?!\d)/i;
/** Размер стелек: «(пара, р. 39-42)» → «39 42». Стельки каждого размера — отдельный товар склада; у остальных товаров — null */
export const insoleSize = (s: string | null | undefined) => (/стельк/i.test(s ?? "") ? plainKey(s!.match(SIZE)?.[1]) || null : null);
/** Ключ линейки: без фасовки после запятой и без формы выпуска в конце. «Амокардин, 30 капсул» и «Амокардин капсулы» — одно */
export function lineKey(s: string | null | undefined): string {
  const size = insoleSize(s);
  if (size) return `${plainKey(s!.replace(SIZE, " ").split(",")[0])} р ${size}`;
  return plainKey((s ?? "").split(",")[0]).replace(/ (эликсир|капсулы|аппарат|фитосвечи|60 капс|новый)$/, "");
}
/**
 * Разные упаковки одного товара на складе лежат отдельно (решение заказчика), а в справочнике наборов записаны одной линейкой.
 * Ключ — линейка справочника, значение — название товара склада по названию набора.
 */
const PACKS: Record<string, (name: string) => string | null> = {
  "морской коллаген": (n) => (/№\s*\d/.test(n) ? `Морской коллаген №${n.match(/№\s*(\d+)/)![1]}` : null),
  "mi ri ne детокс патчи": (n) => (/коробк/i.test(n) ? "Mi-Ri-Ne ДЕТОКС-патчи 1 КОРОБКА из 5 пар" : /пакетик|лаванд/i.test(n) ? "Mi-Ri-Ne ДЕТОКС-ПАТЧИ для ног с лавандой, 16 г" : null),
};
/** В поиске набран номер заказа, а не товар: «32894201», «№ 32894201». Короткие числа — это «№8» или «60» из названия */
export const orderNumber = (q: string) => q.match(/^\s*№?\s*(\d{5,})\s*$/)?.[1] ?? null;
export const PACK_LINES = Object.keys(PACKS);
/** Товар склада для упаковки из названия набора; null — эту линейку по упаковкам не делим */
export const packLine = (name: string, line: string): string | null => PACKS[lineKey(line)]?.(name) ?? null;
const has = (text: string, word: string) => ` ${text} `.includes(` ${word} `);

/** «… 4 уп.», «(4 уп)» — сколько упаковок написано в названии; несколько чисел или ни одного — null */
export function packsInName(name: string): number | null {
  const all = [...name.matchAll(/(\d+)\s*\)?\s*уп(?![а-я]*овк)/gi)];
  return all.length === 1 && !/\d\s*\+\s*\d/.test(name) ? Number(all[0][1]) : null;
}

export interface KitRow {
  id: number;
  name: string;
  /** Товар, Набор, Служебный */
  type: string;
  first: string;
  firstQty: number | null;
  second: string;
  secondQty: number | null;
  third?: string;
  thirdQty?: number | null;
}

/**
 * Состав товара по справочнику наборов. null — справочнику верить нельзя, пусть состав укажет человек:
 * нет количества, пометка «ошибка», число упаковок не совпадает с названием или указана другая линейка.
 */
export function kitParts(r: KitRow, lines: string[]): Part[] | null {
  const part = (name: string, qty: number): Part => ({ key: lineKey(name), name: name.trim(), qty });
  if (r.type === "Служебный") return [part(r.name, 1)];
  // в справочнике все размеры стелек записаны одной линейкой, поэтому берём название самого товара
  if (insoleSize(r.name) && isSingle(r.name) && !r.second && !r.third) r = { ...r, first: r.name };
  if (!r.first || !lineKey(r.first) || /ошибка/i.test(r.name)) return null;
  const named = packsInName(r.name);
  const qty = r.firstQty ?? (r.type === "Товар" && named === null ? 1 : null);
  if (!qty) return null;
  const pack = packLine(r.name, r.first);
  const more = [{ name: r.second, qty: r.secondQty }, { name: r.third, qty: r.thirdQty }].filter((x) => x.name);
  if (more.length) {
    // у одного из товаров не указано, сколько упаковок, или товар записан дважды — состав неизвестен целиком
    if (more.some((x) => !x.qty)) return null;
    const parts = [part(pack ?? r.first, qty), ...more.map((x) => part(packLine(r.name, x.name!) ?? x.name!, x.qty!))];
    return new Set(parts.map((p) => p.key)).size === parts.length ? parts : null;
  }
  if (named !== null && named !== qty) return null;
  if (pack) return [part(pack, qty)];
  const text = plainKey(r.name);
  const own = plainKey(r.first);
  // «Амокардин Актив 4 уп.», записанный как «Амокардин»: в названии есть более точная линейка
  const exact = lines.filter((l) => has(plainKey(l), own) && plainKey(l) !== own && has(text, plainKey(l))).sort((a, b) => b.length - a.length)[0];
  if (exact) return [part(exact, qty)];
  // «Разнохвоя 4 уп.», записанная как «Разнохвоя плюс»: указана линейка, которой в названии нет
  if (!has(text, own) && lines.some((l) => plainKey(l) !== own && has(own, plainKey(l)) && has(text, plainKey(l)))) return null;
  return [part(r.first, qty)];
}

/** Подсказка для товара, которого нет в справочнике: самая длинная известная линейка в названии и число упаковок */
export function suggestKit(name: string, lines: string[]): { line: string; qty: number } | null {
  const text = plainKey(name);
  const line = lines.filter((l) => plainKey(l).length > 3 && has(text, plainKey(l))).sort((a, b) => plainKey(b).length - plainKey(a).length)[0];
  return line ? { line, qty: packsInName(name) ?? 1 } : null;
}
/** Обычный товар, а не набор: в названии нет ни числа упаковок, ни «+» */
export const isSingle = (name: string) => !/\d\s*\)?\s*уп|\+|курс|набор|комплект/i.test(name);

/** Ищет товар склада по названию линейки. Нашлось несколько — берётся единственный не снятый с продажи, иначе решает человек */
export function goodsMatcher(goods: { id: string; name: string; mark: string | null; isActive: boolean }[]) {
  const by = new Map<string, Map<string, boolean>>();
  const add = (k: string, g: (typeof goods)[number]) => {
    if (!k) return;
    if (!by.has(k)) by.set(k, new Map());
    by.get(k)!.set(g.id, g.mark === "СНЯТО");
  };
  for (const g of goods) {
    if (!g.isActive) continue;
    add(lineKey(g.name), g);
    if (insoleSize(g.name)) continue;
    add(lineKey(g.name.replace(/\([^)]*\)/g, " ")), g);
    for (const m of g.name.split(",")[0].matchAll(/\(([^)]+)\)/g)) add(lineKey(m[1]), g);
  }
  return (key: string): string | null => {
    const found = [...(by.get(key) ?? [])];
    const live = found.filter(([, gone]) => !gone);
    return found.length === 1 ? found[0][0] : live.length === 1 ? live[0][0] : null;
  };
}

// ---------- заказы ----------
/** Заказ без личных данных: только номер, даты и товары */
export interface CrmOrder {
  id: number;
  createdOn: string;
  /** день передачи в доставку; может появиться позже статуса */
  handedOn: string | null;
  items: { id: number; name: string; qty: number }[];
}
interface RawOrder {
  id: number;
  created_at: string;
  handed_to_shipment_at: string | null;
  products?: { product_id: number | string; name: string; quantity: number | string }[];
}
/** Из ответа СРМ берётся только нужное: имена, телефоны и адреса клиентов дальше не идут */
export function toOrder(o: RawOrder): CrmOrder {
  const items = new Map<number, CrmOrder["items"][number]>();
  for (const p of o.products ?? []) {
    const id = Number(p.product_id);
    const qty = Math.round(Number(p.quantity) || 0);
    if (!id || qty <= 0) continue;
    const have = items.get(id);
    if (have) have.qty += qty;
    else items.set(id, { id, name: String(p.name ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || `Товар ${id}`, qty });
  }
  return { id: Number(o.id), createdOn: o.created_at.slice(0, 10), handedOn: o.handed_to_shipment_at?.slice(0, 10) ?? null, items: [...items.values()] };
}

export const SENT = "Отправлен";
export const isReturned = (status: string) => /вернулся/i.test(status);
export const isCancelled = (status: string) => /отмена/i.test(status);
export interface StatusStep {
  to: string;
  changed_at: string;
}
/** День статуса по истории заказа: отправка — первая, возврат и отмена — последние */
export function statusDay(history: StatusStep[], is: (to: string) => boolean, which: "first" | "last"): string | null {
  const days = history.filter((h) => is(h.to)).map((h) => h.changed_at.slice(0, 10)).sort();
  return (which === "first" ? days[0] : days[days.length - 1]) ?? null;
}
