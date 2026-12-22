import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDateTime, today } from "@/lib/format";
import { loadMovement, loadStock, loadStockAt } from "@/lib/services/stock";
import { StockApiError } from "@/lib/stock/api";
import { MOVE_LABEL, MOVE_METRICS, matrixXlsx, moveMatrix, stockMatrix, type MoveMetric } from "@/lib/stock/matrix";
import { parseView, viewTitle } from "@/lib/stock/view";
import { xlsxResponse } from "@/lib/xlsx";

/** Таблица «товары × склады» в Excel: сейчас, на дату или за период — как на странице «Остатки» → «Таблица» */
export async function GET(req: Request) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.stockView)) return new Response("Нет доступа", { status: 403 });
  const sp = new URL(req.url).searchParams;
  const { view, error } = parseView({ date: sp.get("date") ?? "", from: sp.get("from") ?? "", to: sp.get("to") ?? "" }, today());
  if (error) return new Response(error, { status: 400 });
  const q = sp.get("q") ?? "";
  try {
    if (view.mode === "period") {
      const m = sp.get("m") ?? "";
      const metric: MoveMetric = (MOVE_METRICS as string[]).includes(m) ? (m as MoveMetric) : "sold";
      const mv = await loadMovement(view.from, view.to);
      const buf = await matrixXlsx(moveMatrix(mv, metric, q), `${MOVE_LABEL[metric]} ${viewTitle(view)}, шт.`, false);
      return xlsxResponse(buf, `Остатки — ${MOVE_LABEL[metric].toLowerCase()} ${view.from}—${view.to}.xlsx`);
    }
    const d = view.mode === "date" ? await loadStockAt(view.date) : await loadStock();
    if (!d) return new Response("Данных из СРМ пока нет", { status: 404 });
    const title = view.mode === "date" ? `Остатки ${viewTitle(view)}, шт.` : `Остатки, шт. — данные из СРМ на ${fmtDateTime(d.snapshot.createdAt)}`;
    const buf = await matrixXlsx(stockMatrix(d, q), title, true);
    return xlsxResponse(buf, `Остатки по складам ${view.mode === "date" ? view.date : today()}.xlsx`);
  } catch (e) {
    if (e instanceof StockApiError) return new Response(`Не удалось получить данные из СРМ: ${e.message}`, { status: 502 });
    throw e;
  }
}
