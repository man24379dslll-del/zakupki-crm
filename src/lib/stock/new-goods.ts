import { normKey } from "../normalize";

/** Карточка товара в СРМ. Номера растут: у новой карточки номер больше, чем у всех прежних */
export interface ApiCard {
  id: number;
  name: string;
}
interface Known {
  id: string;
  name: string;
  key: string;
  crmId: number | null;
}
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * Сверяет карточки СРМ с нашими товарами. last — самый большой номер, который уже видели; null — первая сверка:
 * всё, что есть в СРМ сейчас, новым не считается.
 * link — запомнить номер карточки, rename — товар переименовали в СРМ (не новый), fresh — новые карточки.
 */
export function matchCards(known: Known[], cards: ApiCard[], last: number | null) {
  const list = cards.map((c) => ({ id: c.id, name: clean(c.name), key: normKey(c.name) })).filter((c) => c.key).sort((a, b) => a.id - b.id);
  const byKey = new Map<string, (typeof list)[number]>();
  for (const c of list) if (!byKey.has(c.key)) byKey.set(c.key, c);
  const byId = new Map(list.map((c) => [c.id, c]));
  const keys = new Set(known.map((k) => k.key));
  const ids = new Set(known.flatMap((k) => (k.crmId === null ? [] : [k.crmId])));
  const link: { id: string; crmId: number }[] = [];
  const rename: { id: string; from: string; name: string; key: string }[] = [];
  for (const k of known) {
    if (k.crmId === null) {
      const c = byKey.get(k.key);
      if (!c || ids.has(c.id)) continue;
      ids.add(c.id);
      link.push({ id: k.id, crmId: c.id });
      continue;
    }
    const c = byId.get(k.crmId);
    // прежнее название ещё есть в СРМ у другой карточки или новое уже занято — не трогаем
    if (!c || c.key === k.key || keys.has(c.key) || byKey.has(k.key)) continue;
    keys.delete(k.key);
    keys.add(c.key);
    rename.push({ id: k.id, from: k.name, name: c.name, key: c.key });
  }
  const fresh = last === null ? [] : [...byKey.values()].filter((c) => c.id > last && !ids.has(c.id) && !keys.has(c.key));
  return { link, rename, fresh };
}

/** Газеты, каталоги и купоны: остаток в СРМ условный, в заявках их обычно не учитывают */
export const looksPrinted = (name: string) => /газет|каталог|купон|листовк|буклет/i.test(name);

/** Уведомление о новых товарах: один — по имени, несколько — одним сообщением */
export function newGoodsNotice(names: string[]) {
  const list = names.slice(0, 5).join("; ") + (names.length > 5 ? ` и ещё ${names.length - 5}` : "");
  return names.length === 1
    ? { title: `Новый товар в СРМ: ${names[0]}`, body: "Проверьте и подтвердите. До этого он виден в остатках, но в заявки не попадает" }
    : { title: `Новые товары в СРМ: ${names.length}`, body: `${list}. Проверьте и подтвердите. До этого они видны в остатках, но в заявки не попадают` };
}
