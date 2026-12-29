/** Канал и линейка товара склада. Каналов только четыре (решение заказчика), линейки — из справочника наборов. Покрыто тестами */
export const CHANNELS = ["ПП", "ЗДР", "ФТ", "Лаки"] as const;
export type Channel = (typeof CHANNELS)[number];
export const LINES = ["ПП-1", "ПП-2", "ЗДР-1", "ЗДР-2", "ЗДР-3", "ЗДР-Премиум", "ФТ-1", "Лаки", "Тест"];
/** Значение фильтра «не указан» */
export const NOT_SET = "none";

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Канал из таблицы склада, как бы его там ни записали. ВБ, каталог, «СНЯТО…» — не канал: null */
export function channelOf(s: string | null | undefined): Channel | null {
  const t = clean(s).toLowerCase();
  // «ФТ-ЗДР»: в справочнике наборов эти товары стоят в линейке ЗДР-3
  if (/^(здр|фт ?- ?здр)/.test(t)) return "ЗДР";
  if (/^(пп(?![а-яё])|поля(?![а-яё]))/.test(t)) return "ПП";
  if (/^(фт(?![а-яё])|фитотрейд)/.test(t)) return "ФТ";
  return /^лаки(?![а-яё])/.test(t) ? "Лаки" : null;
}

/** «здр-3» → «ЗДР-3», «тест» → «Тест»; то, что на линейку не похоже, — null */
export function lineOf(s: string | null | undefined): string | null {
  const t = clean(s);
  if (/^(лаки|тест)$/i.test(t)) return t[0].toUpperCase() + t.slice(1).toLowerCase();
  const m = t.match(/^(здр|пп|фт) ?- ?([0-9a-zа-яё]{1,20})$/i);
  return m ? `${m[1].toUpperCase()}-${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : null;
}

export interface Group {
  channel: string | null;
  line: string | null;
}
/** Линейка сама говорит, какой это канал; «Тест» бывает в любом. У канала «Лаки» линейка одна, её и ставим. wrong — выбраны разные */
export function groupOf(channel: string | null, line: string | null): Group & { wrong: Channel | null } {
  const own = channelOf(line);
  return { channel: own ?? channel, line: line ?? (channel === "Лаки" ? "Лаки" : null), wrong: own && channel && own !== channel ? own : null };
}

/** Линейка товара по нескольким товарам СРМ: та, что встречается чаще */
export function mainLine(votes: { line: string; n: number }[]): string | null {
  return [...votes].sort((a, b) => b.n - a.n || a.line.localeCompare(b.line, "ru"))[0]?.line ?? null;
}

export const lineList = (goods: Group[]) => [...new Set([...LINES, ...goods.flatMap((g) => (g.line ? [g.line] : []))])];
const is = (value: string | null, want: string) => !want || (want === NOT_SET ? !value : value === want);
/** Фильтр по каналу и линейке — один для страниц и Excel */
export const inGroup = (g: Group, f: { channel: string; line: string }) => is(g.channel, f.channel) && is(g.line, f.line);
