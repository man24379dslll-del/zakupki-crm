/**
 * Перенос заказа с одного нашего юрлица на другое — чистые правила (покрыты тестами), выполнение — services/transfer.ts.
 *   relabel — у заказа просто меняется юрлицо (переносится всё);
 *   split   — на новое юрлицо создаётся второй заказ, в старом остаётся остальное.
 * Принятое количество делить нельзя: либо позиция уходит целиком вместе с поставками, либо только непоставленный остаток.
 */
/** Название в кавычках; если в нём уже есть «…» (ООО «Альфа»), вторые не добавляем */
export const quoted = (name: string) => (name.includes("«") ? name : `«${name}»`);

export interface TransferItem {
  id: string;
  name: string;
  unit: string;
  qty: number;
  delivered: number;
  isClosed: boolean;
}
export type Keep = "stay" | "move";
export interface TransferChoice {
  scope: "all" | "part";
  /** что делать с уже принятыми поставками; null — не выбрано */
  deliveries: Keep | null;
  /** для части заказа: сколько перенести по каждой позиции */
  qtys: Record<string, number>;
}
export interface TransferMove {
  itemId: string;
  /** full — позиция уходит целиком (с поставками, если они есть); part — только количество qty */
  kind: "full" | "part";
  qty: number;
}
export type TransferPlan = { error: string } | { mode: "relabel" | "split"; moves: TransferMove[] };

const EPS = 1e-6;
const f = (n: number) => n.toLocaleString("ru-RU", { maximumFractionDigits: 3 });

/** Сколько по позиции ещё ждём (у закрытых — ничего) */
export const restOf = (i: Pick<TransferItem, "qty" | "delivered" | "isClosed">) => (i.isClosed ? 0 : Math.max(i.qty - i.delivered, 0));

export function planTransfer(items: TransferItem[], c: TransferChoice): TransferPlan {
  if (!items.length) return { error: "В заказе нет позиций" };
  const hasDeliveries = items.some((i) => i.delivered > 0);
  const all = (): TransferPlan => ({ mode: "relabel", moves: items.map((i) => ({ itemId: i.id, kind: "full", qty: i.qty })) });

  if (c.scope === "all") {
    if (!hasDeliveries || c.deliveries === "move") return all();
    if (c.deliveries === null) return { error: "По заказу уже есть поставки — выберите, что с ними делать" };
    const moves = items.filter((i) => restOf(i) > EPS).map((i): TransferMove => ({ itemId: i.id, kind: i.delivered > 0 ? "part" : "full", qty: restOf(i) }));
    return moves.length ? { mode: "split", moves } : { error: "Всё уже поставлено, переносить нечего. Чтобы перевести заказ вместе с поставками, выберите «Перенести поставки»" };
  }

  const moves: TransferMove[] = [];
  for (const i of items) {
    const q = c.qtys[i.id] ?? 0;
    if (Number.isNaN(q) || q < 0) return { error: `«${i.name}»: неверное количество` };
    if (q < EPS) continue;
    const rest = restOf(i);
    if (Math.abs(q - i.qty) < EPS && (i.delivered <= 0 || c.deliveries === "move")) moves.push({ itemId: i.id, kind: "full", qty: i.qty });
    else if (q <= rest + EPS) moves.push({ itemId: i.id, kind: "part", qty: q });
    else if (i.delivered > 0)
      return { error: `«${i.name}»: заказано ${f(i.qty)}, уже принято ${f(i.delivered)}. Перенести можно ${rest > 0 ? `остаток — до ${f(rest)}, либо` : "только"} всю позицию (${f(i.qty)}) вместе с поставками — тогда выберите «Перенести поставки»` };
    else return { error: `«${i.name}»: в заказе ${f(i.qty)} ${i.unit}., перенести больше нельзя` };
  }
  if (!moves.length) return { error: "Укажите количество хотя бы по одной позиции" };
  return moves.length === items.length && moves.every((m) => m.kind === "full") ? all() : { mode: "split", moves };
}
