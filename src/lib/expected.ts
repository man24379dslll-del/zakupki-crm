/** «Сколько ещё ждём»: чистые расчёты по позициям заказов в работе. Тесты — tests/expected.test.ts */
export interface ExpectedLine {
  orderId: string;
  number: number;
  orderDate: string;
  invoiceNumber: string | null;
  supplierId: string;
  supplier: string;
  buyerId: string | null;
  productId: string;
  product: string;
  unit: string;
  qty: number;
  delivered: number;
  /** срок позиции: свой или общий срок заказа */
  due: string | null;
}

export interface ExpectedProduct {
  productId: string;
  product: string;
  unit: string;
  ordered: number;
  delivered: number;
  left: number;
  overdue: number;
  /** самый старый прошедший срок */
  overdueSince: string | null;
  /** ближайший срок начиная с сегодня */
  nextDue: string | null;
  lines: (ExpectedLine & { left: number; isOverdue: boolean })[];
}

/** Поставка сверх заказа не уменьшает ожидание по другим позициям */
export const lineLeft = (l: { qty: number; delivered: number }) => Math.max(l.qty - l.delivered, 0);
const isOverdue = (l: ExpectedLine, today: string) => lineLeft(l) > 0 && l.due !== null && l.due < today;

/** Одна строка на товар; сверху — чего ждём больше всего, пришедшее полностью — в конце */
export function byProduct(lines: ExpectedLine[], today: string): ExpectedProduct[] {
  const out = new Map<string, ExpectedProduct>();
  for (const l of lines) {
    let p = out.get(l.productId);
    if (!p) out.set(l.productId, (p = { productId: l.productId, product: l.product, unit: l.unit, ordered: 0, delivered: 0, left: 0, overdue: 0, overdueSince: null, nextDue: null, lines: [] }));
    const left = lineLeft(l);
    const late = isOverdue(l, today);
    p.ordered += l.qty;
    p.delivered += l.delivered;
    p.left += left;
    if (late) {
      p.overdue += left;
      if (!p.overdueSince || l.due! < p.overdueSince) p.overdueSince = l.due;
    } else if (left > 0 && l.due && (!p.nextDue || l.due < p.nextDue)) p.nextDue = l.due;
    p.lines.push({ ...l, left, isOverdue: late });
  }
  for (const p of out.values()) p.lines.sort((a, b) => Number(b.left > 0) - Number(a.left > 0) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.number - b.number);
  return [...out.values()].sort((a, b) => b.left - a.left || a.product.localeCompare(b.product, "ru"));
}

/** Общие цифры для шапки «Поставок» */
export function expectedTotals(lines: ExpectedLine[], today: string, weekEnd: string) {
  const sum = (list: ExpectedLine[]) => ({ qty: list.reduce((s, l) => s + lineLeft(l), 0), products: new Set(list.map((l) => l.productId)).size, orders: new Set(list.map((l) => l.orderId)).size });
  const open = lines.filter((l) => lineLeft(l) > 0);
  return { left: sum(open), overdue: sum(open.filter((l) => isOverdue(l, today))), week: sum(open.filter((l) => l.due !== null && l.due >= today && l.due <= weekEnd)) };
}

/** Поиск — по товару, поставщику и номеру счёта, как в «Ожидаемых» */
export function filterExpected(lines: ExpectedLine[], f: { q?: string; supplier?: string; buyer?: string; product?: string }) {
  const q = f.q?.trim().toLowerCase();
  return lines.filter((l) => (!f.supplier || l.supplierId === f.supplier) && (!f.buyer || l.buyerId === f.buyer) && (!f.product || l.productId === f.product) && (!q || [l.product, l.supplier, l.invoiceNumber ?? ""].some((s) => s.toLowerCase().includes(q))));
}
