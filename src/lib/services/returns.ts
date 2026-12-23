import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema, type Tx } from "@/db";
import { logActivity } from "@/lib/audit";
import { UserError } from "@/lib/forms";
import { normKey } from "@/lib/normalize";
import { today } from "@/lib/format";
import { expenses, returnState } from "@/lib/warehouse/returns";
import { isDate } from "@/lib/warehouse/month";

export type Return = typeof schema.whReturns.$inferSelect;
export const returnNo = (n: number) => `В-${n}`;

export const listReturns = (tx: Tx | typeof db = db) => tx.select().from(schema.whReturns).orderBy(desc(schema.whReturns.receivedOn), desc(schema.whReturns.number));

export async function getReturn(id: string, tx: Tx | typeof db = db) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return null;
  const [r] = await tx.select().from(schema.whReturns).where(eq(schema.whReturns.id, id));
  return r ?? null;
}

/** Удалить возврат или вернуть удалённый: из карточки, из «Удалённых» и при отмене действий за день */
export async function setReturnDeleted(tx: Tx, id: string, deleted: boolean, userId: string, why = "") {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('wh:returns'))`);
  const r = await getReturn(id, tx);
  if (!r || !!r.deletedAt === deleted) throw new UserError("Возврат уже изменил кто-то другой: обновите страницу");
  await tx.update(schema.whReturns).set({ deletedAt: deleted ? new Date() : null, version: r.version + 1 }).where(eq(schema.whReturns.id, r.id));
  await logActivity(tx, { userId, action: deleted ? "delete" : "restore", entityType: "warehouse", entityId: r.id, summary: `Склад: возврат ${returnNo(r.number)} ${deleted ? "удалён" : "восстановлен"}${why}` });
}

export const SHOW = { open: "Не обработаны", overdue: "Просрочены", done: "Обработаны", late: "Обработаны с опозданием", deleted: "Удалённые" } as const;

/** Одни и те же фильтры для страницы и для Excel. Необработанные — сверху, самые старые первыми */
export function filterReturns(all: Return[], f: { q: string; owner: string; show: string; from: string; to: string }) {
  const now = today();
  const words = normKey(f.q).split(" ").filter(Boolean);
  const rows = all
    .filter((r) => !!r.deletedAt === (f.show === "deleted"))
    .map((r) => ({ r, s: returnState(r, now), cost: expenses(r) }))
    .filter(({ r, s }) => {
      if (f.owner && r.owner !== f.owner) return false;
      if ((isDate(f.from) && r.receivedOn < f.from) || (isDate(f.to) && r.receivedOn > f.to)) return false;
      const text = normKey([returnNo(r.number), r.track, r.newOrder, r.reason, r.note].filter(Boolean).join(" "));
      if (words.some((w) => !text.includes(w))) return false;
      if (f.show === "open") return !r.processedOn;
      if (f.show === "overdue" || f.show === "late") return s.state === f.show;
      if (f.show === "done") return !!r.processedOn;
      return true;
    });
  const open = rows.filter((x) => !x.r.processedOn).sort((a, b) => a.r.receivedOn.localeCompare(b.r.receivedOn) || a.r.number - b.r.number);
  return [...open, ...rows.filter((x) => x.r.processedOn)];
}

/** Уже введённые значения — для подсказок */
export function used(all: Return[], k: "owner" | "delivery" | "reason") {
  return [...new Set(all.flatMap((r) => (r[k] ? [r[k]] : [])))].sort((a, b) => a.localeCompare(b, "ru"));
}
