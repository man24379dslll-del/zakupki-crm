import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate } from "@/lib/format";
import { getWriteoff } from "@/lib/services/counts";
import { torg16Xlsx } from "@/lib/stock/acts";
import { xlsxResponse } from "@/lib/xlsx";

/** Акт о списании товаров по форме ТОРГ-16 */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.stockEdit)) return new Response("Нет доступа", { status: 403 });
  const w = await getWriteoff((await params).id);
  if (!w || w.deletedAt) return new Response("Акт не найден", { status: 404 });
  const buf = await torg16Xlsx({
    number: w.number,
    date: w.date,
    organization: w.organization,
    inn: w.inn,
    warehouse: w.warehouseName,
    basis: w.basis,
    commission: (w.commission ?? "").split("\n").filter(Boolean),
    items: w.items,
  });
  return xlsxResponse(buf, `ТОРГ-16 № ${w.number} ${w.warehouse} ${fmtDate(w.date)}.xlsx`.replace(/[\\/:*?"<>|]/g, " "));
}
