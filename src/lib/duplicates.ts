/**
 * Похожие заказы (возможные дубли) у одного поставщика: тот же номер счёта или те же товары в том же количестве.
 * Чистые правила, без базы; запросы — services/duplicates.ts.
 */
export interface DupOrder {
  supplierId: string;
  orderDate: string;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  /** null в productId — нового товара ещё нет в справочнике */
  items: { productId: string | null; qty: number }[];
  /** заказы, разделённые переносом между юрлицами, — одна группа, дублями друг друга не считаются */
  group?: string;
  /** партии по одному договору одинаковы по графику — это не дубли */
  contractId?: string | null;
}
export type DupReason = "invoice" | "goods";

/** Одинаковый заказ за столько дней — повод спросить; реже — обычная повторная закупка */
export const SAME_GOODS_DAYS = 30;
/** Нумерация счетов у поставщика каждый год начинается заново: такой же номер через полгода и больше — другой счёт */
export const SAME_INVOICE_DAYS = 180;

/** «№ 00162», «Счёт 162 от 18.12.2026» и «162» — один номер. Без цифр («б/н», «нал») — номера нет */
export function invoiceKey(s: string | null | undefined): string | null {
  const k = (s ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/\s+от\s+\d.*$/, "")
    .replace(/^\s*(счет|сч\.?)(?=[\s№#\d])/, "")
    .replace(/[\s№#"«»]/g, "")
    .replace(/^0+(?=\d)/, "");
  return /\d/.test(k) ? k : null;
}

/** Состав заказа без учёта порядка строк; цена не важна */
function goodsKey(items: DupOrder["items"]): string | null {
  const m = new Map<string, number>();
  for (const i of items) {
    if (!i.productId) return null;
    m.set(i.productId, (m.get(i.productId) ?? 0) + i.qty);
  }
  return m.size ? [...m].map(([id, q]) => `${id}:${Math.round(q * 1000)}`).sort().join("|") : null;
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Чем похожи два заказа; пустой список — не похожи */
export function dupReasons(a: DupOrder, b: DupOrder): DupReason[] {
  if (a.supplierId !== b.supplierId || (a.group && a.group === b.group)) return [];
  const out: DupReason[] = [];
  const inv = invoiceKey(a.invoiceNumber);
  if (inv && inv === invoiceKey(b.invoiceNumber) && daysApart(a.invoiceDate ?? a.orderDate, b.invoiceDate ?? b.orderDate) <= SAME_INVOICE_DAYS) out.push("invoice");
  if (daysApart(a.orderDate, b.orderDate) <= SAME_GOODS_DAYS && !(a.contractId && a.contractId === b.contractId)) {
    const g = goodsKey(a.items);
    if (g && g === goodsKey(b.items)) out.push("goods");
  }
  return out;
}

/**
 * Помечать ли пару в списке. Пометка висит постоянно, поэтому строже предупреждения:
 * те же товары по двум разным счетам — это повторная закупка, а не дубль.
 */
export function isDupPair(a: DupOrder, b: DupOrder): boolean {
  const r = dupReasons(a, b);
  if (r.includes("invoice")) return true;
  const ka = invoiceKey(a.invoiceNumber), kb = invoiceKey(b.invoiceNumber);
  return r.length > 0 && !(ka && kb && ka !== kb);
}
