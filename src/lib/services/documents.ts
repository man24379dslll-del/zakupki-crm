import "server-only";
import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { AccessError } from "@/lib/auth";
import { assertNotPending } from "./contract-approval";
import { assertContractAccess } from "./contracts";
import { can, onlyModule, PERMS, type SessionUser } from "@/lib/permissions";
import { assertOrderAccess } from "./orders";
import { assertRequestAccess } from "./fin-access";
import { canSeeTask } from "./tasks";

/** Доступ к документам/комментариям определяется доступом к объекту, к которому они прикреплены */
export async function assertEntityAccess(u: SessionUser, entityType: string, entityId: string, write = false) {
  // роли одного модуля: складу файлы не нужны, «Фин СРМ» — только свои заявки
  const only = onlyModule(u.role);
  if (only && !(only === "fin" && entityType === "fin_request")) throw new AccessError();
  switch (entityType) {
    case "order":
      await assertOrderAccess(u, entityId, write);
      return;
    case "delivery": {
      const [d] = await db.select().from(schema.deliveries).where(eq(schema.deliveries.id, entityId));
      if (!d) throw new AccessError("Не найдено");
      await assertOrderAccess(u, d.orderId, write);
      return;
    }
    case "payment": {
      const [p] = await db.select().from(schema.payments).where(eq(schema.payments.id, entityId));
      if (!p) throw new AccessError("Не найдено");
      if (p.orderId) await assertOrderAccess(u, p.orderId, write);
      else if (write && !can(u, PERMS.ordersEdit)) throw new AccessError();
      return;
    }
    case "supplier":
      if (write && !can(u, PERMS.ordersEdit) && !can(u, PERMS.suppliersEdit)) throw new AccessError();
      return;
    case "contract": {
      // файлы видны тем же, кому виден договор; менять может тот, кто правит поставщиков
      await assertContractAccess(u, entityId, write);
      if (write) await assertNotPending(entityId);
      return;
    }
    case "task": {
      const [t] = await db.select().from(schema.tasks).where(eq(schema.tasks.id, entityId));
      if (!t) throw new AccessError("Не найдено");
      if (!(await canSeeTask(u, t))) throw new AccessError();
      return;
    }
    case "fin_request":
      await assertRequestAccess(u, entityId, write);
      return;
    default:
      throw new AccessError("Неверный объект");
  }
}

export async function entityPath(type: string, id: string) {
  if (type === "contract") {
    const [c] = await db.select({ p: schema.supplierContracts.parentId }).from(schema.supplierContracts).where(eq(schema.supplierContracts.id, id));
    return `/contracts/${c?.p ?? id}`;
  }
  return { order: `/orders/${id}`, supplier: `/suppliers/${id}`, task: `/tasks/${id}`, fin_request: `/fin/requests/${id}` }[type] ?? "/";
}
