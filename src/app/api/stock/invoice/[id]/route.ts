import { getCurrentUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";
import { fmtDate } from "@/lib/format";
import { getInvoice } from "@/lib/services/invoices";
import { contactName, invoiceXlsx } from "@/lib/stock/invoice";
import { xlsxResponse } from "@/lib/xlsx";

/** Накладная в Excel по шаблону. С паспортными данными — только для тех, кто делает накладные */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const u = await getCurrentUser();
  if (!u) return new Response("Требуется вход", { status: 401 });
  if (!can(u, PERMS.stockEdit)) return new Response("Нет доступа", { status: 403 });
  const i = await getInvoice((await params).id);
  if (!i || i.deletedAt) return new Response("Накладная не найдена", { status: 404 });
  const to = contactName(i.recipientText).replace(/[\\/:*?"<>|]/g, " ").trim();
  return xlsxResponse(await invoiceXlsx(i), `Накладная ${i.number} ${to} ${fmtDate(i.date)}.xlsx`);
}
