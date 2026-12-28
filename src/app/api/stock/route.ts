import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { today } from "@/lib/format";
import { hubShipmentsInOrder, loadStock, shipmentsInOrder } from "@/lib/services/stock";
import { buildXlsx, xlsxResponse, type Col } from "@/lib/xlsx";

const round1 = (v: number | null) => (v === null ? null : Math.round(v * 10) / 10);

/** Все заявки одной книгой: сводная (ТЗ, п. 5), закупка и отдельный лист на каждого получателя */
export async function GET() {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.stockView)) return new Response("Нет доступа", { status: 403 });
  const d = await loadStock();
  if (!d) return new Response("Отчёт об остатках ещё не загружен", { status: 404 });
  const P = new Map(d.products.map((p) => [p.id, p]));
  const W = new Map(d.warehouses.map((w) => [w.id, w]));
  const ships = shipmentsInOrder(d);
  const title = (s: (typeof ships)[number]) => (s.warehouse.kind === "HUB" ? `ХАБ ${s.warehouse.name}` : s.warehouse.name);
  const totals = [...d.plan.products].sort((a, b) => P.get(a.productId)!.name.localeCompare(P.get(b.productId)!.name, "ru"));
  const name: Col = { header: "Товар", key: "name", width: 44 };
  const q = (header: string, key: string, width = 14): Col => ({ header, key, width, fmt: "qty" });

  const summary = {
    name: "Сводная",
    columns: [name, q("В коробке", "box"), q("Остаток на РЦ", "rc", 16), q("Ожидается приход", "coming", 19), q("Нужно всего", "need"), q("К отправке всего", "ship", 18), q("Останется на РЦ", "left", 18), q("Из них оставлено складам", "held", 26), q("Поделено: хватит всем, нед.", "even", 28), ...ships.map((s) => q(title(s), s.warehouseId, 18))],
    rows: totals.map((t) => ({
      name: P.get(t.productId)!.name,
      box: P.get(t.productId)!.boxQty,
      rc: t.rcStock,
      coming: t.ordered + t.rcIncoming,
      need: t.need,
      ship: t.shipped,
      left: t.rcLeft,
      held: t.held,
      even: round1(t.evenWeeks),
      ...Object.fromEntries(ships.map((s) => [s.warehouseId, s.lines.find((l) => l.productId === t.productId)?.ship || null])),
    })),
  };
  const buy = {
    name: "Закупка",
    columns: [name, q("Остаток на РЦ", "rc", 16), q("Уйдёт на склады", "ship", 18), q("Уже едет", "coming"), q("Расход в неделю", "avg", 18), q("Хватит, нед.", "weeks"), q("Закупить, шт.", "buy", 16), q("В коробке", "box"), q("Коробок", "boxes")],
    rows: totals
      .filter((t) => t.buy > 0)
      .map((t) => {
        const p = P.get(t.productId)!;
        return { name: p.name, rc: t.rcStock, ship: t.shipped, coming: t.ordered + t.rcIncoming, avg: Math.round(t.avgDaily * 7), weeks: round1(t.weeks), buy: t.buy, box: p.boxQty, boxes: p.boxQty ? t.buy / p.boxQty : null };
      }),
  };
  const fromHubs = {
    name: "С ХАБов на склады",
    columns: [{ header: "ХАБ", key: "hub", width: 18 }, { header: "Склад", key: "store", width: 22 }, name, q("Есть сейчас", "stock"), q("Хватит, нед.", "weeks"), q("Нужно, шт.", "need"), q("Отправить, шт.", "ship", 16), q("Позже, шт.", "later")],
    rows: hubShipmentsInOrder(d).flatMap((s) => s.lines.map((l) => ({ hub: s.hub.name, store: s.warehouse.name, name: P.get(l.productId)!.name, stock: l.stock, weeks: round1(l.weeks), need: l.need, ship: l.ship, later: l.later }))),
  };
  // имя листа в Excel: до 31 символа, без \ / * ? : [ ] и без повторов
  const used = new Set(["сводная", "закупка", "с хабов на склады"]);
  const each = ships.map((s) => {
    const base = title(s).replace(/[\\/*?:[\]']/g, " ").trim().slice(0, 27) || "Склад";
    let sheet = base;
    for (let i = 2; used.has(sheet.toLowerCase()); i++) sheet = `${base} ${i}`;
    used.add(sheet.toLowerCase());
    const stores: Col[] = s.warehouse.kind === "HUB" ? [{ header: "Из присланного складам", key: "stores", width: 60 }] : [];
    return {
      name: sheet,
      columns: [name, q("Есть сейчас", "stock"), q("Хватит, нед.", "weeks"), q("Нужно, шт.", "need"), q("Отправить, шт.", "ship", 16), q("В коробке", "box"), q("Коробок", "boxes"), ...stores],
      rows: s.lines.map((l) => {
        const p = P.get(l.productId)!;
        return {
          name: p.name,
          stock: l.stock,
          weeks: round1(l.weeks),
          need: l.need,
          ship: l.ship,
          box: p.boxQty,
          boxes: p.boxQty ? Math.round((l.ship / p.boxQty) * 100) / 100 : null,
          stores: l.stores.filter((x) => x.later > 0).map((x) => `${W.get(x.warehouseId)?.name} ${x.later}`).join(", "),
        };
      }),
    };
  });
  return xlsxResponse(await buildXlsx([summary, buy, fromHubs, ...each]), `Заявки по остаткам ${today()}.xlsx`);
}
