import "server-only";
import { eq, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { fmtDateTime, today } from "@/lib/format";
import { mskHour } from "@/lib/mail-text";
import { PERMS, type Perm } from "@/lib/permissions";
import { crmLate, morning, NO_BELL, type BellState, type Notice } from "@/lib/warehouse/notices";
import { returnState } from "@/lib/warehouse/returns";
import { crmStatus, crmUnknown, stockView } from "./crm-sync";
import { listReturns, returnNo } from "./returns";

const KEY = "whBell";
/** Утренняя проверка — с этого часа; ночью и поздно вечером не пишем */
const FROM = 9;
const TILL = 21;

/** Уведомление всем действующим сотрудникам с этим правом; except — кто сам это сделал */
export async function notifyByPerm(tx: Tx, perm: Perm, n: Omit<Notice, "to">, except?: string) {
  await tx.execute(sql`
    INSERT INTO notifications (user_id, type, title, body, link)
    SELECT us.id, ${n.type}, ${n.title}, ${n.body}, ${n.link} FROM users us JOIN roles r ON r.id = us.role_id
    WHERE us.is_active AND us.id IS DISTINCT FROM ${except ?? null}::uuid
      AND ((${perm} = ANY(r.permissions) AND NOT ${perm} = ANY(us.revoked_permissions)) OR ${perm} = ANY(us.extra_permissions))`);
}

/** Что уже отправлено, помнит settings.whBell: каждое предупреждение приходит один раз */
export async function warehouseBell(now = new Date()) {
  const hour = mskHour(now);
  if (hour < FROM || hour >= TILL) return 0;
  const day = today();
  const [status, returns, need, unknown] = await Promise.all([crmStatus(), listReturns(), stockView(), crmUnknown()]);
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:bell'))`);
    const [saved] = await tx.select().from(schema.settings).where(eq(schema.settings.key, KEY));
    const was: BellState = { ...NO_BELL, ...(saved?.value as Partial<BellState> | undefined) };
    const crm = crmLate(was, status.configured ? status.at : null, now, fmtDateTime);
    let state = crm.state;
    const notices = [...crm.notices];
    if (state.day !== day) {
      const m = morning(state, {
        day,
        returns: returns.filter((r) => !r.deletedAt && !r.processedOn).map((r) => ({ id: r.id, no: returnNo(r.number), owner: r.owner, receivedOn: r.receivedOn, days: returnState(r, day).days! })),
        goods: need.rows.flatMap((r) => (r.left === null || r.good === null ? [] : [{ id: r.g.id, name: r.g.name, good: r.good, low: r.low }])),
        unknown: [...unknown.lines.map((l) => ({ key: `l:${l.key}`, name: l.name })), ...unknown.products.map((p) => ({ key: `p:${p.id}`, name: p.name }))],
      });
      state = m.state;
      notices.push(...m.notices);
    }
    if (state === was) return 0;
    for (const n of notices) await notifyByPerm(tx, n.to === "returns" ? PERMS.whReturns : PERMS.whGoods, n);
    await tx.insert(schema.settings).values({ key: KEY, value: state }).onConflictDoUpdate({ target: schema.settings.key, set: { value: state } });
    return notices.length;
  });
}

const timer = globalThis as unknown as { __whBell?: NodeJS.Timeout };
export function startWarehouseBell() {
  clearInterval(timer.__whBell);
  const tick = () => void warehouseBell().catch((e) => console.error("[склад] уведомления:", e));
  setTimeout(tick, 60_000);
  timer.__whBell = setInterval(tick, 10 * 60_000);
}
