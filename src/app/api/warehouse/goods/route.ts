import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate, today } from "@/lib/format";
import { orderDays, orderList } from "@/lib/services/crm-orders";
import { movement, stockView } from "@/lib/services/crm-sync";
import { crmStart, getTransfer, listGoods, transferNo, transferTitle } from "@/lib/services/goods";
import { dayKinds, fieldsOf, lineFields, MOVE_KINDS, MOVES } from "@/lib/warehouse/goods";
import { goodsBlankXlsx } from "@/lib/warehouse/goods-xlsx";
import { isDate } from "@/lib/warehouse/month";
import { buildXlsx, xlsxResponse } from "@/lib/xlsx";
import { filterRows, filterStock, orderPeriod, period, STATE } from "@/app/(app)/warehouse/goods/view";

const round = (n: number) => Math.round(n * 10) / 10;

/** «Остатки» в Excel, как на странице: ?tab=stock — запас, ?tab=orders — заказы, иначе движение за период; или пустой бланк: ?blank=count|moves&date=, ?blank=transfer&id= */
export async function GET(req: Request) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.whGoods)) return new Response("Нет доступа", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const get = (k: string) => sp.get(k) ?? "";
  const blank = get("blank");
  if (blank === "transfer") {
    const d = /^[0-9a-f-]{36}$/.test(get("id")) ? await getTransfer(get("id")) : null;
    if (!d) return new Response("Перемещение не найдено", { status: 404 });
    const by = new Map(d.lines.map((l) => [l.goodsId, { sent: l.sent, received: l.received, defect: l.defect }]));
    // сначала то, что уже в перемещении: по нему принимают, остальное — ниже
    const goods = (await listGoods()).filter((g) => g.isActive || by.has(g.id)).sort((a, b) => Number(by.has(b.id)) - Number(by.has(a.id)));
    return xlsxResponse(await goodsBlankXlsx("transfer", transferNo(d.t.number), goods.map((g) => ({ ...g, values: by.get(g.id) })), `${transferTitle(d.t)}, отправлено ${fmtDate(d.t.sentOn)}`, lineFields(d.t.direction)), `Перемещение ${transferNo(d.t.number)}.xlsx`);
  }
  if (blank) {
    const date = get("date");
    if ((blank !== "count" && blank !== "moves") || !isDate(date)) return new Response("Неверная ссылка", { status: 400 });
    const goods = (await listGoods()).filter((g) => g.isActive);
    const columns = blank === "moves" ? Object.fromEntries(dayKinds(date, await crmStart()).map((k) => [k, MOVES[k].label])) : fieldsOf(blank);
    return xlsxResponse(await goodsBlankXlsx(blank, date, goods, undefined, columns), `${blank === "count" ? "Пересчёт" : "Движение товара"} ${date}.xlsx`);
  }
  if (get("tab") === "stock") {
    const d = await stockView();
    const rows = filterStock(d.rows, { q: get("q"), category: get("category"), channel: get("channel"), line: get("line"), show: get("show") });
    const n = (header: string, key: string, width = 14) => ({ header, key, fmt: "qty" as const, width });
    const text = (header: string, key: string, width: number) => ({ header, key, width });
    const buf = await buildXlsx([
      {
        name: "Запас",
        columns: [text("Товар", "name", 58), text("Категория", "category", 20), text("Канал", "channel", 10), text("Линейка", "line", 14), text("Пометка", "mark", 10), n("Остаток", "good"), n("Брак", "defect"), n("Едет к нам", "coming"), n("Отправляем в день", "shipped", 18), n("Возврат в день", "returned"), n("Расход в день", "net"), n(`Держать от (${d.days.min} дн.)`, "low", 20), n(`до (${d.days.max} дн.)`, "high"), ...(d.compare ? [n("Хватит, дней", "left"), text("Состояние", "state", 16)] : [])],
        rows: rows.map((r) => ({ ...r.g, good: r.good, defect: r.defect, coming: r.coming, shipped: round(r.avg.shipped), returned: round(r.avg.returned), net: round(r.avg.net), low: r.low, high: r.high, left: r.left, state: r.state && STATE[r.state].label })),
      },
    ]);
    return xlsxResponse(buf, `Запас Балашиха ${today()}.xlsx`);
  }
  if (get("tab") === "orders") {
    const p = orderPeriod(get("from"), get("to"));
    const [days, list] = await Promise.all([orderDays(p.from, p.to), orderList({ ...p, q: get("q"), kind: get("kind") })]);
    const n = (header: string, key: string) => ({ header, key, fmt: "qty" as const, width: 20 });
    const buf = await buildXlsx([
      {
        name: "Заказы",
        columns: [{ header: "Заказ", key: "id", width: 14 }, { header: "День", key: "date", fmt: "date", width: 12 }, { header: "Что", key: "what", width: 14 }, { header: "Штук", key: "qty", fmt: "qty", width: 10 }, { header: "Товар", key: "goods", width: 110 }],
        rows: list.rows.map((r) => ({ id: r.id, date: r.date, what: r.kind === "shipped" ? "отправлен" : r.cancelled ? "отменён" : "вернулся", qty: r.lines.reduce((a, l) => a + l.qty, 0), goods: r.lines.map((l) => `${l.name} × ${l.qty}`).join(", ") })),
      },
      { name: "По дням", columns: [{ header: "День", key: "date", fmt: "date", width: 12 }, n("Заказов отправлено", "shipped"), n("Отправлено, шт.", "shippedQty"), n("Заказов вернулось", "returned"), n("Вернулось, шт.", "returnedQty")], rows: days.map((d) => ({ ...d })) },
    ]);
    return xlsxResponse(buf, `Заказы Балашиха ${p.from}—${p.to}.xlsx`);
  }
  const { from, to } = period(get("from"), get("to"));
  const rows = filterRows((await movement(from, to)).rows, { q: get("q"), category: get("category"), channel: get("channel"), line: get("line"), show: get("show") });
  const q = (header: string, key: string) => ({ header, key, fmt: "qty" as const, width: 14 });
  const buf = await buildXlsx([
    {
      name: "Остатки",
      columns: [
        { header: "Товар", key: "name", width: 58 },
        { header: "Категория", key: "category", width: 20 },
        { header: "Канал", key: "channel", width: 10 },
        { header: "Линейка", key: "line", width: 14 },
        { header: "Пометка", key: "mark", width: 10 },
        q("Остаток", "good"),
        q("Брак", "bad"),
        q("Едет к нам", "coming"),
        q("Было на начало", "start"),
        ...MOVE_KINDS.map((k) => q(MOVES[k].label, k)),
        q("Отправлено по СРМ, остаток не меняет", "crmShipped"),
        q("Вернулось по СРМ, остаток не меняет", "crmReturned"),
        q("Пересчёт", "adjust"),
        { header: "Считали", key: "counted", fmt: "date", width: 12 },
      ],
      rows: rows.map((r) => ({ ...r.g, good: r.end.good, bad: r.end.defect, coming: r.coming, start: r.start.good, ...r.moves, crmShipped: r.crm.shipped, crmReturned: r.crm.returned, adjust: r.adjust, counted: r.end.countedOn })),
    },
  ]);
  return xlsxResponse(buf, `Остатки Балашиха ${from}—${to}.xlsx`);
}
