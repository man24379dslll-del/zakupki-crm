import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { today } from "@/lib/format";
import { filterReturns, listReturns, returnNo } from "@/lib/services/returns";
import { QUALITY, SCENARIO } from "@/lib/warehouse/returns";
import { buildXlsx, xlsxResponse } from "@/lib/xlsx";

const STATE = { open: "не обработан", overdue: "просрочен", done: "обработан", late: "обработан с опозданием" };

/** Возвраты в Excel — с теми же фильтрами, что на странице */
export async function GET(req: Request) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.whReturns)) return new Response("Нет доступа", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const get = (k: string) => sp.get(k) ?? "";
  const rows = filterReturns(await listReturns(), { q: get("q"), owner: get("owner"), show: get("show"), from: get("from"), to: get("to") });
  const n = (v: string | null) => (v === null ? null : Number(v));
  const sum = (header: string, key: string) => ({ header, key, fmt: "money" as const, width: 16 });
  const buf = await buildXlsx([
    {
      name: "Возвраты",
      columns: [
        { header: "№", key: "no", width: 8 }, { header: "Получен", key: "receivedOn", fmt: "date", width: 12 }, { header: "Срок до", key: "last", fmt: "date", width: 12 }, { header: "Состояние", key: "state", width: 24 }, { header: "Обработан", key: "processedOn", fmt: "date", width: 12 },
        { header: "ИП", key: "owner", width: 22 }, { header: "Трек-номер", key: "track", width: 20 }, { header: "Доставка", key: "delivery", width: 16 }, { header: "Причина", key: "reason", width: 30 }, { header: "Качество", key: "quality", width: 24 },
        { header: "Что сделали", key: "scenario", width: 26 }, { header: "Новый заказ", key: "newOrder", width: 16 }, sum("Вернули клиенту", "refund"), sum("Стоимость отправки", "shipping"), sum("Комиссия перевода", "commission"), sum("Обратная отправка", "backShipping"), { header: "Примечание", key: "note", width: 40 },
      ],
      rows: rows.map(({ r, s }) => ({ ...r, no: returnNo(r.number), last: s.last, state: STATE[s.state], quality: r.quality ? QUALITY[r.quality] : "", scenario: r.scenario ? SCENARIO[r.scenario] : "", refund: n(r.refund), shipping: n(r.shipping), commission: n(r.commission), backShipping: n(r.backShipping) })),
    },
  ]);
  return xlsxResponse(buf, `Возвраты ${today()}.xlsx`);
}
