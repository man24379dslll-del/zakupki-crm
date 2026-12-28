import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate } from "@/lib/format";
import { crmStart, getTransfer, listGoods, transferNo, transferTitle, turnover } from "@/lib/services/goods";
import { dayKinds, fieldsOf, lineFields, MOVE_KINDS, MOVES } from "@/lib/warehouse/goods";
import { goodsBlankXlsx } from "@/lib/warehouse/goods-xlsx";
import { isDate } from "@/lib/warehouse/month";
import { buildXlsx, xlsxResponse } from "@/lib/xlsx";
import { filterRows, period } from "@/app/(app)/warehouse/goods/view";

/** Остатки товара за период в Excel (как на странице) или пустой бланк: ?blank=count|moves&date=, ?blank=transfer&id= */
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
  const { from, to } = period(get("from"), get("to"));
  const rows = filterRows(await turnover(from, to), { q: get("q"), category: get("category"), channel: get("channel"), show: get("show") });
  const q = (header: string, key: string) => ({ header, key, fmt: "qty" as const, width: 14 });
  const buf = await buildXlsx([
    {
      name: "Остатки",
      columns: [
        { header: "Товар", key: "name", width: 58 },
        { header: "Категория", key: "category", width: 20 },
        { header: "Канал", key: "channel", width: 16 },
        { header: "Пометка", key: "mark", width: 10 },
        q("Остаток", "good"),
        q("Брак", "bad"),
        q("Едет к нам", "coming"),
        q("Было на начало", "start"),
        ...MOVE_KINDS.map((k) => q(MOVES[k].label, k)),
        q("Пересчёт", "adjust"),
        { header: "Считали", key: "counted", fmt: "date", width: 12 },
      ],
      rows: rows.map((r) => ({ ...r.g, good: r.end.good, bad: r.end.defect, coming: r.coming, start: r.start.good, ...r.moves, adjust: r.adjust, counted: r.end.countedOn })),
    },
  ]);
  return xlsxResponse(buf, `Остатки Балашиха ${from}—${to}.xlsx`);
}
