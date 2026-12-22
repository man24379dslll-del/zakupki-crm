import { getCurrentUser } from "@/lib/auth";
import { fmtDate } from "@/lib/format";
import { canWork, getCount, recountIds } from "@/lib/services/counts";
import { countBlankXlsx } from "@/lib/stock/count";
import { xlsxResponse } from "@/lib/xlsx";

/** Бланк пересчёта «вслепую»: товары без учётного количества */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  const c = await getCount((await params).id);
  if (!c || c.deletedAt) return new Response("Инвентаризация не найдена", { status: 404 });
  if (!canWork(u, c)) return new Response("Нет доступа", { status: 403 });
  if (c.status !== "COUNTING" && c.status !== "RECOUNT") return new Response("Пересчёт сейчас не идёт", { status: 409 });
  const recount = c.status === "RECOUNT";
  const ids = recountIds(c);
  const lines = (recount ? c.lines.filter((l) => ids.has(l.id)) : c.lines).map((l) => ({ id: l.id, name: l.name }));
  const buf = await countBlankXlsx({ number: c.number, warehouse: c.warehouse, date: fmtDate(c.plannedDate), responsible: c.responsible, recount }, lines);
  return xlsxResponse(buf, `${recount ? "Повторный пересчёт" : "Бланк пересчёта"} ${c.number} ${c.warehouse}.xlsx`.replace(/[\\/:*?"<>|]/g, " "));
}
