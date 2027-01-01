import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getCurrentUser } from "@/lib/auth";
import { can, PERMS, seesAllContracts, seesAllFin } from "@/lib/permissions";
import { FIN_LOG, logActivity, PAY_LOG } from "@/lib/audit";
import { buildXlsx, xlsxResponse } from "@/lib/xlsx";
import { today } from "@/lib/format";

/** Полная выгрузка всех таблиц (кроме паролей и сессий) — ручная резервная копия. wh_crm_orders не выгружается: это сотни тысяч номеров заказов из СРМ, итоги по дням — в wh_crm_days. fin_orders тоже: их снова даст СРМ */
const TABLES = ["suppliers", "supplier_buyers", "products", "product_suppliers", "legal_entities", "directions", "purchase_orders", "purchase_order_items", "order_transfers", "deliveries", "delivery_items", "payments", "tasks", "task_items", "task_orders", "task_watchers", "task_comments", "comments", "documents", "supplier_contracts", "contract_stages", "contract_weeks", "contract_dates", "contract_approvals", "contract_approval_steps", "supply_plan_entries", "stock_warehouses", "stock_products", "stock_snapshots", "stock_contacts", "stock_invoices", "stock_invoice_items", "wh_goods", "wh_goods_moves", "wh_goods_counts", "wh_transfers", "wh_transfer_lines", "wh_crm_products", "wh_crm_parts", "wh_crm_links", "wh_crm_days", "wh_returns", "wh_employees", "wh_timesheet", "wh_output", "wh_complaints", "wh_schedule", "wh_plans", "wh_tariffs", "wh_advances", "wh_closed_months", "fin_desks", "fin_desk_users", "fin_areas", "fin_articles", "fin_requests", "fin_transfers", "fin_checks", "activity_logs", "import_batches", "settings"];

export async function GET() {
  const u = await getCurrentUser();
  if (!u || !can(u, PERMS.settingsEdit)) return new Response("Нет доступа", { status: 403 });
  const sheets = [];
  const users = await db.execute(sql`SELECT u.id, u.login, u.name, u.email, u.phone, u.position, r.code AS role, u.extra_permissions, u.revoked_permissions, u.is_active, u.deleted_at, u.created_at FROM users u JOIN roles r ON r.id = u.role_id`);
  sheets.push({ name: "users", columns: Object.keys(users.rows[0] ?? {}).map((k) => ({ header: k, key: k })), rows: users.rows as Record<string, unknown>[] });
  for (const t of TABLES) {
    if (/contract/.test(t) && !seesAllContracts(u)) continue;
    if (t.startsWith("stock_") && !can(u, /contacts|invoice/.test(t) ? PERMS.stockEdit : PERMS.stockView)) continue;
    if (t.startsWith("wh_") && !can(u, /tariffs|advances/.test(t) ? PERMS.whPay : t === "wh_plans" ? PERMS.whPlan : /^wh_(goods|transfer|crm)/.test(t) ? PERMS.whGoods : t === "wh_returns" ? PERMS.whReturns : PERMS.whStaff)) continue;
    if (t.startsWith("fin_") && !seesAllFin(u)) continue;
    const hide = [!can(u, PERMS.whPay) && PAY_LOG, !seesAllContracts(u) && "contract", ...(seesAllFin(u) ? [] : Object.values(FIN_LOG))].filter(Boolean);
    const where = t === "activity_logs" && hide.length ? ` WHERE entity_type NOT IN ('${hide.join("', '")}')` : "";
    const res = await db.execute(sql.raw(`SELECT * FROM ${t}${where}`));
    const rows = (res.rows as Record<string, unknown>[]).map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v])));
    const keys = res.fields.map((f) => f.name);
    sheets.push({ name: t, columns: keys.map((k) => ({ header: k, key: k })), rows });
  }
  await logActivity(db, { userId: u.id, action: "export", entityType: "settings", entityId: "backup", summary: "Скачана полная резервная копия данных" });
  return xlsxResponse(await buildXlsx(sheets), `crm-backup-${today()}.xlsx`);
}
