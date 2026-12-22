import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate, fmtDateTime } from "@/lib/format";
import { getCount } from "@/lib/services/counts";
import { compare } from "@/lib/stock/count";
import { countActXlsx } from "@/lib/stock/acts";
import { xlsxResponse } from "@/lib/xlsx";

/** Акт инвентаризации (сличительная ведомость) — для руководителя, после сдачи пересчёта */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.stockEdit)) return new Response("Нет доступа", { status: 403 });
  const c = await getCount((await params).id);
  if (!c || c.deletedAt) return new Response("Инвентаризация не найдена", { status: 404 });
  if (c.status !== "REVIEW" && c.status !== "APPROVED") return new Response("Пересчёт ещё не сдан", { status: 409 });
  const name = new Map(c.lines.map((l) => [l.id, l.name]));
  const buf = await countActXlsx(
    {
      number: c.number,
      warehouse: c.warehouseName,
      plannedDate: fmtDate(c.plannedDate),
      startedAt: c.startedAt ? fmtDateTime(c.startedAt) : null,
      submittedAt: c.submittedAt ? fmtDateTime(c.submittedAt) : null,
      approvedAt: c.approvedAt ? fmtDateTime(c.approvedAt) : null,
      responsible: c.responsible,
      approvedBy: c.approvedBy,
      note: c.note,
    },
    compare(c.lines, c.regrades),
    c.regrades.map((g) => ({ short: name.get(g.shortLineId) ?? "", surplus: name.get(g.surplusLineId) ?? "", qty: g.qty })),
  );
  return xlsxResponse(buf, `Акт инвентаризации ${c.number} ${c.warehouse} ${fmtDate(c.plannedDate)}${c.status === "APPROVED" ? "" : " (черновик)"}.xlsx`.replace(/[\\/:*?"<>|]/g, " "));
}
