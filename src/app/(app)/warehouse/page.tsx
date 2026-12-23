import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can, PERMS } from "@/lib/permissions";

/** Вход в модуль: первый раздел, на который есть право */
export default async function WarehousePage() {
  const u = await requireUser("anyRole");
  redirect(can(u, PERMS.whGoods) ? "/warehouse/goods" : can(u, PERMS.whReturns) ? "/warehouse/returns" : can(u, PERMS.whStaff) ? "/warehouse/timesheet" : can(u, PERMS.whPay) ? "/warehouse/pay" : can(u, PERMS.whPlan) ? "/warehouse/plan" : `/no-access?perm=${encodeURIComponent(PERMS.whStaff)}`);
}
